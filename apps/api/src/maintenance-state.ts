import type { Sql } from "./db.js";

/**
 * What nginx's static maintenance page reads (the portal's ADR 0355, the console's ADR 0007): the public
 * view of the window under way or the next announced one, from `platform.maintenance_windows`, which
 * the console owns. Times, phase and the public note only: no reason, no names, no test accounts, and
 * not the window's id. It is the same shape the portal's writer made before, so the page
 * (deploy/maintenance/academy-maintenance.html) reads it as before.
 */

export type MaintenancePhase = "none" | "announced" | "warning" | "locked" | "testing";

/** The warning phase: the last hour before the lock. */
export const WARNING_MS = 60 * 60_000;

export interface StaticMaintenance {
  generatedAt: string;
  phase: MaintenancePhase;
  window: {
    startsAt: string;
    plannedEndAt: string;
    lockedSince: string | null;
    overrun: boolean;
    note: Record<string, string>;
  } | null;
}

interface Row {
  startsAt: Date;
  plannedEndAt: Date;
  lockStart: Date | null;
  testingSince: Date | null;
  publicNote: Record<string, unknown> | null;
}

/** Plain text per language (two letters), at most 300 characters each, none empty. */
const notes = (raw: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(raw)
      .filter((e): e is [string, string] => /^[a-z]{2}$/.test(e[0]) && typeof e[1] === "string" && e[1].trim() !== "")
      .map(([k, v]) => [k, v.slice(0, 300)]),
  );

/** The state at `now`: the lock under way, else the next announced window. */
export async function readStaticMaintenance(sql: Sql, now = new Date()): Promise<StaticMaintenance> {
  // The lock begins at the earlier of locked_at (by hand) and starts_at (only once announced).
  const rows = await sql<Row[]>`
    select starts_at, planned_end_at, testing_since, public_note,
      least(locked_at, case when announced_at is not null then starts_at end) as lock_start
    from platform.maintenance_windows
    where ended_at is null and cancelled_at is null and (announced_at is not null or locked_at is not null)
    order by coalesce(least(locked_at, case when announced_at is not null then starts_at end), starts_at)
    limit 10`;
  const locked = rows.find((r) => r.lockStart && r.lockStart <= now);
  const next = locked ?? rows.find((r) => r.lockStart && r.lockStart > now);
  const generatedAt = now.toISOString();
  if (!next?.lockStart) return { generatedAt, phase: "none", window: null };
  const phase: MaintenancePhase = locked
    ? locked.testingSince && locked.testingSince <= now
      ? "testing"
      : "locked"
    : next.lockStart.getTime() - now.getTime() <= WARNING_MS
      ? "warning"
      : "announced";
  return {
    generatedAt,
    phase,
    window: {
      startsAt: next.lockStart.toISOString(),
      plannedEndAt: next.plannedEndAt.toISOString(),
      lockedSince: locked?.lockStart ? locked.lockStart.toISOString() : null,
      overrun: !!locked && next.plannedEndAt <= now,
      note: notes(next.publicNote ?? {}),
    },
  };
}
