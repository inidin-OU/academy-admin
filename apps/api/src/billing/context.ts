/** What the billing routes (billing.ts and billing/*-routes.ts) share: the database, the audit log and the route options by right. */
import { Auth } from "../auth.js";
import type { Config } from "../config.js";
import type { Db } from "../db.js";
import { guard } from "../guard.js";

/** Builds the shared context once, so that every route of one right gets the same options and guard. */
export function openBilling(db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const read = { preHandler: guard("billing", "read") };
  const write = { preHandler: guard("billing", "write") };
  return { sql, auth, read, write, config };
}

/** The shared context of the billing routes. */
export type BillingContext = ReturnType<typeof openBilling>;

/** A moment as ISO text, or null where there is none. */
export const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;
