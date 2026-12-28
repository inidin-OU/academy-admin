/*
 * The lab as the platform team runs it, from the portal's modules/labs: the environments the course
 * team builds (ADR 0183), its play-through runs (ADR 0192), the old own projects of organisations
 * (ADR 0201) and the nodes, pools and joins operations watches (ADR 0189, 0213). Only database work:
 * an image to build, a run to go on or a join waits in its table for the portal's nodes and workers.
 * Starting a play-through and deleting the old own projects are platform jobs (platform-jobs.ts): a
 * run needs a portal account (it runs as the project's owner), the saved states lie in the portal's
 * object store. The environments' routes are in lab-environment-routes.ts.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { pct, poolStats } from "./lab-pool-stats.js";
import { operationPeriod } from "./time/operation.js";
import { addonSchema } from "./billing.js";
import { guards } from "./guard.js";
import { answer, ask, wait, WAIT_MS } from "./platform-jobs.js";
import { Id, registerEnvironments, registerEnvironmentVersions, type LabContext } from "./lab-environment-routes.js";
import { labNodeRoutes, NODE_FRESH_SECONDS, sandboxView, type NodeSandbox } from "./lab-nodes.js";
import { labCatalogRoutes } from "./lab-catalog-routes.js";
import { labImageRoutes } from "./lab-images.js";
import { baseOfferRoutes } from "./lab-base-offers.js";
import { securityBuildRoutes } from "./lab-security-builds.js";
import { labNodeLiveRoutes, withImages, withPoolImages } from "./lab-node-live.js";
import { organisationLabImageRoutes } from "./organisation-lab-images.js";
import { planInForceSql } from "./time/customer.js";
import { warnIgnored } from "./ignored.js";

export { ChangeEnvironment, CreateEnvironment } from "./lab-environment-routes.js";

/** The periods a node's history covers: minutes for a day or a week, hours for a month or 13 months. */
export const HISTORY_RANGES = ["24h", "7d", "30d", "13m"] as const;
/** The states the operations team sets a node to: active, draining (no new work) or removed. */
export const NODE_STATUSES = ["active", "draining", "removed"] as const;

/** As the portal's StartLabPlaythroughRequest (ADR 0192). */
export const PLAYTHROUGH_KINDS = ["control", "agent"] as const;
/** The body that starts a play-through: the project, its kind and, for an agent, its tries and cost cap. */
export const StartPlaythrough = z.object({
  projectId: z.uuid().describe("Lab project id"),
  kind: z
    .enum(PLAYTHROUGH_KINDS)
    .describe(
      "control: each milestone's reference solution must fail before and pass after; agent: a language model works through the milestones",
    ),
  attempts: z.number().int().min(1).max(5).optional().describe("agent: tries per milestone (default 3)"),
  costCap: z
    .number()
    .min(0.1)
    .max(20)
    .optional()
    .describe("agent: euros of the platform's AI the run may spend (default 2); it waits there"),
});
/** The body that confirms deleting the old own projects: `confirm` must be true. */
export const ConfirmDelete = z.object({ confirm: z.literal(true) });

/**
 * The lab routes of the platform team: the environments, the play-throughs, the old own projects, the nodes,
 * pools and ordered nodes, then the nodes' setup, live state, images and catalog from their own modules.
 */
export function labRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const ctx: LabContext = {
    sql,
    auth,
    courses: guards("labEnvironments"),
    plays: guards("labPlaythroughs"),
    ownProjects: guards("labOwnProjects"),
    operations: guards("labNodes"),
  };
  registerEnvironments(app, ctx);
  registerEnvironmentVersions(app, ctx);
  registerPlaythroughs(app, ctx);
  registerOwnProjects(app, ctx);
  registerNodes(app, ctx);
  registerPoolsAndOrders(app, ctx);
  labNodeRoutes(app, db, config);
  labNodeLiveRoutes(app, db, config);
  // The image builder (the portal's ADR 0493): the only way images reach the nodes.
  labImageRoutes(app, db, config);
  baseOfferRoutes(app, db, config);
  securityBuildRoutes(app, db, config);
  labCatalogRoutes(app, db, config);
  organisationLabImageRoutes(app, db, config);
}

/** The play-throughs (courses): one project's runs or the newest, starting one in the portal, cancelling, resuming. */
function registerPlaythroughs(app: FastifyInstance, ctx: LabContext) {
  const { sql, auth, plays } = ctx;
  const playthroughs = sql`
    select r.id, r.project_id, p.title as project, r.run_project_id, r.kind, r.status, r.wait_reason, r.attempts, r.cost_eur::float8 as cost_eur,
      r.cost_cap_eur::float8 as cost_cap_eur, r.milestones, r.log, r.error, r.created_at, r.finished_at
    from lab_playthroughs r left join lab_projects p on p.id = r.project_id`;
  type RunRow = { id: string; createdAt: Date; finishedAt: Date | null } & Record<string, unknown>;
  const runView = ({ createdAt, finishedAt, ...r }: RunRow) => ({
    ...r,
    createdAt: createdAt.toISOString(),
    finishedAt: finishedAt?.toISOString() ?? null,
  });
  const run = async (id: string) => {
    const [row] = await sql<RunRow[]>`${playthroughs} where r.id = ${id}`;
    if (!row) throw new AuthError(404, "not_found", "no such play-through");
    return runView(row);
  };

  // One project's runs, as in the portal, or the newest of all (the console has no project page).
  app.get("/api/lab/playthroughs", plays.read, async (req) => {
    const { projectId } = z.object({ projectId: z.uuid().optional() }).parse(req.query);
    const rows = await sql<
      RunRow[]
    >`${playthroughs} ${projectId ? sql`where r.project_id = ${projectId}` : sql``} order by r.created_at desc limit ${projectId ? 20 : 50}`;
    return { playthroughs: rows.map(runView) };
  });

  /** Queues a run in the portal; it runs as the project's owner account, since the console's people have none. */
  app.post("/api/lab/playthroughs", plays.write, async (req, reply) => {
    const body = StartPlaythrough.parse(req.body);
    const [project] = await sql`select 1 from lab_projects where id = ${body.projectId}`;
    if (!project) throw new AuthError(404, "not_found", "no such lab project");
    const payload = {
      projectId: body.projectId,
      kind: body.kind,
      ...(body.attempts !== undefined ? { attempts: body.attempts } : {}),
      ...(body.costCap !== undefined ? { costCap: body.costCap } : {}),
    };
    const id = await ask(sql, "playthrough_start", payload, req.staff!);
    await auth.audit(
      req.staff!.id,
      "lab_playthrough_started",
      { id: body.projectId, kind: body.kind, job: id },
      req.ip,
    );
    const out = answer(await wait(sql, id, WAIT_MS));
    if (out.status === 202) return reply.code(202).send(out.body);
    const runId = String((out.body.job as { result: { playthroughId?: string } | null }).result?.playthroughId ?? "");
    return reply.code(201).send({
      ...out.body,
      playthrough: runId
        ? await run(runId).catch(
            warnIgnored("lab.playthrough", "a playthrough that can't be read is answered without it", null),
          )
        : null,
    });
  });

  app.get<{ Params: { id: string } }>("/api/lab/playthroughs/:id", plays.read, async (req) => ({
    playthrough: await run(Id.parse(req.params).id),
  }));

  app.post<{ Params: { id: string } }>("/api/lab/playthroughs/:id/cancel", plays.write, async (req) => {
    const { id } = Id.parse(req.params);
    const rows =
      await sql`update lab_playthroughs set status = 'cancelled', finished_at = now(), locked_until = null where id = ${id} and status in ('queued', 'running', 'waiting')`;
    if (!rows.count) throw new AuthError(409, "lab_playthrough_finished", "the play-through is finished already");
    await auth.audit(req.staff!.id, "lab_playthrough_cancelled", { id }, req.ip);
    return { playthrough: await run(id) };
  });

  /** A run waiting at its cost cap goes on with a higher one; the portal's runner takes it from the queue. */
  app.post<{ Params: { id: string } }>("/api/lab/playthroughs/:id/resume", plays.write, async (req) => {
    const { id } = Id.parse(req.params);
    const { costCap } = z.object({ costCap: z.number().min(0.1).max(20) }).parse(req.body);
    const [row] = await sql<
      { costEur: number }[]
    >`select cost_eur::float8 as cost_eur from lab_playthroughs where id = ${id} and status = 'waiting'`;
    if (!row) throw new AuthError(409, "lab_playthrough_not_waiting", "the play-through is not waiting");
    if (costCap <= row.costEur)
      throw new AuthError(400, "cost_cap_too_low", `costCap: above what it spent (${row.costEur.toFixed(2)} €)`);
    await sql`update lab_playthroughs set status = 'queued', wait_reason = null, cost_cap_eur = ${costCap} where id = ${id} and status = 'waiting'`;
    await auth.audit(req.staff!.id, "lab_playthrough_resumed", { id, costCap }, req.ip);
    return { playthrough: await run(id) };
  });
}

/** The old own projects of organisations (operations): the report, and deleting those no session uses. */
function registerOwnProjects(app: FastifyInstance, ctx: LabContext) {
  const { sql, auth, ownProjects } = ctx;
  // Sizes and counts from the portal's function (portal ADR 0442): the projects' files stay unread.
  app.get("/api/lab/own-projects", ownProjects.read, async () => {
    const rows = await sql<{ tenantId: string; name: string; projects: number; bytes: string; inSession: number }[]>`
      select o.tenant_id, t.name, o.projects, o.bytes::text as bytes, o.in_session
      from console_lab_old_own_projects() o join tenants t on t.id = o.tenant_id
      order by o.projects desc, t.name`;
    return {
      report: {
        projects: rows.reduce((n, r) => n + r.projects, 0),
        organisations: rows.length,
        bytes: rows.reduce((n, r) => n + Number(r.bytes), 0),
        inSession: rows.reduce((n, r) => n + r.inSession, 0),
        byOrganisation: rows.slice(0, 50).map(({ tenantId, name, projects }) => ({ tenantId, name, projects })),
      },
    };
  });

  /** Deletes the old own projects no session uses, with their saved states, after the report above was read. */
  app.post("/api/lab/own-projects/delete", ownProjects.write, async (req, reply) => {
    ConfirmDelete.parse(req.body);
    const id = await ask(sql, "lab_own_projects_delete", { confirm: true }, req.staff!);
    await auth.audit(req.staff!.id, "lab_own_projects_deleted", { job: id }, req.ip);
    const out = answer(await wait(sql, id, WAIT_MS));
    return reply.code(out.status).send(out.body);
  });
}

/** The nodes with their capacity and this month's availability; `only` narrows them to one pool. */
async function nodes(sql: Sql, only?: { pool: string | null }) {
  // The lab's figures are the platform's operating figures: its month (the portal's ADR 0535, stage 1).
  const month = operationPeriod("month");
  const rows = await sql<
    {
      id: string;
      name: string;
      tenantId: string | null;
      poolName: string | null;
      status: string;
      lastSeenAt: Date | null;
      version: string | null;
      languages: string[];
      createdAt: Date;
      minutesThisMonth: number;
      tunnelIp: string | null;
      tunnelRejoin: boolean;
      capacity: {
        cpus?: number;
        load1?: number;
        memTotalMb?: number;
        memFreeMb?: number;
        diskTotalMb?: number;
        diskFreeMb?: number;
        sessions?: number;
        running?: number;
        slots?: number;
        uptimeSeconds?: number;
      } | null;
      sandbox: NodeSandbox | null;
      monthStart: Date;
    }[]
  >`
      select n.id, n.name, n.tenant_id, t.name as pool_name, n.status, n.last_seen_at, n.version, n.languages, n.capacity, n.created_at, host(n.tunnel_ip) as tunnel_ip,
        -- A tunnel node without its preshared key (the portal's ADR 0617): left out of the tunnel until it joins again.
        (n.wg_public_key is not null and to_jsonb(n)->>'wg_psk_sealed' is null) as tunnel_rejoin,
        -- Through to_jsonb: before the move (ADR 0449) lab_nodes is still the portal's and has no sandbox yet.
        to_jsonb(n)->'sandbox' as sandbox, ${month.start}::timestamptz as month_start, -- zone: operation – whole hours
        coalesce((select sum(h.minutes) from lab_node_hours h where h.node_id = n.id and h.hour >= ${month.start} and h.hour < date_trunc('hour', now())), 0)::int
          + (select count(*) from lab_node_minutes m where m.node_id = n.id and m.minute >= greatest(date_trunc('hour', now()), ${month.start}::timestamptz))::int as minutes_this_month
      from lab_nodes n left join tenants t on t.id = n.tenant_id
      where n.status <> 'removed' ${only ? sql`and n.tenant_id is not distinct from ${only.pool}` : sql``}
      order by t.name nulls first, n.name`;
  const now = Date.now();
  return rows.map((r) => {
    const c = r.capacity ?? {};
    // The month as the query above counts the minutes, not Node's local time (ADR 0018, portal ADR 0518).
    const possible = Math.max(1, Math.floor((now - Math.max(+r.monthStart, +r.createdAt)) / 60_000));
    return {
      id: r.id,
      name: r.name,
      pool: r.tenantId && r.poolName ? { id: r.tenantId, name: r.poolName } : null,
      status: r.status,
      up: !!r.lastSeenAt && now - r.lastSeenAt.getTime() < NODE_FRESH_SECONDS * 1000,
      lastSeenAt: r.lastSeenAt?.toISOString() ?? null,
      version: r.version,
      languages: r.languages,
      cpus: c.cpus ?? null,
      load1: c.load1 ?? null,
      memUsedPct: c.memTotalMb ? pct(c.memTotalMb - (c.memFreeMb ?? 0), c.memTotalMb) : null,
      diskUsedPct: c.diskTotalMb ? pct(c.diskTotalMb - (c.diskFreeMb ?? 0), c.diskTotalMb) : null,
      sessions: c.sessions ?? 0,
      running: c.running ?? 0,
      slots: c.slots ?? null,
      uptimeSeconds: c.uptimeSeconds ?? null,
      availabilityPct: r.lastSeenAt ? Math.min(100, Math.round((1000 * r.minutesThisMonth) / possible) / 10) : null,
      tunnelIp: r.tunnelIp,
      tunnelRejoin: r.tunnelRejoin,
      ...sandboxView(r),
    };
  });
}

/** The nodes (operations): the list, one node's history and setting its status. */
function registerNodes(app: FastifyInstance, ctx: LabContext) {
  const { sql, auth, operations } = ctx;
  // No nodes before the portal (they join through its door, ADR 0449): an empty list, not the portal's tables.
  app.get("/api/lab/nodes", operations.read, async () => {
    const [p] = await sql<
      { there: boolean }[]
    >`select to_regclass('public.tenants') is not null and to_regclass('public.lab_node_hours') is not null as there`;
    return { nodes: p?.there ? await withImages(sql, await nodes(sql)) : [] };
  });

  app.get<{ Params: { id: string } }>("/api/lab/nodes/:id/history", operations.read, async (req) => {
    const { id } = Id.parse(req.params);
    const { range } = z.object({ range: z.enum(HISTORY_RANGES).default("24h") }).parse(req.query);
    const [node] = await sql<{ name: string }[]>`select name from lab_nodes where id = ${id}`;
    if (!node) throw new AuthError(404, "not_found", "no such lab node");
    const minutes = range === "24h" || range === "7d";
    const span = { "24h": "24 hours", "7d": "7 days", "30d": "30 days", "13m": "13 months" }[range];
    type Point = {
      at: Date;
      load1: number | null;
      memUsedPct: number | null;
      diskUsedPct: number | null;
      sessions: number;
    };
    const rows = minutes
      ? await sql<Point[]>`
          select minute as at, load1::float8 as load1, (100.0 * (mem_total_mb - mem_free_mb) / nullif(mem_total_mb, 0))::float8 as mem_used_pct,
            (100.0 * (disk_total_mb - disk_free_mb) / nullif(disk_total_mb, 0))::float8 as disk_used_pct, sessions
          from lab_node_minutes where node_id = ${id} and minute > now() - ${span}::interval order by minute`
      : await sql<Point[]>`
          select hour as at, load1_avg::float8 as load1, mem_used_pct_avg::float8 as mem_used_pct, disk_used_pct_max::float8 as disk_used_pct, sessions_max as sessions
          from lab_node_hours where node_id = ${id} and hour > now() - ${span}::interval order by hour`;
    const round = (v: number | null) => (v === null ? null : Math.round(Number(v) * 10) / 10);
    return {
      node: node.name,
      range,
      step: minutes ? "minute" : "hour",
      points: rows.map((r) => ({
        at: r.at.toISOString(),
        load1: round(r.load1) ?? 0,
        memUsedPct: round(r.memUsedPct) ?? 0,
        diskUsedPct: round(r.diskUsedPct),
        sessions: Number(r.sessions),
      })),
    };
  });

  // Draining: what runs finishes, nothing new comes; removed: it gets no work, its token stops and it leaves the tunnel.
  app.put<{ Params: { id: string } }>("/api/lab/nodes/:id/status", operations.write, async (req) => {
    const { id } = Id.parse(req.params);
    const { status } = z.object({ status: z.enum(NODE_STATUSES) }).parse(req.body);
    const rows = await sql`
      update lab_nodes set status = ${status},
        tunnel_ip = case when ${status} = 'removed' then null else tunnel_ip end,
        wg_public_key = case when ${status} = 'removed' then null else wg_public_key end
      where id = ${id} returning id`;
    if (!rows.length) throw new AuthError(404, "not_found", "no such lab node");
    await auth.audit(req.staff!.id, "lab_node_status", { id, status }, req.ip);
    return { node: (await nodes(sql)).find((n) => n.id === id) ?? null };
  });
}

/** The pools with their figures, and the nodes organisations ordered or were given (operations). */
function registerPoolsAndOrders(app: FastifyInstance, ctx: LabContext) {
  const { sql, operations } = ctx;
  app.get("/api/lab/pools", operations.read, async () => {
    const pools = await sql<{ id: string | null; name: string | null }[]>`
      select distinct n.tenant_id as id, t.name from lab_nodes n left join tenants t on t.id = n.tenant_id where n.status <> 'removed' order by t.name nulls first`;
    const out = [];
    for (const p of pools)
      out.push({ pool: p.id && p.name ? { id: p.id, name: p.name } : null, ...(await poolStats(sql, p.id)) });
    return { pools: await withPoolImages(sql, out) };
  });

  /**
   * Lab nodes organisations ordered as an add-on (the portal's ADR 0415, organisation_subscription_addons
   * since its migration 0444): those waiting for their server (the portal bills each once a node of
   * the organisation's pool is active), and those ended in the last 60 days whose node still runs and
   * should be drained and given back. Read only; an older portal has none.
   */
  app.get("/api/lab/ordered-nodes", operations.read, async () => {
    const [k] = await sql<
      { ok: boolean }[]
    >`select to_regclass('public.organisation_subscription_addons') is not null as ok`;
    if (!k?.ok) return { available: false, requested: [], ended: [] };
    type Row = {
      id: string;
      status: string;
      tenantId: string | null;
      tenantName: string | null;
      unitCents: number;
      interval: "month" | "year";
      currency: string | null;
      ticketId: string | null;
      ticketNumber: string | null;
      requestedAt: Date;
      endedAt: Date | null;
      nodeId: string | null;
      nodeName: string | null;
      nodeStatus: string | null;
    };
    const rows = await sql<Row[]>`
      select a.id, a.status, a.tenant_id, t.name as tenant_name, a.unit_cents, a.interval, s.currency, a.ticket_id, st.number::text as ticket_number, a.requested_at, a.ended_at,
        n.id as node_id, n.name as node_name, n.status as node_status
      from organisation_subscription_addons a left join tenants t on t.id = a.tenant_id left join organisation_subscriptions s on s.id = a.subscription_id
        left join support_tickets st on st.id = a.ticket_id left join lab_nodes n on n.id = a.lab_node_id
      where a.addon = 'lab_node' and (a.status = 'requested'
        or (a.status = 'ended' and a.ended_at > now() - interval '60 days' and n.id is not null and n.status <> 'removed'))
      order by a.requested_at`;
    const view = (r: Row) => ({
      id: r.id,
      organisation: r.tenantId ? { id: r.tenantId, name: r.tenantName ?? "" } : null,
      unitCents: r.unitCents,
      interval: r.interval,
      currency: r.currency ?? "eur",
      ticket: r.ticketId ? { id: r.ticketId, number: r.ticketNumber } : null,
      requestedAt: r.requestedAt.toISOString(),
      endedAt: r.endedAt?.toISOString() ?? null,
      node: r.nodeId ? { id: r.nodeId, name: r.nodeName ?? "", status: r.nodeStatus ?? "" } : null,
    });
    return {
      available: true,
      requested: rows.filter((r) => r.status === "requested").map(view),
      ended: rows.filter((r) => r.status === "ended").map(view),
      given: await givenNodes(sql),
    };
  });
}

/**
 * Lab nodes the platform's team gave with a plan set by hand (organisation_plans.addons, the
 * portal's ADR 0412): they need servers in the organisation's pool too,
 * but no order says so (the route above has checked for the portal's 0444). Each organisation with its given
 * number, those it bought and has running, and the nodes in its pool; missing is what still needs a server.
 * A portal before 0441 has none.
 */
async function givenNodes(sql: Sql) {
  if (!(await addonSchema(sql)).catalogue) return [];
  type GivenRow = {
    tenantId: string;
    tenantName: string | null;
    plan: string;
    until: string | null;
    quantity: number;
    bought: number;
    poolNodes: number;
  };
  const rows = await sql<GivenRow[]>`
      select p.tenant_id, t.name as tenant_name, p.plan, p.until::text as until, (p.addons->>'lab_node')::int as quantity,
        (select count(*) from organisation_subscription_addons a where a.tenant_id = p.tenant_id and a.addon = 'lab_node' and a.status in ('active', 'ending'))::int as bought,
        (select count(*) from lab_nodes n where n.tenant_id = p.tenant_id and n.status <> 'removed')::int as pool_nodes
      from organisation_plans p left join tenants t on t.id = p.tenant_id
      where jsonb_typeof(p.addons->'lab_node') = 'number' and (p.addons->>'lab_node')::numeric >= 1
        and ${planInForceSql(sql, "p")}
      order by t.name`;
  return rows.map((r) => ({
    organisation: { id: r.tenantId, name: r.tenantName ?? "" },
    plan: r.plan,
    until: r.until,
    quantity: r.quantity,
    bought: r.bought,
    poolNodes: r.poolNodes,
    missing: Math.max(0, r.quantity + r.bought - r.poolNodes),
  }));
}
