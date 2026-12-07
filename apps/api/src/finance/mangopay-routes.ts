/** The platform's Mangopay account (the portal's ADR 0205, M10). */
import type { FastifyInstance } from "fastify";
import { AuthError } from "../auth.js";
import { openSecret, sealSecret } from "../org-audit.js";
import {
  ensureMangopayHooks,
  MANGOPAY_HOOK_EVENTS,
  mangopayKeyHint,
  mangopayToken,
  mangopayUrl,
  PaymentError,
} from "../payment-providers.js";
import { SaveMangopay } from "./schemas.js";
import type { FinanceContext } from "./context.js";

type MangopayRow = {
  clientId: string;
  apiKey: Buffer;
  keyHint: string;
  sandbox: boolean;
  hookEmail: string | null;
  hooks: Record<string, string>;
  updatedAt: Date;
};

type Tools = ReturnType<typeof mangopayTools>;

/** What the Mangopay routes share. */
function mangopayTools(c: FinanceContext) {
  const { sql, portal, academyInvoicing, logged } = c;
  const mangopayRow = async () => (await sql<MangopayRow[]>`select * from platform_mangopay`)[0] ?? null;
  const mangopayHook = () => portal("/v1/payments/mangopay/webhook");
  const mangopayStatus = async () => {
    const row = await mangopayRow();
    return {
      configured: !!row,
      sandbox: row ? row.sandbox : null,
      account: row
        ? {
            clientId: row.clientId,
            keyHint: row.keyHint,
            hookEmail: row.hookEmail,
            updatedAt: row.updatedAt.toISOString(),
          }
        : null,
      hooks: {
        needed: MANGOPAY_HOOK_EVENTS.length,
        missing: row ? MANGOPAY_HOOK_EVENTS.filter((e) => !row.hooks[e]) : [...MANGOPAY_HOOK_EVENTS],
      },
      webhookUrl: mangopayHook(),
      academyInvoicing: await academyInvoicing(),
      dashboardUrl: row
        ? row.sandbox
          ? "https://dashboard.sandbox.mangopay.com"
          : "https://dashboard.mangopay.com"
        : null,
    };
  };
  const mangopayUnreachable = (err: unknown): never => {
    logged(err, "mangopay call failed");
    throw new AuthError(502, "payment_provider", "Mangopay could not be reached; try again");
  };
  return { mangopayRow, mangopayHook, mangopayStatus, mangopayUnreachable };
}

function getMangopayRoute(app: FastifyInstance, c: FinanceContext, t: Tools) {
  const { read } = c;
  const { mangopayStatus } = t;
  app.get("/api/finance/mangopay", read, mangopayStatus);
}

function putMangopayRoute(app: FastifyInstance, c: FinanceContext, t: Tools) {
  const { sql, auth, write, urls, master, needPortal } = c;
  const { mangopayStatus, mangopayUnreachable } = t;
  /** Connects the platform's Mangopay account: checked with Mangopay, the key sealed, the webhooks pointed at the portal. */
  app.put("/api/finance/mangopay", write, async (req) => {
    const body = SaveMangopay.parse(req.body);
    const key = master();
    const hook = needPortal("/v1/payments/mangopay/webhook");
    const m = { apiUrl: mangopayUrl(urls.mangopayUrl, body.sandbox), clientId: body.clientId, apiKey: body.apiKey };
    let token: string;
    try {
      token = await mangopayToken(m);
    } catch (err) {
      if (err instanceof PaymentError && err.status === 401)
        throw new AuthError(400, "mangopay_key_invalid", "Mangopay did not accept this client id and API key");
      return mangopayUnreachable(err);
    }
    const hooks = await ensureMangopayHooks(m, hook, body.hookEmail ?? null, token).catch(mangopayUnreachable);
    await sql`
      insert into platform_mangopay (id, client_id, api_key, key_hint, sandbox, hook_email, hooks, updated_by)
      values (true, ${body.clientId}, ${sealSecret(key, body.apiKey)}, ${mangopayKeyHint(body.apiKey)}, ${body.sandbox}, ${body.hookEmail ?? null}, ${sql.json(hooks)}, null)
      on conflict (id) do update set client_id = excluded.client_id, api_key = excluded.api_key, key_hint = excluded.key_hint, sandbox = excluded.sandbox,
        hook_email = excluded.hook_email, hooks = excluded.hooks, updated_by = null, updated_at = now()`;
    await auth.audit(
      req.staff!.id,
      "platform_mangopay_connected",
      { clientId: body.clientId, sandbox: body.sandbox },
      req.ip,
    );
    return mangopayStatus();
  });
}

function postMangopayHooksRoute(app: FastifyInstance, c: FinanceContext, t: Tools) {
  const { sql, auth, write, urls, master, needPortal } = c;
  const { mangopayRow, mangopayStatus, mangopayUnreachable } = t;
  /** Points Mangopay's webhooks at the portal again (after a change of address, or when Mangopay switched one off). */
  app.post("/api/finance/mangopay/hooks", write, async (req) => {
    const row = await mangopayRow();
    if (!row) throw new AuthError(409, "mangopay_not_configured", "connect the platform's Mangopay account first");
    const hook = needPortal("/v1/payments/mangopay/webhook");
    let apiKey: string;
    try {
      apiKey = openSecret(master(), row.apiKey);
    } catch (err) {
      if (err instanceof AuthError) throw err;
      throw new AuthError(
        409,
        "sealed_elsewhere",
        "the stored key isn't sealed with the console's key (the portal's console-keys rekey moves it)",
      );
    }
    const hooks = await ensureMangopayHooks(
      { apiUrl: mangopayUrl(urls.mangopayUrl, row.sandbox), clientId: row.clientId, apiKey },
      hook,
      row.hookEmail,
    ).catch(mangopayUnreachable);
    await sql`update platform_mangopay set hooks = ${sql.json(hooks)}, updated_at = now()`;
    await auth.audit(req.staff!.id, "platform_mangopay_hooks", {}, req.ip);
    return mangopayStatus();
  });
}

function deleteMangopayRoute(app: FastifyInstance, c: FinanceContext) {
  const { sql, auth, write } = c;
  app.delete("/api/finance/mangopay", write, async (req) => {
    const rows = await sql`delete from platform_mangopay`;
    if (!rows.count) throw new AuthError(404, "not_found", "no platform Mangopay account");
    await auth.audit(req.staff!.id, "platform_mangopay_removed", {}, req.ip);
    return { ok: true };
  });
}

/** The platform's Mangopay account (the portal's ADR 0205, M10). In the order the routes always had. */
export function mangopayRoutes(app: FastifyInstance, c: FinanceContext) {
  const t = mangopayTools(c);
  getMangopayRoute(app, c, t);
  putMangopayRoute(app, c, t);
  postMangopayHooksRoute(app, c, t);
  deleteMangopayRoute(app, c);
}
