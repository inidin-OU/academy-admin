/**
 * Logs → Errors and events (ADR 0049, the portal's ADR 0667): the platform's errors and warnings grouped by kind, a
 * kind with its stack, samples and the organisations it touched, every occurrence of one request, and a kind's state.
 * Admins and auditors read them (the Logs area's readers, as for the console's own log), and every reading is itself
 * in the console's log; only admins set a kind known or resolved. The console's pages report their browser errors here
 * too; the servers' shippers report through the host port (host-update-listener.ts).
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { AuthError } from "./auth.js";
import { z } from "zod";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import { Limiter } from "./limiter.js";
import { REQUEST_ID } from "./log-redaction.js";
import { clientEvent, grouped } from "./ops-events-ingest.js";
import { kindDetail, listKinds, reportEvents, requestEvents, setState, STATES } from "./ops-events-store.js";
import { hostname } from "node:os";

const Fingerprint = z.string().regex(/^[0-9a-f]{64}$/);
const RequestId = z.string().regex(REQUEST_ID);

/** The list's filters (also the MCP tool's input). */
export const EventQuery = z.object({
  days: z.coerce.number().int().min(1).max(90).default(7).describe("Seen within the last days (default 7, at most 90)"),
  component: z
    .string()
    .regex(/^[a-z][a-z0-9-]{1,39}$/)
    .optional()
    .describe("Only this component, e.g. portal-api, portal-worker, portal-factory, console-api"),
  host: z
    .string()
    .regex(/^[A-Za-z0-9.-]{1,253}$/)
    .optional()
    .describe("Only kinds seen on this server"),
  level: z.enum(["warn", "error", "fatal"]).optional().describe("Only kinds at this level"),
  state: z.enum(STATES).optional().describe("Only new, known or resolved kinds"),
  tenant: z.uuid().optional().describe("Only kinds that touched this organisation (its id)"),
  job: z
    .string()
    .regex(/^[A-Za-z0-9_.:-]{1,64}$/)
    .optional()
    .describe("Only kinds seen in this job (a factory job's or a platform job's id)"),
  requestId: RequestId.optional().describe("Only kinds seen in this request (its X-Request-Id)"),
  before: z.iso.datetime().optional().describe("The next page: the `next` of the previous answer"),
  limit: z.coerce.number().int().min(1).max(200).default(100).describe("How many kinds (default 100)"),
});

/** A change of a kind's state. */
export const StateBody = z.object({ state: z.enum(STATES).describe("new, known or resolved") });

/** A browser error of the console's pages: its message, stack and the page's pattern (no ids, no form contents). */
const ClientBody = z.object({
  message: z.string().min(1).max(1000),
  stack: z.string().max(8000).optional(),
  page: z
    .string()
    .max(200)
    .regex(/^\/[A-Za-z0-9/_\-[\]]*$/),
  /** The browser's family, major version and system, e.g. "Firefox 133 (Windows)" (the portal's ADR 0669). */
  agent: z
    .string()
    .regex(/^[A-Za-z0-9 ().-]{1,60}$/)
    .optional(),
  /** The id of the API's answer that failed, when the page has it (its X-Request-Id). */
  requestId: RequestId.optional(),
});

/** The signed-in team member the guard let in. */
function staffOf(req: FastifyRequest) {
  if (!req.staff) throw new AuthError(401, "unauthenticated", "sign in first");
  return req.staff;
}

/** At most this many browser errors per team member and minute. */
const clientLimit = new Limiter(20);

/** The routes of Logs → Errors and events, and the console's pages' own error reports. */
export function opsEventRoutes(app: FastifyInstance, db: Db) {
  const sql = db.admin;
  /** Reading the events is itself logged: what was read and with which filters, never a searched request's id. */
  const audit = (staffId: string, what: string, detail: Record<string, unknown>, ip: string) =>
    sql`insert into admin.audit (staff_id, action, detail, ip) values (${staffId}, 'ops_events_read',
      ${sql.json({ what, ...detail } as never)}, ${ip})`;

  app.get("/api/logs/events", { preHandler: guard("logs", "read") }, async (req) => {
    const q = EventQuery.parse(req.query ?? {});
    const page = await listKinds(sql, q);
    const filters = Object.keys(q).filter((k) => !["days", "limit", "before", "requestId"].includes(k));
    await audit(staffOf(req).id, "list", { days: q.days, filters, byRequest: !!q.requestId }, req.ip);
    return { days: q.days, ...page };
  });

  app.get<{ Params: { requestId: string } }>(
    "/api/logs/events/requests/:requestId",
    { preHandler: guard("logs", "read") },
    async (req) => {
      const requestId = RequestId.parse(req.params.requestId);
      const events = await requestEvents(sql, requestId);
      await audit(staffOf(req).id, "request", { found: events.length }, req.ip);
      return { requestId, events };
    },
  );

  app.get<{ Params: { fingerprint: string } }>(
    "/api/logs/events/:fingerprint",
    { preHandler: guard("logs", "read") },
    async (req, reply) => {
      const fingerprint = Fingerprint.parse(req.params.fingerprint);
      // The organisations' names for admins; an auditor sees their ids and how often.
      const kind = await kindDetail(db, fingerprint, staffOf(req).roles.includes("admin"));
      if (!kind) return reply.code(404).send({ error: "not_found", message: "no such kind of error" });
      await audit(staffOf(req).id, "kind", { fingerprint }, req.ip);
      return { kind };
    },
  );

  app.post<{ Params: { fingerprint: string } }>(
    "/api/logs/events/:fingerprint/state",
    { preHandler: guard("logs", "write") },
    async (req, reply) => {
      const fingerprint = Fingerprint.parse(req.params.fingerprint);
      const { state } = StateBody.parse(req.body);
      if (!(await setState(sql, fingerprint, state, staffOf(req).id)))
        return reply.code(404).send({ error: "not_found", message: "no such kind of error" });
      await sql`insert into admin.audit (staff_id, action, detail, ip) values (${staffOf(req).id}, 'ops_event_state',
        ${sql.json({ fingerprint, state } as never)}, ${req.ip})`;
      return { fingerprint, state };
    },
  );

  // The console's own pages report their browser errors: every signed-in member's, limited.
  app.post("/api/logs/events/client", { preHandler: guard("overview", "read") }, async (req, reply) => {
    const body = ClientBody.parse(req.body);
    if (!clientLimit.take(staffOf(req).id)) return reply.code(429).send({ error: "too_many", message: "later" });
    await reportEvents(sql, grouped([clientEvent(body, hostname(), body.requestId ?? req.id)]));
    return reply.code(204).send();
  });
}
