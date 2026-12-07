/**
 * What the finance routes (finance/*-routes.ts) share: the console's database, the audit log, the
 * route options by right, the providers' addresses, sealing secrets for the portal, and the portal's
 * own addresses the providers call.
 */
import type { FastifyInstance } from "fastify";
import { Auth, AuthError } from "../auth.js";
import type { Config } from "../config.js";
import type { Db } from "../db.js";
import { guard } from "../guard.js";
import { sealSecret } from "../org-audit.js";
import { PaymentError } from "../payment-providers.js";

/** Builds the shared context once. */
export function openFinance(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const read = { preHandler: guard("finance", "read") };
  const write = { preHandler: guard("finance", "write") };
  const urls = config.payments;

  const master = () => {
    if (!config.consoleKey)
      throw new AuthError(409, "no_console_key", "the console can't seal secrets for the portal (CONSOLE_KMS_KEY)");
    return config.consoleKey;
  };
  const seal = (v: string | null | undefined) => (v ? sealSecret(master(), v) : null);
  /** The portal's addresses the providers call (its PUBLIC_API_URL); null while the console doesn't know it. */
  const portal = (path: string) => (config.portalApiUrl ? `${config.portalApiUrl}${path}` : null);
  const needPortal = (path: string) => {
    const url = portal(path);
    if (!url)
      throw new AuthError(
        409,
        "portal_api_url_missing",
        "the console doesn't know the portal API's address (PORTAL_API_URL)",
      );
    return url;
  };
  const academyInvoicing = async () => {
    const [m] = await sql<{ invoicing: string }[]>`select invoicing from platform_marketplace`;
    return m?.invoicing === "academy";
  };
  /** The provider's failure, logged without its message (it could hold what was sent). */
  const logged = (err: unknown, what: string) => {
    app.log.warn(
      {
        provider: err instanceof PaymentError ? err.provider : null,
        status: err instanceof PaymentError ? err.status : null,
      },
      what,
    );
  };
  return { sql, auth, read, write, urls, config, master, seal, portal, needPortal, academyInvoicing, logged };
}

export type FinanceContext = ReturnType<typeof openFinance>;
