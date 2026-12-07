/**
 * What the moderation routes' parts (moderation/*-routes.ts) share: the core database, the audit log and the
 * account lookup.
 */
import type { Auth } from "../auth.js";
import type { Sql } from "../db.js";

/** What every moderation routes part gets, built once by moderationRoutes. */
export interface ModerationContext {
  sql: Sql;
  auth: Auth;
  /** The account by its id, or a 404. */
  account: (id: string) => Promise<{ id: string; email: string; name: string }>;
}
