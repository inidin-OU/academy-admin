/*
 * Maintenance windows (the portal's ADR 0284): Operations → Maintenance. The console plans,
 * announces, moves and cancels windows in maintenance_windows; the portal mails everyone, warns the
 * people signed in, and locks itself at the start. Locking by hand, the test accounts and ending a
 * lock are for platform administrators only, each right after a second step: whoever does them stops
 * or opens the whole platform. A window's row, phase and view are in maintenance-windows.ts.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard, watch } from "./guard.js";
import {
  COLUMNS,
  iso,
  locked,
  maintenanceContext,
  open,
  phaseOf,
  recipients,
  type MaintenanceContext,
  type Row,
} from "./maintenance-windows.js";

export { phaseOf, type Phase } from "./maintenance-windows.js";

/** The announcement comes at least this long before the start, unless a reason is given. */
export const LEAD_MS = 48 * 3600_000;
const LANGUAGES = ["en", "de", "fr", "es", "it", "et"] as const;

const Instant = z.iso.datetime({ offset: true }).transform((s) => new Date(s));
/** Plain text, one paragraph, no links: it goes to everyone, by mail too. */
const Note = z
  .string()
  .trim()
  .max(300)
  .refine((s) => !/https?:\/\/|www\.|<|>/i.test(s), "plain text without links")
  .refine((s) => !/[\r\n]/.test(s), "one paragraph");
const PublicNote = z
  .partialRecord(z.enum(LANGUAGES), Note)
  .transform((n) => Object.fromEntries(Object.entries(n).filter(([, v]) => v)));
const Reason = z.string().trim().min(3).max(2000);

const Window = z
  .object({ startsAt: Instant, plannedEndAt: Instant, reason: Reason, publicNote: PublicNote.default({}) })
  .refine((w) => w.plannedEndAt > w.startsAt, { message: "the end comes after the start", path: ["plannedEndAt"] })
  .refine((w) => w.plannedEndAt.getTime() - w.startsAt.getTime() <= 24 * 3600_000, {
    message: "a window lasts at most 24 hours",
    path: ["plannedEndAt"],
  });
/** The body that plans a window: its start, planned end, reason and the note people read. */
export const PlanWindow = Window;
/** The body that moves or rewords a window that is not locked yet: as when planning it. */
export const ChangeWindow = Window;
/** The body that announces a window; a short-notice reason lets it come closer than 48 hours. */
export const Announce = z.object({ shortNotice: z.string().trim().min(3).max(2000).optional() });
/** The body that locks a planned window now; without an announcement it needs a reason. */
export const LockNow = z.object({ reason: Reason.optional() });
/** The body that names the accounts which may sign in and check the portal during a lock. */
export const TestAccounts = z.object({ emails: z.array(z.email().transform((e) => e.toLowerCase())).max(20) });
/** The body that gives a lock under way a new planned end. */
export const Extend = z.object({ plannedEndAt: Instant });
const Id = z.object({ id: z.uuid() });

/** The routes of Operations → Maintenance, registered in parts that share one context. */
export function maintenanceRoutes(app: FastifyInstance, db: Db, config: Config) {
  const m = maintenanceContext(db, config);
  registerWindows(app, m);
  registerChanges(app, m);
  registerLocks(app, m);
  registerEnds(app, m);
}

/** The current lock for everyone watching, the list for the maintenance area, and planning a window. */
function registerWindows(app: FastifyInstance, m: MaintenanceContext) {
  const { sql, one, portalThere, view, quiet, noOverlap, audit } = m;
  // Everyone in the watching team sees whether a lock is on (the bar over every page).
  app.get("/api/maintenance/current", { preHandler: watch }, async () => {
    const rows = await sql<
      Row[]
    >`select ${COLUMNS(sql)} from maintenance_windows where ended_at is null and cancelled_at is null and (announced_at is not null or locked_at is not null) order by starts_at limit 5`;
    const w = rows
      .map((r) => ({ r, phase: phaseOf(r) }))
      .sort((a, b) => Number(locked(b.phase)) - Number(locked(a.phase)))[0];
    return {
      current: w
        ? {
            id: w.r.id,
            phase: w.phase,
            startsAt: iso(w.r.lockStart) ?? w.r.startsAt.toISOString(),
            plannedEndAt: w.r.plannedEndAt.toISOString(),
          }
        : null,
    };
  });

  app.get("/api/maintenance", { preHandler: guard("maintenance", "read") }, async () => {
    const rows = await sql<
      Row[]
    >`select ${COLUMNS(sql)} from maintenance_windows order by coalesce(ended_at, cancelled_at) desc nulls first, starts_at desc limit 30`;
    const windows = await Promise.all(rows.map(view));
    // The mails name each recipient's own zone (the portal's ADR 0535, addendum Z6): no zone of the mails to keep here.
    const [tz] = await sql<{ deployGate: boolean }[]>`
      select coalesce((select deploy_gate from platform_operator limit 1), false) as deploy_gate`;
    const waiting = await sql<{ commit: string; subject: string | null; requestedAt: Date }[]>`
      select commit, subject, requested_at from portal_deploys where status = 'waiting' order by requested_at limit 50`;
    const portal = await portalThere();
    const [r] = portal ? await recipients(sql) : [{ n: 0 }];
    return {
      windows,
      deployGate: tz!.deployGate,
      waitingDeploys: waiting.map((d) => ({
        commit: d.commit,
        subject: d.subject,
        requestedAt: d.requestedAt.toISOString(),
      })),
      recipients: r!.n,
      leadHours: LEAD_MS / 3600_000,
      status: portal ? await quiet() : { factorySteps: 0, labSessions: 0, liveSessions: 0, jobs: 0, quiet: true },
    };
  });

  app.post("/api/maintenance", { preHandler: guard("maintenance", "write") }, async (req, reply) => {
    const body = PlanWindow.parse(req.body);
    if (body.startsAt <= new Date())
      throw new AuthError(400, "maintenance_in_past", "the start lies in the past; lock now instead");
    await noOverlap(body.startsAt, body.plannedEndAt, null);
    const [w] = await sql<{ id: string }[]>`
      insert into maintenance_windows (starts_at, planned_end_at, reason, public_note, created_by)
      values (${body.startsAt}, ${body.plannedEndAt}, ${body.reason}, ${sql.json(body.publicNote as never)}, ${req.staff!.email}) returning id`;
    await audit(
      req.staff!.id,
      "maintenance_planned",
      { id: w!.id, startsAt: body.startsAt.toISOString(), plannedEndAt: body.plannedEndAt.toISOString() },
      req.ip,
    );
    return reply.code(201).send({ window: await view(await one(w!.id)) });
  });
}

/** Moving, announcing and cancelling a window that is not locked yet. */
function registerChanges(app: FastifyInstance, m: MaintenanceContext) {
  const { sql, one, view, noOverlap, audit } = m;
  // Moving an announced window mails everyone told of it again (changed_at), the portal's mail worker does that.
  app.put<{ Params: { id: string } }>(
    "/api/maintenance/:id",
    { preHandler: guard("maintenance", "write") },
    async (req) => {
      const { id } = Id.parse(req.params);
      const body = ChangeWindow.parse(req.body);
      const w = await one(id);
      const phase = phaseOf(w);
      if (!open(phase)) throw new AuthError(409, "maintenance_not_open", "this window can't be changed any more");
      if (body.startsAt <= new Date())
        throw new AuthError(400, "maintenance_in_past", "the start lies in the past; lock now instead");
      await noOverlap(body.startsAt, body.plannedEndAt, id);
      const moved =
        w.startsAt.getTime() !== body.startsAt.getTime() || w.plannedEndAt.getTime() !== body.plannedEndAt.getTime();
      if (w.announcedAt && moved && body.startsAt.getTime() - Date.now() < LEAD_MS && !w.shortNotice)
        throw new AuthError(
          409,
          "maintenance_short_notice",
          `moved this close, the window needs a reason for the short notice: announce it again with one`,
        );
      await sql`
      update maintenance_windows set starts_at = ${body.startsAt}, planned_end_at = ${body.plannedEndAt}, reason = ${body.reason},
        public_note = ${sql.json(body.publicNote as never)}, updated_at = now(),
        changed_at = case when announced_at is not null and ${moved} then now() else changed_at end
      where id = ${id}`;
      await audit(
        req.staff!.id,
        "maintenance_changed",
        { id, moved, startsAt: body.startsAt.toISOString(), plannedEndAt: body.plannedEndAt.toISOString() },
        req.ip,
      );
      return { window: await view(await one(id)) };
    },
  );

  // Announcing sends the mail to everyone; closer than 48 hours only with a reason.
  app.post<{ Params: { id: string } }>(
    "/api/maintenance/:id/announce",
    { preHandler: guard("maintenance", "write") },
    async (req) => {
      const { id } = Id.parse(req.params);
      const body = Announce.parse(req.body ?? {});
      const w = await one(id);
      if (phaseOf(w) !== "draft" && !(w.announcedAt && body.shortNotice))
        throw new AuthError(409, "maintenance_not_draft", "this window was announced already");
      if (w.startsAt <= new Date())
        throw new AuthError(400, "maintenance_in_past", "the start lies in the past; lock now instead");
      if (w.startsAt.getTime() - Date.now() < LEAD_MS && !body.shortNotice)
        throw new AuthError(
          409,
          "maintenance_short_notice",
          "less than 48 hours ahead: give the reason for the short notice",
        );
      await sql`
      update maintenance_windows set announced_at = coalesce(announced_at, now()), announced_by = coalesce(announced_by, ${req.staff!.email}),
        short_notice = coalesce(${body.shortNotice ?? null}, short_notice), updated_at = now()
      where id = ${id}`;
      await audit(
        req.staff!.id,
        "maintenance_announced",
        { id, startsAt: w.startsAt.toISOString(), shortNotice: !!body.shortNotice },
        req.ip,
      );
      return { window: await view(await one(id)) };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/maintenance/:id/cancel",
    { preHandler: guard("maintenance", "write") },
    async (req) => {
      const { id } = Id.parse(req.params);
      const w = await one(id);
      if (!open(phaseOf(w)))
        throw new AuthError(409, "maintenance_not_open", "a lock under way is ended, not cancelled");
      await sql`update maintenance_windows set cancelled_at = now(), cancelled_by = ${req.staff!.email}, updated_at = now() where id = ${id} and locked_at is null`;
      await audit(req.staff!.id, "maintenance_cancelled", { id, announced: !!w.announcedAt }, req.ip);
      return { window: await view(await one(id)) };
    },
  );
}

/** Locking (an emergency window, or a planned one now) and the test accounts during a lock: administrators only. */
function registerLocks(app: FastifyInstance, m: MaintenanceContext) {
  const { sql, auth, admins, one, view, audit } = m;
  // An emergency: a window that locks at once, without an announcement, with a reason.
  app.post("/api/maintenance/lock-now", { preHandler: admins }, async (req, reply) => {
    await auth.requireFresh(req.sessionToken);
    const body = z
      .object({ plannedEndAt: Instant, reason: Reason, publicNote: PublicNote.default({}) })
      .parse(req.body);
    if (body.plannedEndAt <= new Date())
      throw new AuthError(400, "maintenance_in_past", "the planned end lies in the past");
    const [other] = await sql`
      select 1 from maintenance_windows where cancelled_at is null and ended_at is null
        and least(locked_at, case when announced_at is not null then starts_at end) <= now()`;
    if (other) throw new AuthError(409, "maintenance_overlap", "another lock is under way");
    const [w] = await sql<{ id: string }[]>`
      insert into maintenance_windows (starts_at, planned_end_at, reason, public_note, locked_at, locked_by, created_by)
      values (now(), ${body.plannedEndAt}, ${body.reason}, ${sql.json(body.publicNote as never)}, now(), ${req.staff!.email}, ${req.staff!.email}) returning id`;
    await audit(req.staff!.id, "maintenance_locked", { id: w!.id, announced: false, reason: body.reason }, req.ip);
    return reply.code(201).send({ window: await view(await one(w!.id)) });
  });

  // Locking now: also a draft, without an announcement (an emergency), then with a reason.
  app.post<{ Params: { id: string } }>("/api/maintenance/:id/lock", { preHandler: admins }, async (req) => {
    await auth.requireFresh(req.sessionToken);
    const { id } = Id.parse(req.params);
    const body = LockNow.parse(req.body ?? {});
    const w = await one(id);
    if (!open(phaseOf(w)))
      throw new AuthError(409, "maintenance_not_open", "this window is locked, ended or cancelled already");
    if (!w.announcedAt && !body.reason)
      throw new AuthError(409, "maintenance_reason_required", "locking without an announcement needs a reason");
    const [other] = await sql`
      select 1 from maintenance_windows where id <> ${id} and cancelled_at is null and ended_at is null
        and least(locked_at, case when announced_at is not null then starts_at end) <= now()`;
    if (other) throw new AuthError(409, "maintenance_overlap", "another lock is under way");
    await sql`
      update maintenance_windows set locked_at = now(), locked_by = ${req.staff!.email},
        reason = case when ${body.reason ?? null}::text is null then reason else reason || E'\n' || ${body.reason ?? ""} end,
        planned_end_at = greatest(planned_end_at, now() + interval '15 minutes'), updated_at = now()
      where id = ${id}`;
    await audit(
      req.staff!.id,
      "maintenance_locked",
      { id, announced: !!w.announcedAt, reason: body.reason ?? null },
      req.ip,
    );
    return { window: await view(await one(id)) };
  });

  // The accounts that may sign in and check the portal while the lock holds for everyone else.
  app.put<{ Params: { id: string } }>("/api/maintenance/:id/test-accounts", { preHandler: admins }, async (req) => {
    await auth.requireFresh(req.sessionToken);
    const { id } = Id.parse(req.params);
    const body = TestAccounts.parse(req.body);
    const w = await one(id);
    if (!locked(phaseOf(w)))
      throw new AuthError(409, "maintenance_not_locked", "test accounts sign in only during a lock");
    const accounts = body.emails.length
      ? await sql<
          { id: string; email: string }[]
        >`select id, email from accounts where email = any(${body.emails}::text[])`
      : [];
    const missing = body.emails.filter((e) => !accounts.some((a) => a.email === e));
    if (missing.length)
      throw new AuthError(404, "maintenance_unknown_accounts", "no account with these addresses", { missing });
    const ids = [...new Set(accounts.map((a) => a.id))].slice(0, 50);
    await sql`
      update maintenance_windows set test_accounts = ${ids}::uuid[],
        testing_since = case when cardinality(${ids}::uuid[]) = 0 then null else coalesce(testing_since, now()) end, updated_at = now()
      where id = ${id}`;
    await audit(req.staff!.id, "maintenance_test_accounts", { id, emails: body.emails }, req.ip);
    return { window: await view(await one(id)) };
  });
}

/** A new end for a lock, ending it, and the deploy gate the portal's deploy script reads. */
function registerEnds(app: FastifyInstance, m: MaintenanceContext) {
  const { sql, auth, admins, one, view, audit } = m;
  app.put<{ Params: { id: string } }>(
    "/api/maintenance/:id/end-time",
    { preHandler: guard("maintenance", "write") },
    async (req) => {
      const { id } = Id.parse(req.params);
      const body = Extend.parse(req.body);
      const w = await one(id);
      if (!locked(phaseOf(w)))
        throw new AuthError(409, "maintenance_not_locked", "only a lock under way gets a new end");
      if (body.plannedEndAt <= new Date())
        throw new AuthError(400, "maintenance_in_past", "the new end lies in the past");
      await sql`update maintenance_windows set planned_end_at = ${body.plannedEndAt}, updated_at = now() where id = ${id}`;
      await audit(
        req.staff!.id,
        "maintenance_end_moved",
        { id, plannedEndAt: body.plannedEndAt.toISOString() },
        req.ip,
      );
      return { window: await view(await one(id)) };
    },
  );

  // Opening the platform again: the lock ends, people sign in, the portal's background work starts.
  app.post<{ Params: { id: string } }>("/api/maintenance/:id/end", { preHandler: admins }, async (req) => {
    await auth.requireFresh(req.sessionToken);
    const { id } = Id.parse(req.params);
    const w = await one(id);
    if (!locked(phaseOf(w))) throw new AuthError(409, "maintenance_not_locked", "this window isn't locked");
    await sql`update maintenance_windows set ended_at = now(), ended_by = ${req.staff!.email}, updated_at = now() where id = ${id}`;
    const backups = await sql<
      { n: number }[]
    >`select count(*)::int as n from maintenance_backups where window_id = ${id} and status = 'done'`;
    await audit(req.staff!.id, "maintenance_ended", { id, backups: backups[0]!.n }, req.ip);
    return { window: await view(await one(id)) };
  });

  // Portal deploys only in a maintenance window (or as a hotfix): the portal's deploy script reads it.
  app.put("/api/maintenance/deploy-gate", { preHandler: admins }, async (req) => {
    await auth.requireFresh(req.sessionToken);
    const { on } = z.object({ on: z.boolean() }).parse(req.body);
    const [row] = await sql`update platform_operator set deploy_gate = ${on} returning deploy_gate`;
    if (!row)
      await sql`insert into platform_operator (id, deploy_gate) values (true, ${on}) on conflict (id) do update set deploy_gate = excluded.deploy_gate`;
    await audit(req.staff!.id, "maintenance_deploy_gate", { on }, req.ip);
    return { deployGate: on };
  });
}
