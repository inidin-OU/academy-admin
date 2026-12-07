/** The platform's Mollie account (the portal's ADR 0205, M9). */
import type { FastifyInstance } from "fastify";
import { AuthError } from "../auth.js";
import { sealSecret } from "../org-audit.js";
import { isMollieTestKey, mollieKeyHint, mollieOrganization, PaymentError } from "../payment-providers.js";
import { SaveMollie } from "./schemas.js";
import type { FinanceContext } from "./context.js";

type MollieRow = {
  clientId: string | null;
  keyHint: string;
  organizationId: string | null;
  organizationName: string | null;
  testmode: boolean;
  updatedAt: Date;
};

type Tools = ReturnType<typeof mollieTools>;

/** What the Mollie routes share. */
function mollieTools(c: FinanceContext) {
  const { sql, portal, academyInvoicing } = c;
  const mollieStatus = async () => {
    const [row] = await sql<
      MollieRow[]
    >`select client_id, key_hint, organization_id, organization_name, testmode, updated_at from platform_mollie`;
    return {
      configured: !!row,
      testmode: row ? row.testmode : null,
      account: row
        ? {
            organizationId: row.organizationId,
            name: row.organizationName,
            keyHint: row.keyHint,
            updatedAt: row.updatedAt.toISOString(),
          }
        : null,
      app: row?.clientId ? { clientId: row.clientId } : null,
      redirectUri: portal("/v1/payments/mollie/oauth"),
      academyInvoicing: await academyInvoicing(),
      dashboardUrl: row ? "https://my.mollie.com/dashboard" : null,
    };
  };
  return { mollieStatus };
}

function getMollieRoute(app: FastifyInstance, c: FinanceContext, t: Tools) {
  const { read } = c;
  const { mollieStatus } = t;
  app.get("/api/finance/mollie", read, mollieStatus);
}

function putMollieRoute(app: FastifyInstance, c: FinanceContext, t: Tools) {
  const { sql, auth, write, urls, master, seal, logged } = c;
  const { mollieStatus } = t;
  /** Connects the platform's Mollie account: the API key checked with Mollie, then sealed; the OAuth app with it or alone. */
  app.put("/api/finance/mollie", write, async (req) => {
    const body = SaveMollie.parse(req.body);
    if (!body.apiKey) {
      if (body.app === undefined) throw new AuthError(400, "mollie_key_required", "enter the Mollie API key");
      const rows =
        await sql`update platform_mollie set client_id = ${body.app?.clientId ?? null}, client_secret = ${seal(body.app?.clientSecret)}, updated_by = null, updated_at = now()`;
      if (!rows.count) throw new AuthError(409, "mollie_not_configured", "connect the platform's Mollie account first");
      await auth.audit(
        req.staff!.id,
        body.app ? "platform_mollie_app_saved" : "platform_mollie_app_removed",
        body.app ? { clientId: body.app.clientId } : {},
        req.ip,
      );
      return mollieStatus();
    }
    const key = master();
    let org: { id: string; name: string | null };
    try {
      org = await mollieOrganization(urls.mollieUrl, body.apiKey);
    } catch (err) {
      if (err instanceof PaymentError && err.status === 401)
        throw new AuthError(400, "mollie_key_invalid", "Mollie did not accept this API key");
      logged(err, "mollie account check failed");
      throw new AuthError(502, "payment_provider", "Mollie could not be reached to check the key; try again");
    }
    const appGiven = body.app !== undefined;
    await sql`
      insert into platform_mollie (id, api_key, client_id, client_secret, key_hint, organization_id, organization_name, testmode, updated_by)
      values (true, ${sealSecret(key, body.apiKey)}, ${body.app?.clientId ?? null}, ${seal(body.app?.clientSecret)}, ${mollieKeyHint(body.apiKey)},
              ${org.id}, ${org.name}, ${isMollieTestKey(body.apiKey)}, null)
      on conflict (id) do update set api_key = excluded.api_key, key_hint = excluded.key_hint, organization_id = excluded.organization_id,
        organization_name = excluded.organization_name, testmode = excluded.testmode, updated_by = null, updated_at = now()
        ${appGiven ? sql`, client_id = excluded.client_id, client_secret = excluded.client_secret` : sql``}`;
    await auth.audit(
      req.staff!.id,
      "platform_mollie_connected",
      { organizationId: org.id, testmode: isMollieTestKey(body.apiKey) },
      req.ip,
    );
    return mollieStatus();
  });
}

function deleteMollieRoute(app: FastifyInstance, c: FinanceContext) {
  const { sql, auth, write } = c;
  app.delete("/api/finance/mollie", write, async (req) => {
    const rows = await sql`delete from platform_mollie`;
    if (!rows.count) throw new AuthError(404, "not_found", "no platform Mollie account");
    await auth.audit(req.staff!.id, "platform_mollie_removed", {}, req.ip);
    return { ok: true };
  });
}

/** The platform's Mollie account (the portal's ADR 0205, M9). In the order the routes always had. */
export function mollieRoutes(app: FastifyInstance, c: FinanceContext) {
  const t = mollieTools(c);
  getMollieRoute(app, c, t);
  putMollieRoute(app, c, t);
  deleteMollieRoute(app, c);
}
