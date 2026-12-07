/**
 * A maintenance window as the console reads and shows it: its row, its phase, its view with notices, backups and
 * the live sessions in its time, and the context maintenanceRoutes (maintenance.ts) builds once for its routes.
 */
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";

/** Where a window stands, from a draft through the lock and its tests to its end or cancelling. */
export type Phase = "draft" | "announced" | "warning" | "locked" | "testing" | "ended" | "cancelled";

/** A maintenance_windows row as COLUMNS reads it, with its lock start worked out. */
export interface Row {
  id: string;
  startsAt: Date;
  plannedEndAt: Date;
  reason: string;
  publicNote: Record<string, string>;
  shortNotice: string | null;
  announcedAt: Date | null;
  announcedBy: string | null;
  changedAt: Date | null;
  lockedAt: Date | null;
  lockedBy: string | null;
  lockStart: Date | null;
  testingSince: Date | null;
  testAccounts: string[];
  endedAt: Date | null;
  endedBy: string | null;
  cancelledAt: Date | null;
  cancelledBy: string | null;
  createdBy: string;
  createdAt: Date;
}

/** A moment as ISO text, or null without one. */
export const iso = (d: Date | null) => d?.toISOString() ?? null;

/** The phase of a window at a moment (now by default); a lock starts at locking or at the announced start. */
export function phaseOf(
  w: Pick<Row, "cancelledAt" | "endedAt" | "lockStart" | "testingSince" | "announcedAt">,
  now = new Date(),
): Phase {
  if (w.cancelledAt) return "cancelled";
  if (w.endedAt) return "ended";
  if (w.lockStart && w.lockStart <= now) return w.testingSince && w.testingSince <= now ? "testing" : "locked";
  if (!w.announcedAt) return "draft";
  return w.lockStart && w.lockStart.getTime() - now.getTime() <= 3600_000 ? "warning" : "announced";
}
/** Whether a phase is a lock under way (with or without test accounts). */
export const locked = (p: Phase) => p === "locked" || p === "testing";
/** Whether a phase can still be changed, cancelled or locked: not locked, ended or cancelled yet. */
export const open = (p: Phase) => p === "draft" || p === "announced" || p === "warning";

/** The columns of a window as Row has them, the lock start included. */
export const COLUMNS = (sql: Sql) => sql`
  id, starts_at, planned_end_at, reason, public_note, short_notice, announced_at, announced_by, changed_at, locked_at, locked_by,
  least(locked_at, case when announced_at is not null then starts_at end) as lock_start,
  testing_since, test_accounts, ended_at, ended_by, cancelled_at, cancelled_by, created_by, created_at`;

/**
 * Who gets the announcement: one per address with a confirmed address and a membership in force (the portal's
 * ops/maintenance-mail.ts).
 */
export const recipients = (sql: Sql) => sql<{ n: number }[]>`
  select count(distinct a.email)::int as n from accounts a
  where a.email not like '%.invalid' and (a.email_verified_at is not null or a.last_sign_in_at is not null)
    and (a.tenant_id is null or exists (select 1 from users u where u.account_id = a.id and u.erased_at is null and u.suspended_at is null))`;

/** What maintenanceRoutes builds once and hands to each part of its routes: database, log, guard and helpers. */
export interface MaintenanceContext {
  sql: Sql;
  auth: Auth;
  admins: ReturnType<typeof guard>;
  one: (id: string) => Promise<Row>;
  portalThere: () => Promise<boolean>;
  view: (w: Row) => ReturnType<typeof windowView>;
  affected: (from: Date, to: Date) => ReturnType<typeof affectedSessions>;
  quiet: () => ReturnType<typeof quietNow>;
  noOverlap: (from: Date, to: Date, except: string | null) => Promise<void>;
  audit: (staffId: string, action: string, detail: Record<string, unknown>, ip: string) => Promise<void>;
}

/** The context of maintenanceRoutes: its helpers bound to the portal's database and the console's log. */
export function maintenanceContext(db: Db, config: Config): MaintenanceContext {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const admins = guard("maintenance.lock", "write", "only platform administrators lock, test and open the platform");
  const m: MaintenanceContext = {
    sql,
    auth,
    admins,
    one: (id) => oneWindow(sql, id),
    portalThere: () => portalInstalled(sql),
    view: (w) => windowView(m, w),
    affected: (from, to) => affectedSessions(sql, from, to),
    quiet: () => quietNow(sql),
    noOverlap: (from, to, except) => checkOverlap(sql, from, to, except),
    audit: (staffId, action, detail, ip) => auth.audit(staffId, action, detail, ip),
  };
  return m;
}

/** One window by its id, or a 404. */
async function oneWindow(sql: Sql, id: string): Promise<Row> {
  const [w] = await sql<Row[]>`select ${COLUMNS(sql)} from maintenance_windows where id = ${id}`;
  if (!w) throw new AuthError(404, "not_found", "no such maintenance window");
  return w;
}

/** Whether the portal is installed: a console installed before it plans windows without people to tell (ADR 0449). */
const portalInstalled = async (sql: Sql) =>
  (await sql<{ there: boolean }[]>`select to_regclass('public.accounts') is not null as there`)[0]?.there === true;

/** A window as the console shows it: its phase, times, notices, backups, test accounts and the sessions in its time. */
async function windowView(m: MaintenanceContext, w: Row) {
  const { sql, portalThere, affected } = m;
  const phase = phaseOf(w);
  const portal = await portalThere();
  const notices = await sql<{ kind: string; sent: number; failed: number }[]>`
      select kind, count(*) filter (where sent_at is not null)::int as sent, count(*) filter (where sent_at is null and error is not null)::int as failed
      from maintenance_notices where window_id = ${w.id} group by kind`;
  const backups = await sql<
    {
      id: string;
      status: string;
      startedAt: Date;
      finishedAt: Date | null;
      sizeBytes: string | null;
      checksum: string | null;
      commits: Record<string, string>;
      error: string | null;
      restoredAt: Date | null;
      restoreStatus: string | null;
      restoreError: string | null;
    }[]
  >`
      select id, status, started_at, finished_at, size_bytes, checksum, commits, error, restored_at, restore_status, restore_error
      from maintenance_backups where window_id = ${w.id} order by started_at desc`;
  const tests =
    portal && w.testAccounts.length
      ? (
          await sql<
            { email: string }[]
          >`select distinct email from accounts where id = any(${w.testAccounts}::uuid[]) order by email`
        ).map((r) => r.email)
      : [];
  // Each open or locked window its own: the live sessions in its time, not only the earliest window's.
  const touched =
    portal && (open(phase) || locked(phase)) ? await affected(w.lockStart ?? w.startsAt, w.plannedEndAt) : [];
  return {
    id: w.id,
    phase,
    startsAt: w.startsAt.toISOString(),
    plannedEndAt: w.plannedEndAt.toISOString(),
    reason: w.reason,
    publicNote: w.publicNote,
    shortNotice: w.shortNotice,
    announcedAt: iso(w.announcedAt),
    announcedBy: w.announcedBy,
    changedAt: iso(w.changedAt),
    lockStart: iso(w.lockStart),
    lockedBy: w.lockedBy,
    testingSince: iso(w.testingSince),
    testAccounts: tests,
    endedAt: iso(w.endedAt),
    endedBy: w.endedBy,
    cancelledAt: iso(w.cancelledAt),
    cancelledBy: w.cancelledBy,
    createdBy: w.createdBy,
    createdAt: w.createdAt.toISOString(),
    overrun: locked(phase) && w.plannedEndAt <= new Date(),
    notices: Object.fromEntries(notices.map((n) => [n.kind, { sent: n.sent, failed: n.failed }])),
    affected: touched,
    backups: backups.map((b) => ({
      ...b,
      startedAt: b.startedAt.toISOString(),
      finishedAt: iso(b.finishedAt),
      restoredAt: iso(b.restoredAt),
      sizeBytes: b.sizeBytes === null ? null : Number(b.sizeBytes),
    })),
  };
}

/**
 * Live sessions in a window's time. The portal mails their hosts, presenters and registered
 * participants itself (its ops/maintenance-mail.ts, notice live_affected), once the window is announced.
 */
async function affectedSessions(sql: Sql, from: Date, to: Date) {
  return (
    await sql<
      {
        id: string;
        title: string;
        organisation: string;
        host: string | null;
        hostEmail: string | null;
        startsAt: Date;
        minutes: number;
      }[]
    >`
      select s.id, s.title, t.name as organisation, u.name as host, u.email as host_email, s.scheduled_start as starts_at, s.duration_minutes as minutes
      from console_live_sessions() s join tenants t on t.id = s.tenant_id left join users u on u.id = s.host_id
      where s.status in ('scheduled', 'live') and s.scheduled_start < ${to} and s.scheduled_start + make_interval(mins => s.duration_minutes) > ${from}
      order by s.scheduled_start limit 200`
  ).map((a) => ({ ...a, startsAt: a.startsAt.toISOString() }));
}

/**
 * Whether the portal is quiet: nothing that writes is still under way. A live session marked live
 * counts too: its room closes at the lock, and what it writes (attendance, chat,
 * recording marks) should be in before the backup.
 */
async function quietNow(sql: Sql) {
  const [q] = await sql<{ factorySteps: number; labSessions: number; liveSessions: number; jobs: number }[]>`
      select (select count(*)::int from kit_jobs where status = 'running' and locked_until > now()) as factory_steps,
        (select count(*)::int from lab_sessions where status in ('starting', 'running', 'stopping')) as lab_sessions,
        (select count(*)::int from console_live_sessions() where status = 'live') as live_sessions,
        (select count(*)::int from platform_jobs where status = 'running' and locked_until > now()) as jobs`;
  return { ...q!, quiet: q!.factorySteps === 0 && q!.labSessions === 0 && q!.liveSessions === 0 && q!.jobs === 0 };
}

/** No two windows overlap, and only one lock at a time. */
async function checkOverlap(sql: Sql, from: Date, to: Date, except: string | null) {
  const [clash] = await sql`
      select 1 from maintenance_windows where cancelled_at is null and ended_at is null and id <> ${except ?? "00000000-0000-0000-0000-000000000000"}
        and starts_at < ${to} and planned_end_at > ${from}`;
  if (clash) throw new AuthError(409, "maintenance_overlap", "another maintenance window overlaps this time");
}
