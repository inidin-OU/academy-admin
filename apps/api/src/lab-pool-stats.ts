import type { Sql } from "./db.js";
import { NODE_FRESH_SECONDS } from "./lab-nodes.js";
import { operationPeriod } from "./time/operation.js";

/** A share in per cent with one decimal; null without a total. */
export const pct = (used: number, total: number) => (total > 0 ? Math.round((1000 * used) / total) / 10 : null);

/** This month in a pool (null: the shared one): learning hours, peak sessions, refused starts, the median wait. */
export async function poolStats(sql: Sql, pool: string | null) {
  // The platform's month (the portal's ADR 0535, stage 1), for every pool: the console's operating figures.
  const month = operationPeriod("month");
  const fresh = sql`last_seen_at > now() - make_interval(secs => ${NODE_FRESH_SECONDS})`;
  const [n] = await sql<
    { nodes: number; up: number; sessions: number; memUsed: number | null; memTotal: number | null }[]
  >`
    select count(*)::int as nodes, count(*) filter (where ${fresh})::int as up,
      coalesce(sum((capacity->>'sessions')::int) filter (where ${fresh}), 0)::int as sessions,
      sum((capacity->>'memTotalMb')::numeric - (capacity->>'memFreeMb')::numeric) filter (where ${fresh})::float8 as mem_used,
      sum((capacity->>'memTotalMb')::numeric) filter (where ${fresh})::float8 as mem_total
    from lab_nodes where status = 'active' and tenant_id is not distinct from ${pool}`;
  const [use] = await sql<{ hours: number; wait: number | null }[]>`
    select coalesce(sum(extract(epoch from (least(coalesce(s.stopped_at, now()), now()) - greatest(s.ready_at, ${month.start}::timestamptz)))) / 3600, 0)::float8 as hours,
      percentile_cont(0.5) within group (order by extract(epoch from (s.ready_at - s.started_at))) as wait
    from lab_sessions s join lab_nodes n on n.id = s.node_id
    where n.tenant_id is not distinct from ${pool} and s.ready_at is not null and coalesce(s.stopped_at, now()) >= ${month.start}`;
  const [peak] = await sql<{ peak: number }[]>`
    select greatest(
      coalesce((select max(x) from (select sum(m.sessions) as x from lab_node_minutes m join lab_nodes nd on nd.id = m.node_id
        where nd.tenant_id is not distinct from ${pool} and m.minute >= ${month.start} group by m.minute) a), 0),
      coalesce((select max(x) from (select sum(h.sessions_max) as x from lab_node_hours h join lab_nodes nd on nd.id = h.node_id
        where nd.tenant_id is not distinct from ${pool} and h.hour >= ${month.start} group by h.hour) b), 0)
    )::int as peak`;
  const [refused] = await sql<
    { n: number }[]
  >`select count(*)::int as n from lab_start_refusals where pool is not distinct from ${pool} and at >= ${month.start}`;
  return {
    month: month.key.slice(0, 7),
    nodes: n!.nodes,
    nodesUp: n!.up,
    sessionsNow: n!.sessions,
    learningHours: Math.round(Number(use!.hours) * 10) / 10,
    peakSessions: peak!.peak,
    refusedStarts: refused!.n,
    startWaitSeconds: use!.wait === null ? null : Math.round(Number(use!.wait)),
    memUsedPct: n!.memTotal ? pct(Number(n!.memUsed), Number(n!.memTotal)) : null,
  };
}
