import type { FastifyRequest } from "fastify";
import { AuthError } from "./auth.js";
import type { Sql } from "./db.js";
import { ACCESS_HEADERS, accessOf, header, noPersonalQuery, type AccessPurpose } from "./privacy.js";

/**
 * Support's purpose for acting on a platform account (the console's ADR 0022): the number of a ticket
 * of the platform's queue that this account reported. A few words alone don't do; the purpose defaults
 * to the person's request. Refused before anything is read or done.
 */
export async function ticketFor(sql: Sql, input: unknown, accountId: string): Promise<AccessPurpose> {
  const raw: Record<string, unknown> = {
    accessPurpose: "support_request",
    ...((input ?? {}) as Record<string, unknown>),
  };
  if (raw.accessPurpose === "" || raw.accessPurpose == null) raw.accessPurpose = "support_request";
  if (raw.ticket === undefined || raw.ticket === null || raw.ticket === "")
    throw new AuthError(400, "ticket_required", "act on a platform account from the person's ticket: give its number");
  const access = await accessOf(sql, raw);
  const [own] = await sql`
    select 1 from support_tickets t
    where t.number = ${access.ticket} and t.queue = 'platform'
      and (t.reporter_account_id = ${accountId}
        or exists (select 1 from users u where u.id = t.reporter_user_id and u.account_id = ${accountId}))`;
  if (!own) throw new AuthError(403, "ticket_not_for_account", "this ticket wasn't opened by this account");
  return access;
}

/** As ticketFor, for a reading route: the ticket and the purpose in the request's headers. */
export async function readTicketFor(sql: Sql, req: FastifyRequest, accountId: string): Promise<AccessPurpose> {
  noPersonalQuery(req);
  const input: Record<string, unknown> = {};
  for (const [field, name] of Object.entries(ACCESS_HEADERS)) {
    const v = header(req, name);
    if (v !== undefined && v !== "") input[field] = v;
  }
  return ticketFor(sql, input, accountId);
}
