/**
 * The queries of the alarm on the platform's errors (migration 0058, ADR 0053): the team's settings, the kinds new
 * since the last look, the kinds whose count jumped in a window, and the alerts raised. The tables are the console's
 * own in `admin` and `platform`, so its own role reads and writes them. Kinds, counts and times only.
 */
import { z } from "zod";
import type { Sql } from "./db.js";

/** The alarm's settings, as the team sets them (Logs → Errors and events, Alerts). */
export const AlarmSettings = z.object({
  newKinds: z.boolean().describe("Whether a kind of error never seen before (level error or fatal) raises an alert"),
  spikes: z.boolean().describe("Whether a kind whose count jumps far above its baseline in one window raises one"),
  windowMinutes: z.int().min(5).max(240).describe("A spike's window, in minutes (default 15)"),
  baselineHours: z.int().min(1).max(336).describe("The hours a kind's baseline averages over (default 24)"),
  factor: z.number().min(2).max(1000).describe("How many times its baseline a window must bring (default 10)"),
  minCount: z.int().min(5).max(1_000_000).describe("The fewest occurrences in a window that count as a spike (50)"),
});
/** One of the settings. */
export type AlarmSettings = z.infer<typeof AlarmSettings>;

/** The settings as stored, with when the alarm began to watch and the ticket its alerts go to. */
export interface AlarmState extends AlarmSettings {
  watchedFrom: Date;
  ticketId: string | null;
  changedAt: Date;
}

/** A kind needs this many windows of history before it can spike: a kind younger than that is new, not rising. */
export const WARMUP_WINDOWS = 4;
/** After a spike alert, the same kind raises no other for this long: one storm, one alert. */
export const SPIKE_QUIET_HOURS = 6;
/** At most this many alerts a look raises of each reason; the rest wait for the next look. */
export const MAX_PER_LOOK = 50;

/** The alarm's row; null before migration 0058 ran. */
export async function alarmState(sql: Sql): Promise<AlarmState | null> {
  const [row] = await sql<(Omit<AlarmState, "factor"> & { factor: number | string })[]>`
    select new_kinds, spikes, window_minutes, baseline_hours, factor, min_count, watched_from, ticket_id, changed_at
    from admin.ops_event_alarm`;
  return row ? { ...row, factor: Number(row.factor) } : null;
}

/** An alert as raised and kept. */
export interface RaisedAlert {
  id: string;
  fingerprint: string;
  reason: "new" | "spike";
  windowFrom: Date;
  windowTo: Date;
  count: string;
  baseline: number | null;
  level: string;
  component: string;
}

const RETURNED = (sql: Sql) =>
  sql`id::text, fingerprint, reason, window_from, window_to, count::text, baseline, level, component`;

/**
 * Kinds of error first seen since the alarm watches (at most a day back), errors and fatal ones, never alerted as new:
 * one alert each. A kind is new once; the unique window start keeps two looks at the same time from raising two.
 */
export async function raiseNewKinds(sql: Sql, from: Date): Promise<RaisedAlert[]> {
  return sql<RaisedAlert[]>`
    insert into admin.ops_event_alerts (fingerprint, reason, window_from, window_to, count, level, component)
    select o.fingerprint, 'new', o.first_seen, greatest(o.first_seen, now()), o.count, o.level, o.component
    from platform.ops_events o
    where o.level in ('error', 'fatal') and o.first_seen >= greatest(${from}::timestamptz, now() - interval '1 day')
      and not exists (select 1 from admin.ops_event_alerts a where a.fingerprint = o.fingerprint and a.reason = 'new')
    order by o.first_seen limit ${MAX_PER_LOOK}
    on conflict do nothing
    returning ${RETURNED(sql)}`;
}

/** One kind's window, as the look counted it. */
export interface Counted {
  fingerprint: string;
  /** Occurrences since the last count. */
  delta: number;
  /** The baseline before this window. */
  before: number;
  /** Windows of history before this one. */
  windows: number;
  /** How many windows passed since the last count (more than one when the console was away). */
  spans: number;
  since: Date;
}

/**
 * Counts every kind whose window is over: what it brought since the last count, and its baseline moved on by as many
 * windows as passed (exponentially weighted: a window weighs window ÷ baseline hours). A kind without a row yet gets
 * one; one older than the warm-up starts with it done, so a kind that comes back after a quiet time can spike.
 */
export async function countWindows(sql: Sql, s: AlarmSettings): Promise<Counted[]> {
  const windowSecs = s.windowMinutes * 60;
  const weight = s.windowMinutes / (s.baselineHours * 60);
  await sql`
    insert into admin.ops_event_watch (fingerprint, counted, counted_at, windows)
    select o.fingerprint, o.count, now(),
      case when o.first_seen < now() - make_interval(secs => ${windowSecs * WARMUP_WINDOWS}) then ${WARMUP_WINDOWS} else 0 end
    from platform.ops_events o
    where not exists (select 1 from admin.ops_event_watch w where w.fingerprint = o.fingerprint)
    on conflict do nothing`;
  const rows = await sql<
    (Omit<Counted, "delta" | "spans" | "before"> & { delta: string; spans: string; baselineBefore: number })[]
  >`
    with due as (
      select w.fingerprint, o.count as now_count, greatest(o.count - w.counted, 0) as delta, w.baseline as baseline_before,
        w.windows, w.counted_at as since,
        greatest(extract(epoch from now() - w.counted_at) / ${windowSecs}, 1)::double precision as spans
      from admin.ops_event_watch w join platform.ops_events o on o.fingerprint = w.fingerprint
      where w.counted_at <= now() - make_interval(secs => ${windowSecs})
      for update of w skip locked
    )
    update admin.ops_event_watch w set counted = d.now_count, counted_at = now(),
      baseline = power(1 - ${weight}::double precision, d.spans) * d.baseline_before
        + (1 - power(1 - ${weight}::double precision, d.spans)) * (d.delta / d.spans),
      windows = least(w.windows + floor(d.spans)::int, 1000000)
    from due d where w.fingerprint = d.fingerprint
    returning d.fingerprint, d.delta::text, d.baseline_before, d.windows, d.spans::text, d.since`;
  return rows.map(({ baselineBefore, ...r }) => ({
    ...r,
    delta: Number(r.delta),
    spans: Number(r.spans),
    before: Number(baselineBefore),
  }));
}

/** Whether a counted window is a spike: a full window, a warm kind, enough occurrences, far above its baseline. */
export function isSpike(c: Counted, s: AlarmSettings): boolean {
  return (
    c.spans < 2 && c.windows >= WARMUP_WINDOWS && c.delta >= s.minCount && c.delta >= s.factor * Math.max(c.before, 1)
  );
}

/** Raises a spike's alert, unless the kind spiked within the quiet hours; null when it raised none. */
export async function raiseSpike(sql: Sql, c: Counted): Promise<RaisedAlert | null> {
  const [row] = await sql<RaisedAlert[]>`
    insert into admin.ops_event_alerts (fingerprint, reason, window_from, window_to, count, baseline, level, component)
    select o.fingerprint, 'spike', ${c.since}, now(), ${c.delta}, ${c.before}, o.level, o.component
    from platform.ops_events o
    where o.fingerprint = ${c.fingerprint} and not exists (select 1 from admin.ops_event_alerts a
      where a.fingerprint = o.fingerprint and a.reason = 'spike'
        and a.created_at > now() - make_interval(hours => ${SPIKE_QUIET_HOURS}))
    on conflict do nothing
    returning ${RETURNED(sql)}`;
  return row ?? null;
}

/** An alert with its kind's words, for the ticket and the pages. */
export interface AlertView {
  id: string;
  fingerprint: string;
  reason: "new" | "spike";
  windowFrom: string;
  windowTo: string;
  count: number;
  baseline: number | null;
  level: string;
  component: string;
  code: string | null;
  msg: string | null;
  ticketId: string | null;
  createdAt: string;
}

type AlertRow = Omit<AlertView, "windowFrom" | "windowTo" | "createdAt" | "count"> & {
  windowFrom: Date;
  windowTo: Date;
  createdAt: Date;
  count: string;
};
const viewOf = (r: AlertRow): AlertView => ({
  ...r,
  count: Number(r.count),
  windowFrom: r.windowFrom.toISOString(),
  windowTo: r.windowTo.toISOString(),
  createdAt: r.createdAt.toISOString(),
});

/** Alerts, newest first: of one kind, the ones no ticket heard of yet (of the last hour), or all of the last days. */
export async function alertsOf(
  sql: Sql,
  where: { fingerprint: string } | { untold: true } | { days: number },
  limit = 100,
): Promise<AlertView[]> {
  const cond =
    "fingerprint" in where
      ? sql`a.fingerprint = ${where.fingerprint}`
      : "untold" in where
        ? sql`a.ticket_id is null and a.created_at > now() - interval '1 hour'`
        : sql`a.created_at > now() - make_interval(days => ${where.days})`;
  const rows = await sql<AlertRow[]>`
    select a.id::text, a.fingerprint, a.reason, a.window_from, a.window_to, a.count::text, a.baseline, a.level,
      a.component, o.code, o.msg, a.ticket_id, a.created_at
    from admin.ops_event_alerts a join platform.ops_events o on o.fingerprint = a.fingerprint
    where ${cond} order by a.created_at desc, a.id desc limit ${limit}`;
  return rows.map(viewOf);
}

/** Alerts older than the events' retention go (their kinds keep their counts). How many went. */
export async function sweepAlerts(sql: Sql, days = 90): Promise<number> {
  const done = await sql`delete from admin.ops_event_alerts where created_at < now() - make_interval(days => ${days})`;
  return done.count;
}
