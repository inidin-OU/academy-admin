/**
 * The events store's queries (migration 0054, ADR 0049): reporting through `platform.ops_event_report`, the list of
 * kinds with its filters, a kind with its samples and organisations, every occurrence of one request, and a kind's
 * state. The tables are the console's own in `platform`, so its own role reads and writes them; the organisations'
 * names come from the portal's tables through the core role, where the portal is there.
 */
import type { Db, Sql } from "./db.js";
import type { ReportedEvent } from "./ops-events-ingest.js";
import { missingTableIgnored } from "./ignored.js";
import { alertsOf } from "./ops-event-alarm-store.js";
import { factoryTargets } from "./ops-event-links.js";

/** A kind's state: new until someone looks, known while it is worked on, resolved once fixed. */
export const STATES = ["new", "known", "resolved"] as const;
/** One of the states a kind can be in. */
export type EventState = (typeof STATES)[number];

/** Writes reports through the store's function; how many it kept (it drops what doesn't fit). */
export async function reportEvents(sql: Sql, events: readonly ReportedEvent[]): Promise<number> {
  if (!events.length) return 0;
  const [row] = await sql<{ kept: number | null }[]>`
    select platform.ops_event_report(${JSON.stringify(events)}::text::jsonb) as kept`;
  return row?.kept ?? 0;
}

/** The list's filters: all optional, the period in days. */
export interface EventFilter {
  days: number;
  component?: string | undefined;
  host?: string | undefined;
  level?: "warn" | "error" | "fatal" | undefined;
  state?: EventState | undefined;
  tenant?: string | undefined;
  job?: string | undefined;
  requestId?: string | undefined;
  /** The next page: kinds last seen before this time. */
  before?: string | undefined;
  limit: number;
}

/** A kind in the list. */
export interface EventKind {
  fingerprint: string;
  component: string;
  level: string;
  code: string | null;
  frame: string | null;
  msg: string | null;
  host: string | null;
  count: number;
  firstSeen: string;
  lastSeen: string;
  state: EventState;
  tenants: number;
}

/** The kinds seen in the period, newest first, filtered; with the components and servers to choose from. */
export async function listKinds(sql: Sql, f: EventFilter) {
  const since = sql`now() - make_interval(days => ${f.days})`;
  const sample = (cond: ReturnType<Sql>) =>
    sql`exists (select 1 from platform.ops_event_samples s where s.fingerprint = o.fingerprint and ${cond})`;
  const where = [
    sql`o.last_seen >= ${since}`,
    f.component ? sql`o.component = ${f.component}` : sql`true`,
    f.host ? sql`(o.host = ${f.host} or ${sample(sql`s.host = ${f.host}`)})` : sql`true`,
    f.level ? sql`o.level = ${f.level}` : sql`true`,
    f.state ? sql`o.state = ${f.state}` : sql`true`,
    f.tenant
      ? sql`exists (select 1 from platform.ops_event_tenants t where t.fingerprint = o.fingerprint and t.tenant_id = ${f.tenant})`
      : sql`true`,
    f.job ? sql`(o.job_id = ${f.job} or ${sample(sql`s.job_id = ${f.job}`)})` : sql`true`,
    f.requestId ? sql`(o.request_id = ${f.requestId} or ${sample(sql`s.request_id = ${f.requestId}`)})` : sql`true`,
    f.before ? sql`o.last_seen < ${f.before}` : sql`true`,
  ].reduce((a, b) => sql`${a} and ${b}`);
  const rows = await sql<
    (Omit<EventKind, "firstSeen" | "lastSeen" | "count"> & { firstSeen: Date; lastSeen: Date; count: string })[]
  >`
    select o.fingerprint, o.component, o.level, o.code, o.frame, o.msg, o.host, o.count::text, o.first_seen, o.last_seen,
      o.state, (select count(*) from platform.ops_event_tenants t where t.fingerprint = o.fingerprint)::int as tenants
    from platform.ops_events o where ${where}
    order by o.last_seen desc, o.fingerprint limit ${f.limit + 1}`;
  const [facets] = await sql<{ components: string[]; hosts: string[] }[]>`
    select coalesce((select array_agg(distinct component order by component) from platform.ops_events where last_seen >= ${since}), '{}') as components,
      coalesce((select array_agg(distinct host order by host) from platform.ops_event_samples where at >= ${since}), '{}') as hosts`;
  const kinds = rows.slice(0, f.limit).map((r): EventKind => ({
    ...r,
    count: Number(r.count),
    firstSeen: r.firstSeen.toISOString(),
    lastSeen: r.lastSeen.toISOString(),
  }));
  return {
    kinds,
    components: facets?.components ?? [],
    hosts: facets?.hosts ?? [],
    next: rows.length > f.limit ? (kinds.at(-1)?.lastSeen ?? null) : null,
  };
}

/** One occurrence of a kind, as a sample keeps it. */
export interface EventSample {
  at: string;
  level: string;
  count: number;
  msg: string | null;
  stack: string | null;
  host: string | null;
  requestId: string | null;
  job: { kind: string; id: string } | null;
  tenant: string | null;
}

type SampleRow = Omit<EventSample, "at" | "job"> & { at: Date; jobKind: string | null; jobId: string | null };
const sampleOf = (r: SampleRow): EventSample => ({
  at: r.at.toISOString(),
  level: r.level,
  count: r.count,
  msg: r.msg,
  stack: r.stack,
  host: r.host,
  requestId: r.requestId,
  job: r.jobKind && r.jobId ? { kind: r.jobKind, id: r.jobId } : null,
  tenant: r.tenant,
});

/**
 * A kind with its last occurrences, the organisations it touched (names only for `withNames`), its alerts (ADR 0053)
 * and where its samples' factory jobs are shown; null if unknown.
 */
export async function kindDetail(db: Db, fingerprint: string, withNames: boolean) {
  const [kind] = await db.admin<
    (Omit<EventKind, "firstSeen" | "lastSeen" | "count" | "tenants"> & {
      firstSeen: Date;
      lastSeen: Date;
      count: string;
      stack: string | null;
      stateAt: Date | null;
      reducedAt: Date | null;
    })[]
  >`
    select fingerprint, component, level, code, frame, msg, stack, host, count::text, first_seen, last_seen, state,
      state_at, reduced_at
    from platform.ops_events where fingerprint = ${fingerprint}`;
  if (!kind) return null;
  const samples = await db.admin<SampleRow[]>`
    select at, level, count, msg, stack, host, request_id, job_kind, job_id, tenant_id as tenant
    from platform.ops_event_samples where fingerprint = ${fingerprint} order by id desc limit 20`;
  const tenants = await db.admin<{ id: string; count: string; lastSeen: Date }[]>`
    select tenant_id as id, count::text, last_seen from platform.ops_event_tenants
    where fingerprint = ${fingerprint} order by last_seen desc limit 200`;
  const names = withNames
    ? await tenantNames(
        db.core,
        tenants.map((t) => t.id),
      )
    : new Map<string, string>();
  const views = samples.map(sampleOf);
  const jobs = await factoryTargets(
    db.core,
    views.flatMap((v) => (v.job ? [v.job] : [])),
  );
  return {
    ...kind,
    count: Number(kind.count),
    firstSeen: kind.firstSeen.toISOString(),
    lastSeen: kind.lastSeen.toISOString(),
    stateAt: kind.stateAt?.toISOString() ?? null,
    reducedAt: kind.reducedAt?.toISOString() ?? null,
    samples: views,
    jobs,
    alerts: await alertsOf(db.admin, { fingerprint }, 50),
    tenants: tenants.map((t) => ({
      id: t.id,
      count: Number(t.count),
      lastSeen: t.lastSeen.toISOString(),
      ...(withNames ? { name: names.get(t.id) ?? null } : {}),
    })),
  };
}

/** The organisations' names, from the portal's table; none where there is no portal yet. */
async function tenantNames(core: Sql, ids: readonly string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = await core<
    { id: string; name: string }[]
  >`select id, name from tenants where id = any(${ids}::uuid[])`.catch(
    missingTableIgnored("ops-events.tenant-names", "organisations whose names can't be read show without them", []),
  );
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** Every kept occurrence of one request, across components and servers, oldest first. */
export async function requestEvents(sql: Sql, requestId: string) {
  const rows = await sql<(SampleRow & { fingerprint: string; component: string; code: string | null })[]>`
    select s.fingerprint, o.component, o.code, s.at, s.level, s.count, s.msg, s.stack, s.host, s.request_id, s.job_kind,
      s.job_id, s.tenant_id as tenant
    from platform.ops_event_samples s join platform.ops_events o on o.fingerprint = s.fingerprint
    where s.request_id = ${requestId} order by s.at, s.id limit 200`;
  return rows.map((r) => ({ fingerprint: r.fingerprint, component: r.component, code: r.code, ...sampleOf(r) }));
}

/** Sets a kind's state; false when there is no such kind. */
export async function setState(sql: Sql, fingerprint: string, state: EventState, staffId: string): Promise<boolean> {
  const done = await sql`
    update platform.ops_events set state = ${state}, state_by = ${staffId}, state_at = now() where fingerprint = ${fingerprint}`;
  return done.count > 0;
}
