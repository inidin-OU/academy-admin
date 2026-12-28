/**
 * The routes of the alarm on the platform's errors and of a job's events (ADR 0053): the alerts with the alarm's
 * settings, a change of the settings, and what a job's events link to (the job's course or platform job, the request
 * that started it). Admins and auditors read, as the events themselves (Logs); only admins change the settings. Every
 * reading and every change is in the console's log.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { AuthError } from "./auth.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import { AlarmSettings, alarmState, alertsOf } from "./ops-event-alarm-store.js";
import { jobOf } from "./ops-event-links.js";

/** The alerts' query (also the MCP tool's input). */
export const AlertQuery = z.object({
  days: z.coerce.number().int().min(1).max(90).default(7).describe("Raised within the last days (default 7)"),
});

/** A change of the alarm's settings: only what it names. */
export const AlarmChange = AlarmSettings.partial().refine((c) => Object.keys(c).length > 0, "name a setting");

/** A job's id as the events carry it: a factory job's or a platform job's (a uuid), or another job's id. */
export const JobId = z
  .string()
  .regex(/^[A-Za-z0-9_.:-]{1,64}$/)
  .describe("The job's id, as the events name it");

function staffOf(req: FastifyRequest) {
  if (!req.staff) throw new AuthError(401, "unauthenticated", "sign in first");
  return req.staff;
}

/** The settings as the pages and tools show them. */
async function settingsOf(db: Db) {
  const s = await alarmState(db.admin);
  if (!s) throw new AuthError(409, "not_ready", "the console's migration 0058 hasn't run yet");
  const { watchedFrom, changedAt, ticketId, ...settings } = s;
  return {
    ...settings,
    watchedFrom: watchedFrom.toISOString(),
    changedAt: changedAt.toISOString(),
    ticketId,
  };
}

/** Registers the alarm's and the job links' routes. */
export function opsEventAlarmRoutes(app: FastifyInstance, db: Db) {
  const sql = db.admin;
  const audit = (staffId: string, action: string, detail: Record<string, unknown>, ip: string) =>
    sql`insert into admin.audit (staff_id, action, detail, ip) values (${staffId}, ${action}, ${sql.json(detail as never)}, ${ip})`;

  app.get("/api/logs/events/alarm", { preHandler: guard("logs", "read") }, async (req) => {
    const q = AlertQuery.parse(req.query ?? {});
    const alarm = await settingsOf(db);
    const alerts = await alertsOf(sql, { days: q.days }, 200);
    await audit(staffOf(req).id, "ops_events_read", { what: "alerts", days: q.days }, req.ip);
    return { alarm, days: q.days, alerts };
  });

  app.put("/api/logs/events/alarm", { preHandler: guard("logs", "write") }, async (req, reply) => {
    const change = AlarmChange.parse(req.body);
    const before = await settingsOf(db);
    const after = { ...before, ...change };
    if (after.baselineHours * 60 < after.windowMinutes * 4)
      return reply.code(400).send({ error: "baseline_too_short", message: "the baseline needs four windows at least" });
    await sql`
      update admin.ops_event_alarm set new_kinds = ${after.newKinds}, spikes = ${after.spikes},
        window_minutes = ${after.windowMinutes}, baseline_hours = ${after.baselineHours}, factor = ${after.factor},
        min_count = ${after.minCount}, changed_by = ${staffOf(req).id}, changed_at = now()`;
    await audit(staffOf(req).id, "ops_event_alarm_set", { ...change }, req.ip);
    return { alarm: await settingsOf(db) };
  });

  app.get<{ Params: { id: string } }>(
    "/api/logs/events/jobs/:id",
    { preHandler: guard("logs", "read") },
    async (req) => {
      const id = JobId.parse(req.params.id);
      const job = await jobOf(db.core, id);
      await audit(staffOf(req).id, "ops_events_read", { what: "job", found: job.kind !== null }, req.ip);
      return { job };
    },
  );
}
