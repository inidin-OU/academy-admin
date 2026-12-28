/**
 * Logs → Mail log (ADR 0050, the portal's ADR 0668): every message the portal, the console and the site tried to send
 * in the last 30 days, with the recipient's domain only, its kind, organisation, way, result and short error, and the
 * counts per day. Admins and auditors read it (the Logs area's readers, as for Errors and events), and every reading is
 * itself in the console's log, with the filters used but not a searched domain or organisation.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { AuthError } from "./auth.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import { listMail, MAIL_APPS, MAIL_RESULTS, mailDays } from "./mail-log-store.js";

/** The filters of the list and of the counts (also the MCP tools' input). */
export const MailQuery = z.object({
  days: z.coerce.number().int().min(1).max(30).default(7).describe("Sent within the last days (default 7, at most 30)"),
  app: z.enum(MAIL_APPS).optional().describe("Only this sender: portal, console or site"),
  kind: z
    .string()
    .regex(/^[a-z][a-z0-9_.-]{0,63}$/)
    .optional()
    .describe("Only this kind of mail (its template's key, e.g. invite, contact_notice, ticket_new; other)"),
  result: z.enum(MAIL_RESULTS).optional().describe("Only sent, deferred (a passing failure) or failed (refused)"),
  domain: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/)
    .optional()
    .describe("Only mail to this domain or its subdomains (never an address)"),
  tenant: z.uuid().optional().describe("Only mail about this organisation (its id)"),
});

/** The list's filters with its page. */
export const MailListQuery = MailQuery.extend({
  before: z
    .string()
    .regex(/^[0-9]{1,19}$/)
    .optional()
    .describe("The next page: the `next` of the previous answer"),
  limit: z.coerce.number().int().min(1).max(200).default(100).describe("How many lines (default 100)"),
});

/** The signed-in team member the guard let in. */
function staffOf(req: FastifyRequest) {
  if (!req.staff) throw new AuthError(401, "unauthenticated", "sign in first");
  return req.staff;
}

/** The names of the filters set, for the console's log (never their values: a domain or organisation is a search). */
const filtersOf = (q: Record<string, unknown>) =>
  Object.keys(q).filter((k) => q[k] !== undefined && !["days", "limit", "before"].includes(k));

/** Registers the list and the counts per day of Logs → Mail log, for the Logs area's readers, every reading logged. */
export function mailLogRoutes(app: FastifyInstance, db: Db) {
  const sql = db.admin;
  const audit = (staffId: string, what: string, detail: Record<string, unknown>, ip: string) =>
    sql`insert into admin.audit (staff_id, action, detail, ip) values (${staffId}, 'mail_log_read',
      ${sql.json({ what, ...detail } as never)}, ${ip})`;

  app.get("/api/logs/mail", { preHandler: guard("logs", "read") }, async (req) => {
    const q = MailListQuery.parse(req.query ?? {});
    const staff = staffOf(req);
    // The organisations' names for admins; an auditor sees their ids.
    const page = await listMail(db, q, staff.roles.includes("admin"));
    await audit(staff.id, "list", { days: q.days, filters: filtersOf(q), lines: page.lines.length }, req.ip);
    return { days: q.days, ...page };
  });

  app.get("/api/logs/mail/days", { preHandler: guard("logs", "read") }, async (req) => {
    const q = MailQuery.parse(req.query ?? {});
    const days = await mailDays(sql, q);
    await audit(staffOf(req).id, "days", { days: q.days, filters: filtersOf(q) }, req.ip);
    return { days: q.days, counts: days };
  });
}
