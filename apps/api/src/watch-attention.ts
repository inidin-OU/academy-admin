/**
 * What needs attention (/api/attention): one item per thing or per organisation, gathered step by step in a
 * fixed order. watchRoutes (watch.ts) registers the route with the others the whole team watches.
 */
import type { FastifyInstance } from "fastify";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { pqOverview } from "./pq-overview-store.js";
import { inOperationPeriod } from "./time/operation.js";
import { watch } from "./guard.js";
import { defaultAiDailyTokens } from "./operator-settings.js";
import { liveAttention } from "./live-watch.js";
import { tenantDayStartSql } from "./time/customer.js";

/** An organisation as the watched lists name it, or null for the platform or a pool without one. */
export type Org = { id: string; name: string } | null;
/** The organisation of an id and a name, or null when either is missing. */
export const org = (id: string | null, name: string | null): Org => (id && name ? { id, name } : null);
/** A moment as ISO text, or undefined without one. */
export const iso = (d: Date | null | undefined) => (d ? d.toISOString() : undefined);

/** One thing that needs attention, as /api/attention lists it. */
type Item = {
  kind: string;
  organisation: Org;
  count: number;
  title?: string;
  detail?: string;
  since?: string;
  videoAssetId?: string;
};
/** A count per organisation, which `groups` turns into one item each. */
type GroupRow = {
  tenantId: string | null;
  orgName: string | null;
  count: number;
  since: Date | null;
  detail?: string | null;
};
type Groups = (kind: string, rows: GroupRow[]) => void;

/** What needs attention, in this order: media, organisations, AI, the lab, the outbox, maintenance and post-quantum. */
export function registerAttention(app: FastifyInstance, ctx: { sql: Sql; db: Db; config: Config }) {
  const { sql } = ctx;
  app.get("/api/attention", { preHandler: watch }, async () => {
    const items: Item[] = [...(await liveAttention(sql))];
    const groups = (kind: string, rows: GroupRow[]) => {
      for (const r of rows)
        items.push({
          kind,
          organisation: org(r.tenantId, r.orgName),
          count: r.count,
          since: iso(r.since),
          ...(r.detail ? { detail: r.detail } : {}),
        });
    };
    await failedMedia(sql, items);
    await organisationGroups(sql, groups);
    await aiAndLabErrors(sql, items, groups);
    await labNodeAttention(sql, items, groups);
    await outboxAndMaintenance(sql, items);
    // Connections without the post-quantum key exchange (ADR 0035): a notice to catch up, never an alarm.
    const { warning } = (await pqOverview(ctx.db, ctx.config)).summary;
    if (warning > 0) items.push({ kind: "tls_classic", organisation: null, count: warning });
    return { items };
  });
}

/** Media whose processing failed, the newest 50. */
async function failedMedia(sql: Sql, items: Item[]) {
  for (const v of await sql<
    {
      id: string;
      tenantId: string;
      orgName: string;
      title: string | null;
      filename: string | null;
      error: string | null;
      updatedAt: Date;
    }[]
  >`
      select v.id, v.tenant_id, t.name as org_name, lo.title, v.original_filename as filename, v.error, v.updated_at
      from video_assets v join tenants t on t.id = v.tenant_id left join learning_objects lo on lo.id = v.learning_object_id
      where v.status = 'failed' order by v.updated_at desc limit 50`) {
    items.push({
      kind: "media_failed",
      organisation: org(v.tenantId, v.orgName),
      count: 1,
      videoAssetId: v.id,
      title: v.title ?? v.filename ?? undefined,
      detail: v.error ?? undefined,
      since: iso(v.updatedAt),
    });
  }
}

/** Organisations with orders pending, stale invitations, no owner or most of their AI budget used today. */
async function organisationGroups(sql: Sql, groups: Groups) {
  groups(
    "orders_pending",
    await sql`
      select o.tenant_id, t.name as org_name, count(*)::int as count, min(o.created_at) as since
      from orders o join tenants t on t.id = o.tenant_id
      where o.status = 'pending' and o.created_at < now() - interval '1 day' group by o.tenant_id, t.name`,
  );
  groups(
    "invites_stale",
    await sql`
      select u.tenant_id, t.name as org_name, count(*)::int as count, min(u.created_at) as since
      from users u join tenants t on t.id = u.tenant_id
      where u.erased_at is null and u.last_sign_in_at is null and u.created_at < now() - interval '7 days'
        and not coalesce(console_account_has_password(u.account_id), false)
      group by u.tenant_id, t.name`,
  );
  groups(
    "no_owner",
    await sql`
      select t.id as tenant_id, t.name as org_name, 1 as count, t.created_at as since from tenants t
      where not exists (select 1 from users u where u.tenant_id = t.id and 'global_admin' = any(u.roles) and u.erased_at is null)`,
  );
  // An organisation without its own budget has the platform's default (Settings → Defaults). Today is the
  // organisation's own day, as the portal's budget counts it (the portal's ADR 0535, stage 2).
  groups(
    "ai_budget",
    await sql`
      select t.id as tenant_id, t.name as org_name,
        round(100 * sum(a.input_tokens + a.output_tokens + a.cache_read_tokens + a.cache_write_tokens) / coalesce(t.ai_daily_token_budget, ${await defaultAiDailyTokens(sql)}))::int as count, null::timestamptz as since
      from ai_usage a join tenants t on t.id = a.tenant_id
      where a.created_at >= ${tenantDayStartSql(sql, sql`t.id`)}
      group by t.id, t.name, t.ai_daily_token_budget
      having sum(a.input_tokens + a.output_tokens + a.cache_read_tokens + a.cache_write_tokens) >= 0.8 * coalesce(t.ai_daily_token_budget, ${await defaultAiDailyTokens(sql)})`,
  );
}

/** The platform's own AI budget, the lab runs that failed today and course work waiting for AI credit. */
async function aiAndLabErrors(sql: Sql, items: Item[], groups: Groups) {
  // The platform's own AI for the companion, against its daily budget in euros: the platform's day (the portal's
  // ADR 0535, stage 1), as the portal's cap counts it.
  const [budget] = await sql<
    { eur: number }[]
  >`select coalesce((select ai_daily_budget_eur::float8 from premium_settings limit 1), 50) as eur`;
  const [spent] = await sql<{ eur: number }[]>`
      select coalesce(sum(coalesce(u.cost_eur,
        ((u.input_tokens + u.cache_read_tokens + u.cache_write_tokens) * coalesce((c.costs ->> 'aiInputPerMillion')::float8, 0)
          + u.output_tokens * coalesce((c.costs ->> 'aiOutputPerMillion')::float8, 0)) / 1000000)), 0)::float8 as eur
      from ai_usage u cross join (select costs from pricing_costs limit 1) c
      where u.provider like 'platform:%' and ${inOperationPeriod(sql, "u.created_at", "day")}`;
  if (budget!.eur > 0 && spent!.eur >= 0.8 * budget!.eur)
    items.push({
      kind: "platform_ai_budget",
      organisation: null,
      count: Math.round((100 * spent!.eur) / budget!.eur),
    });

  groups(
    "lab_errors",
    await sql`
      select r.tenant_id, t.name as org_name, count(*)::int as count, min(r.created_at) as since
      from lab_runs r join tenants t on t.id = r.tenant_id
      where r.status = 'error' and r.created_at > now() - interval '1 day' group by r.tenant_id, t.name`,
  );
  const credit = await sql<
    { tenantId: string | null; orgName: string | null; count: number; since: Date | null; detail: string | null }[]
  >`
      with waiting as (
        select k.tenant_id, j.updated_at, j.error from kit_jobs j left join kit_topics k on k.id = j.topic_id
        where j.status in ('queued', 'running') and j.error like 'ai_resources:%')
      select w.tenant_id, t.name as org_name, count(*)::int as count, min(w.updated_at) as since,
        (array_agg(w.error order by w.updated_at desc))[1] as detail
      from waiting w left join tenants t on t.id = w.tenant_id group by w.tenant_id, t.name`;
  groups(
    "ai_credit",
    credit.map((c) => ({ ...c, detail: c.detail?.replace(/^ai_resources:\s*/, "") ?? null })),
  );
}

/** Silent lab nodes, nearly full disks, pools short of memory and slow session starts. */
async function labNodeAttention(sql: Sql, items: Item[], groups: Groups) {
  // The lab's nodes and pools.
  for (const n of await sql<
    { id: string; name: string; tenantId: string | null; poolName: string | null; lastSeenAt: Date | null }[]
  >`
      select n.id, n.name, n.tenant_id, t.name as pool_name, n.last_seen_at from lab_nodes n left join tenants t on t.id = n.tenant_id
      where n.status = 'active' and (n.last_seen_at is null or n.last_seen_at < now() - make_interval(secs => 120))`) {
    items.push({
      kind: "lab_node_silent",
      organisation: org(n.tenantId, n.poolName),
      count: 1,
      title: n.name,
      since: iso(n.lastSeenAt),
    });
  }
  const nodes = await sql<
    { name: string; tenantId: string | null; poolName: string | null; capacity: Record<string, number> | null }[]
  >`
      select n.name, n.tenant_id, t.name as pool_name, n.capacity from lab_nodes n left join tenants t on t.id = n.tenant_id
      where n.status = 'active' and n.last_seen_at > now() - make_interval(secs => 30)`;
  const pools = new Map<string, { org: Org; used: number; total: number }>();
  for (const n of nodes) {
    const total = Number(n.capacity?.memTotalMb ?? 0),
      free = Number(n.capacity?.memFreeMb ?? 0);
    const p = pools.get(n.tenantId ?? "") ?? { org: org(n.tenantId, n.poolName), used: 0, total: 0 };
    p.used += total - free;
    p.total += total;
    pools.set(n.tenantId ?? "", p);
    const diskTotal = Number(n.capacity?.diskTotalMb ?? 0),
      diskFree = Number(n.capacity?.diskFreeMb ?? 0);
    const disk = diskTotal ? Math.round((1000 * (diskTotal - diskFree)) / diskTotal) / 10 : 0;
    if (disk > 80)
      items.push({
        kind: "lab_node_disk",
        organisation: org(n.tenantId, n.poolName),
        count: Math.round(disk),
        title: n.name,
      });
  }
  for (const p of pools.values()) {
    const pct = p.total ? Math.round((1000 * p.used) / p.total) / 10 : 0;
    if (pct > 70) items.push({ kind: "lab_pool_memory", organisation: p.org, count: Math.round(pct) });
  }
  groups(
    "lab_start_wait",
    await sql`
      select n.tenant_id, t.name as org_name, count(*)::int as count, min(s.started_at) as since
      from lab_sessions s join lab_nodes n on n.id = s.node_id left join tenants t on t.id = n.tenant_id
      where s.started_at > now() - interval '1 hour' and (s.ready_at - s.started_at) > make_interval(secs => 60)
      group by n.tenant_id, t.name`,
  );
}

/** An outbox that is not being published, and maintenance locks or windows announced for the coming week. */
async function outboxAndMaintenance(sql: Sql, items: Item[]) {
  const [outbox] = await sql<{ count: number; since: Date | null }[]>`
      select count(*)::int as count, min(created_at) as since from outbox where published_at is null and created_at < now() - interval '5 minutes'`;
  if (outbox!.count > 0)
    items.push({ kind: "outbox_backlog", organisation: null, count: outbox!.count, since: iso(outbox!.since) });
  // Maintenance (the portal's ADR 0284): a lock under way, and windows announced for the coming week.
  for (const m of await sql<{ id: string; at: Date; locked: boolean; testing: boolean }[]>`
      select id, least(locked_at, case when announced_at is not null then starts_at end) as at,
        least(locked_at, case when announced_at is not null then starts_at end) <= now() as locked, testing_since is not null as testing
      from maintenance_windows
      where ended_at is null and cancelled_at is null and (locked_at is not null or announced_at is not null)
        and least(locked_at, case when announced_at is not null then starts_at end) < now() + interval '7 days'
      order by 2`) {
    items.push({
      kind: m.locked ? (m.testing ? "maintenance_testing" : "maintenance_locked") : "maintenance_announced",
      organisation: null,
      count: 1,
      since: iso(m.at),
    });
  }
}
