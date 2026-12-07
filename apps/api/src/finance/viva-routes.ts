/** The platform's Viva.com accounts (the portal's ADR 0205, M11b). */
import type { FastifyInstance } from "fastify";
import type { z } from "zod";
import { AuthError } from "../auth.js";
import { openSecret, sealSecret } from "../org-audit.js";
import {
  PaymentError,
  type VivaAccess,
  vivaCheckCredentials,
  type VivaIsv,
  vivaKeyHint,
  type VivaMarketplace,
  vivaRegisterIsvWebhooks,
  vivaUrls,
} from "../payment-providers.js";
import { SaveViva } from "./schemas.js";
import type { FinanceContext } from "./context.js";

type VivaRow = {
  live: boolean;
  partnerName: string;
  logoUrl: string;
  merchantId: string | null;
  clientId: string | null;
  sourceCode: string | null;
  isvClientId: string | null;
  isvClientSecret: Buffer | null;
  resellerId: string | null;
  resellerKey: Buffer | null;
  isvWebhookUrl: string | null;
  keyHint: string;
  updatedAt: Date;
};

type Tools = ReturnType<typeof vivaTools>;

/** What the Viva routes share. */
function vivaTools(c: FinanceContext) {
  const { sql, portal, academyInvoicing } = c;
  const vivaRow = async () =>
    (
      await sql<
        VivaRow[]
      >`select live, partner_name, logo_url, merchant_id, client_id, source_code, isv_client_id, isv_client_secret,
    reseller_id, reseller_key, isv_webhook_url, key_hint, updated_at from platform_viva`
    )[0] ?? null;
  const vivaIsvHook = () => portal("/v1/payments/viva/isv-webhook");
  const vivaStatus = async () => {
    const row = await vivaRow();
    const hook = vivaIsvHook();
    return {
      configured: !!row,
      live: row ? row.live : null,
      account: row
        ? {
            partnerName: row.partnerName,
            logoUrl: row.logoUrl,
            merchantId: row.merchantId,
            clientId: row.clientId,
            sourceCode: row.sourceCode,
            isvClientId: row.isvClientId,
            resellerId: row.resellerId,
            keyHint: row.keyHint,
            updatedAt: row.updatedAt.toISOString(),
          }
        : null,
      marketplace: !!row?.merchantId,
      isv: !!row?.isvClientId,
      isvWebhooks: !!row?.isvClientId && !!hook && row.isvWebhookUrl === hook,
      webhookUrl: portal("/v1/payments/viva/webhook"),
      isvWebhookUrl: hook,
      returnUrl: portal("/v1/payments/viva/return"),
      failureUrl: portal("/v1/payments/viva/failed"),
      academyInvoicing: await academyInvoicing(),
      dashboardUrl: row
        ? row.live
          ? "https://www.vivapayments.com/selfcare"
          : "https://demo.vivapayments.com/selfcare"
        : null,
    };
  };
  return { vivaRow, vivaIsvHook, vivaStatus };
}

function getVivaRoute(app: FastifyInstance, c: FinanceContext, t: Tools) {
  const { read } = c;
  const { vivaStatus } = t;
  app.get("/api/finance/viva", read, vivaStatus);
}

/** The platform's Viva accounts, sealed as the portal opens them; the ISV webhook stays registered while the ISV account and mode stay. */
async function storeViva(
  sql: FinanceContext["sql"],
  key: ReturnType<FinanceContext["master"]>,
  body: z.output<typeof SaveViva>,
) {
  const m: VivaMarketplace | null = body.marketplace,
    i: VivaIsv | null = body.isv;
  const s = (v: string | undefined) => (v ? sealSecret(key, v) : null);
  await sql`
    insert into platform_viva (id, live, partner_name, logo_url, merchant_id, api_key, client_id, client_secret, source_code,
      isv_client_id, isv_client_secret, reseller_id, reseller_key, key_hint, updated_by)
    values (true, ${body.live}, ${body.partnerName}, ${body.logoUrl}, ${m?.merchantId ?? null}, ${s(m?.apiKey)}, ${m?.clientId ?? null}, ${s(m?.clientSecret)}, ${m?.sourceCode ?? null},
      ${i?.clientId ?? null}, ${s(i?.clientSecret)}, ${i?.resellerId ?? null}, ${s(i?.resellerKey)}, ${vivaKeyHint(m?.clientSecret ?? i!.clientSecret)}, null)
    on conflict (id) do update set live = excluded.live, partner_name = excluded.partner_name, logo_url = excluded.logo_url, merchant_id = excluded.merchant_id,
      api_key = excluded.api_key, client_id = excluded.client_id, client_secret = excluded.client_secret, source_code = excluded.source_code,
      isv_client_id = excluded.isv_client_id, isv_client_secret = excluded.isv_client_secret, reseller_id = excluded.reseller_id, reseller_key = excluded.reseller_key,
      isv_webhook_url = case when excluded.isv_client_id is not distinct from platform_viva.isv_client_id and excluded.live = platform_viva.live then platform_viva.isv_webhook_url end,
      key_hint = excluded.key_hint, updated_by = null, updated_at = now()`;
}

function putVivaRoute(app: FastifyInstance, c: FinanceContext, t: Tools) {
  const { sql, auth, write, urls, master, logged } = c;
  const { vivaRow, vivaIsvHook, vivaStatus } = t;
  /** Connects the platform's Viva accounts: the credentials checked with Viva, the secrets sealed, the ISV webhooks registered. */
  app.put("/api/finance/viva", write, async (req) => {
    const body = SaveViva.parse(req.body);
    const key = master();
    const m: VivaMarketplace | null = body.marketplace,
      i: VivaIsv | null = body.isv;
    const access: VivaAccess = { urls: vivaUrls({ live: body.live, override: urls.vivaUrl }), marketplace: m, isv: i };
    let refused: Awaited<ReturnType<typeof vivaCheckCredentials>>;
    try {
      refused = await vivaCheckCredentials(access);
    } catch (err) {
      logged(err, "viva account check failed");
      throw new AuthError(502, "payment_provider", "Viva could not be reached to check the credentials; try again");
    }
    if (refused) {
      const which = {
        marketplace_client: "the marketplace account's Smart Checkout credentials",
        marketplace_key: "the marketplace account's merchant id and API key",
        isv_client: "the ISV credentials",
      }[refused];
      throw new AuthError(400, "viva_key_invalid", `Viva did not accept ${which}`);
    }
    await storeViva(sql, key, body);
    // As the portal: the ISV webhooks registered for its address when they aren't yet; a failure leaves them to "register again".
    const hook = vivaIsvHook();
    if (i && hook && (await vivaRow())?.isvWebhookUrl !== hook) {
      try {
        await vivaRegisterIsvWebhooks(access, hook);
        await sql`update platform_viva set isv_webhook_url = ${hook}`;
      } catch (err) {
        logged(err, "viva isv webhooks not registered");
      }
    }
    await auth.audit(req.staff!.id, "platform_viva_connected", { live: body.live, marketplace: !!m, isv: !!i }, req.ip);
    return vivaStatus();
  });
}

function postVivaHooksRoute(app: FastifyInstance, c: FinanceContext, t: Tools) {
  const { sql, auth, write, urls, master, needPortal, logged } = c;
  const { vivaRow, vivaStatus } = t;
  /** Registers the ISV webhooks again (after a change of address, or when the registration failed). */
  app.post("/api/finance/viva/hooks", write, async (req) => {
    const row = await vivaRow();
    if (!row?.isvClientId)
      throw new AuthError(409, "viva_not_configured", "connect the platform's Viva ISV account first");
    const hook = needPortal("/v1/payments/viva/isv-webhook");
    let isv: VivaIsv;
    try {
      const k = master();
      isv = {
        clientId: row.isvClientId,
        clientSecret: openSecret(k, row.isvClientSecret!),
        resellerId: row.resellerId!,
        resellerKey: openSecret(k, row.resellerKey!),
      };
    } catch (err) {
      if (err instanceof AuthError) throw err;
      throw new AuthError(
        409,
        "sealed_elsewhere",
        "the stored keys aren't sealed with the console's key (the portal's console-keys rekey moves them)",
      );
    }
    try {
      await vivaRegisterIsvWebhooks(
        { urls: vivaUrls({ live: row.live, override: urls.vivaUrl }), marketplace: null, isv },
        hook,
      );
    } catch (err) {
      logged(err, "viva isv webhooks not registered");
      throw new AuthError(
        502,
        "payment_provider",
        err instanceof PaymentError && err.status
          ? "Viva refused the webhooks"
          : "Viva could not be reached; try again",
      );
    }
    await sql`update platform_viva set isv_webhook_url = ${hook}`;
    await auth.audit(req.staff!.id, "platform_viva_hooks", {}, req.ip);
    return vivaStatus();
  });
}

function deleteVivaRoute(app: FastifyInstance, c: FinanceContext) {
  const { sql, auth, write } = c;
  app.delete("/api/finance/viva", write, async (req) => {
    const rows = await sql`delete from platform_viva`;
    if (!rows.count) throw new AuthError(404, "not_found", "no platform Viva account");
    await auth.audit(req.staff!.id, "platform_viva_removed", {}, req.ip);
    return { ok: true };
  });
}

/** The platform's Viva.com accounts (the portal's ADR 0205, M11b). In the order the routes always had. */
export function vivaRoutes(app: FastifyInstance, c: FinanceContext) {
  const t = vivaTools(c);
  getVivaRoute(app, c, t);
  putVivaRoute(app, c, t);
  postVivaHooksRoute(app, c, t);
  deleteVivaRoute(app, c);
}
