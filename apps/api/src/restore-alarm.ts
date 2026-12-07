import { consoleRunsAlarm, fileAlarmTicket } from "./alarm-switch.js";
import type { Db, Sql } from "./db.js";
import { SYSTEMS } from "./restore-checks.js";
import { operationDay } from "./time/operation.js";

/*
 * The restore check's alarm (the portal's ADR 0380, moved here by ADR 0008 of the console; the portal's
 * ops/restore-checks.ts did the same until the switch `restoreAlarm` says `console`). deploy/restore-check.sh
 * writes one row per check into platform.restore_checks; the platform's team hears by ticket of a check
 * that failed, and of the newest check when none passed for 35 days (a monthly timer that stopped). The
 * check is the operator's choice (the portal's ADR 0390): switched off (platform_settings 'restoreCheck',
 * the default) the installation backs up with a system of its own and nothing here says anything.
 * What is filed, its wording and the marks that keep it from being filed twice (ticket_id and
 * overdue_ticket_id on the rows, platform_settings 'restoreCheckOverdue') are the portal's, so a ticket
 * the portal opened is not opened again.
 */

export const OVERDUE_DAYS = 35;
export const RESTORE_ALARM_EVERY_MS = 60 * 60_000;
/** A check still running after this long has stopped without a result. */
const RUNNING_LIMIT_MS = 12 * 3_600_000;

type Check = { key: string; ok: boolean; detail: string };
export type RestoreAlarmResult = { failed: number; overdue: boolean };

/** platform_settings 'restoreCheck', the console's switch: off without it. */
async function restoreCheckSetting(sql: Sql): Promise<{ enabled: boolean; since: Date | null }> {
  const [row] = await sql<
    { value: { enabled?: unknown; system?: unknown; since?: unknown } | null }[]
  >`select value from platform.platform_settings where key = 'restoreCheck'`;
  const v = row?.value ?? {};
  const known = SYSTEMS.some((s) => s === v.system);
  const since = typeof v.since === "string" && !Number.isNaN(Date.parse(v.since)) ? new Date(v.since) : null;
  return { enabled: v.enabled === true && known, since };
}

/**
 * One process at a time: every process runs the alarm at its start and hourly, and two that start
 * together (a deploy) would both find the same failed check without a ticket and file two.
 * The advisory lock is the portal's own (the same name), so the portal's job and this one never run at
 * once either. The whole round is one transaction: a ticket and the mark that it was filed stand together.
 */
export async function alertRestoreChecks(sql: Sql, page: string, now = new Date()): Promise<RestoreAlarmResult> {
  return sql.begin(async (tx): Promise<RestoreAlarmResult> => {
    const [mine] = await tx<
      { ok: boolean }[]
    >`select pg_try_advisory_xact_lock(hashtext('restore-check-alerts')) as ok`;
    if (!mine?.ok) return { failed: 0, overdue: false };
    // A transaction answers the same tagged queries as the pool; the type only lacks the pool's own methods.
    return alertOnce(tx as unknown as Sql, page, now);
  });
}

async function alertOnce(sql: Sql, page: string, now: Date): Promise<RestoreAlarmResult> {
  const setting = await restoreCheckSetting(sql);
  if (!setting.enabled) return { failed: 0, overdue: false };
  const failed = await fileFailedChecks(sql, page, now);
  return { failed, overdue: await fileOverdue(sql, page, now, setting.since) };
}

/** A check that ran over twelve hours counts as failed; each failed check without a ticket gets one. Returns how many. */
async function fileFailedChecks(sql: Sql, page: string, now: Date): Promise<number> {
  // A check still running for half a day has stopped without a result: it counts as failed.
  await sql`update platform.restore_checks set status = 'failed', finished_at = now(),
      checks = checks || jsonb_build_array(jsonb_build_object('key', 'finished', 'ok', false, 'detail', 'the check stopped without a result'))
    where status = 'running' and started_at < ${new Date(now.getTime() - RUNNING_LIMIT_MS)}`;
  const failedRows = await sql<{ id: string; startedAt: Date; checks: Check[] }[]>`
    select id, started_at, checks from platform.restore_checks where status = 'failed' and ticket_id is null order by started_at limit 10`;
  for (const r of failedRows) {
    const bad = (Array.isArray(r.checks) ? r.checks : []).filter((c) => !c.ok);
    const id = await fileAlarmTicket(sql, {
      reporterName: "Restore check",
      priority: "high",
      subject: `Restore check of ${operationDay(r.startedAt)} failed`,
      body:
        `The restore check of ${r.startedAt.toISOString()} could not bring the newest backup back completely. What failed: ` +
        (bad.length ? bad.map((c) => `${c.key} (${c.detail})`).join("; ") : "the check did not finish") +
        ". The protocol is in the admin console under Operations → Server. Run the check again on the portal's server (deploy/update.sh restore-check) once the cause is fixed.",
      page,
    });
    await sql`update platform.restore_checks set ticket_id = ${id} where id = ${r.id}`;
  }
  return failedRows.length;
}

/** The text of the ticket for 35 days without a passed check: the newest row's pass, or a check that never ran. */
function overdueBody(newest: boolean, since: Date | null, start: Date): string {
  return (
    (newest
      ? `The last restore check that passed was ${since ? operationDay(since) : "never"}. The monthly timer ` +
        "(academy-restore-check.timer) may have stopped, or the checks keep failing."
      : `The restore check is switched on since ${operationDay(start)}, but none has run. The server may lack its ` +
        "settings file (docs/backups.md, Checking a restore), or the backup system chosen in the console isn't the one named there.") +
    " Run one on the portal's server (deploy/update.sh restore-check); the protocols are in the admin console under Operations → Server." +
    " Where the installation checks its backups another way, switch the restore check off there."
  );
}

/** When none passed for 35 days, the newest check gets one ticket (or the setting notes it where there is no row). */
async function fileOverdue(sql: Sql, page: string, now: Date, switchedOn: Date | null): Promise<boolean> {
  const [newest] = await sql<{ id: string; overdueTicketId: string | null; lastPassed: Date | null }[]>`
    select id, overdue_ticket_id, (select max(started_at) from platform.restore_checks where status = 'passed') as last_passed
    from platform.restore_checks order by started_at desc limit 1`;
  const limit = new Date(now.getTime() - OVERDUE_DAYS * 86_400_000);
  const since = newest?.lastPassed ?? null;
  const [oldest] = await sql<
    { startedAt: Date | null }[]
  >`select min(started_at) as started_at from platform.restore_checks`;
  // The 35 days count from the last pass (or the first check), and never from before the switch went on.
  const from = [since ?? oldest?.startedAt ?? null, switchedOn]
    .filter((d): d is Date => d !== null)
    .reduce<Date | null>((a, b) => (a && a > b ? a : b), null);
  // Switched on and never run: there is no row to hold the ticket, so the setting notes that it went out.
  const [noted] = newest
    ? []
    : await sql<{ value: unknown }[]>`select value from platform.platform_settings where key = 'restoreCheckOverdue'`;
  const due = (newest ? !newest.overdueTicketId : noted?.value !== from?.toISOString()) && (from ?? now) < limit;
  if (!due) return false;
  // Due means the start is known (a missing one counts as now, which is never past the limit).
  const start = from ?? now;
  const id = await fileAlarmTicket(sql, {
    reporterName: "Restore check",
    priority: "high",
    subject: `No restore check passed for ${OVERDUE_DAYS} days`,
    body: overdueBody(newest !== undefined, since, start),
    page,
  });
  if (newest) await sql`update platform.restore_checks set overdue_ticket_id = ${id} where id = ${newest.id}`;
  else
    await sql`insert into platform.platform_settings (key, value) values ('restoreCheckOverdue', ${sql.json(start.toISOString())})
    on conflict (key) do update set value = excluded.value, updated_at = now()`;
  return true;
}

/** One round, where the console runs the alarm and its tables are there (the ticket system and the checks, moved). */
export async function restoreAlarmRound(db: Db, page: string): Promise<RestoreAlarmResult | null> {
  const [there] = await db.admin<{ ok: boolean }[]>`
    select to_regclass('platform.restore_checks') is not null and to_regclass('platform.support_tickets') is not null as ok`;
  if (!there?.ok || !(await consoleRunsAlarm(db.admin, "restoreAlarm"))) return null;
  return alertRestoreChecks(db.admin, page);
}
