/**
 * What the whole team watches: things that need attention, the server's state as the portal's
 * processes sample it, and the log of what the platform team did. All read from the database. What
 * needs attention is gathered in watch-attention.ts.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { can } from "./access.js";
import { guard, watch } from "./guard.js";
import { kindOf } from "./logs.js";
import { portalWarnings } from "./portal-readiness.js";
import { shipperHealth } from "./ops-events-shipped.js";
import { SHIPPER_SILENT_MS } from "./server-probes/shipper-alert.js";
import { iso, org, registerAttention } from "./watch-attention.js";
import {
  bucketFor,
  hostsOf,
  levelOf,
  LIMITS,
  PERIODS,
  STALE_MINUTES,
  summaryOf,
  unwatchedDatabase,
  WARN_SHARE,
  worst,
  type Period,
  type Sample,
} from "./server-status.js";

/** A server alert as /api/server reads it, the console's own and the portal's. */
type AlertRow = {
  key: string;
  host: string;
  metric: string;
  detail: string | null;
  value: number;
  limitValue: number;
  since: Date;
  ticketId: string | null;
};

/** What watchRoutes builds once and hands to each part of its routes. */
interface WatchContext {
  db: Db;
  config: Config;
  sql: Sql;
  auth: Auth;
}

/** The routes the whole team watches: attention, the servers and their history, the probes' pins and the log. */
export function watchRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const ctx: WatchContext = { db, config, sql, auth };
  registerAttention(app, ctx);
  registerServer(app, ctx);
  registerServerPinsAndHistory(app, ctx);
  registerLog(app, ctx);
}

/** The servers' state: hosts, the database, the alerts and their tickets. */
function registerServer(app: FastifyInstance, ctx: WatchContext) {
  const { db, config, sql } = ctx;
  app.get("/api/server", { preHandler: watch }, async () => {
    // The servers as the console reads them (ADR 0001): its own schema, never the portal's.
    const samples = await db.admin<
      Sample[]
    >`select address, sampled_at, data from admin.server_samples order by address`;
    const [info] = await sql<
      { name: string; sizeBytes: string; connections: number; maxConnections: string; version: string; zone: string }[]
    >`
      select current_database() as name, pg_database_size(current_database())::text as size_bytes,
        (select count(*)::int from pg_stat_activity where datname = current_database()) as connections,
        current_setting('max_connections') as max_connections, current_setting('server_version') as version,
        current_setting('TimeZone') as zone`;
    const tables = await sql<{ name: string; sizeBytes: string; rows: string }[]>`
      select c.relname as name, pg_total_relation_size(c.oid)::text as size_bytes, greatest(c.reltuples, 0)::bigint::text as rows
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind = 'r' and n.nspname = 'public' order by pg_total_relation_size(c.oid) desc limit 8`;
    const own = await db.admin<
      AlertRow[]
    >`select key, host, metric, detail, value, limit_value, since, ticket_id from admin.server_alerts order by since`;
    // The portal's own alarm about its malware scanner (uploads refused): only its API sees the scanner.
    const portal = await sql<
      AlertRow[]
    >`select key, host, metric, detail, value, limit_value, since, ticket_id from server_alerts where metric = 'service' and key like 'service:malware_scanner:%'`;
    const alerts = [...own, ...portal];
    const ids = alerts.map((a) => a.ticketId).filter((x): x is string => x !== null);
    const numbers = new Map(
      (ids.length
        ? await sql<
            { id: string; number: string }[]
          >`select id, number::text as number from support_tickets where id = any(${ids}::uuid[]) and queue = 'platform'`
        : []
      ).map((t) => [t.id, t.number]),
    );
    // Each server's log shipper (ADR 0052): when it last delivered, what it dropped; null where none delivered yet.
    const shippers = await shipperHealth(db);
    const hosts = hostsOf(samples).map((h) => {
      const s = shippers.get(h.address);
      return { ...h, shipper: s ? { ...s, silent: Date.now() - Date.parse(s.shippedAt) >= SHIPPER_SILENT_MS } : null };
    });
    const connections = info!.connections / Math.max(1, Number(info!.maxConnections));
    const dbLevel = levelOf(connections, LIMITS.connections);
    return {
      checkedAt: new Date().toISOString(),
      staleAfterMinutes: STALE_MINUTES,
      portalWarnings: await portalWarnings(config.fleetExport.readyUrl),
      limits: LIMITS,
      warnShare: WARN_SHARE,
      // Probes read: whether the console has its client certificate and servers to read at all.
      probes: {
        configured: Boolean(config.hostProbes.certFile && config.hostProbes.keyFile),
        servers: config.hostProbes.servers.length,
        // The database server when no probe covers it: its packages go unwatched (ADR 0027).
        unwatchedDatabase: unwatchedDatabase(config.coreDatabaseUrl, hosts),
      },
      // No server at all: nothing has been read (yet), which wants looking at like a silent one.
      // A service the portal needs and doesn't have (the malware scanner) is critical.
      level: hosts.length
        ? worst([
            ...hosts.map((h) => h.level),
            dbLevel,
            ...(alerts.some((a) => a.metric === "service") ? ["critical" as const] : []),
          ])
        : "stale",
      hosts,
      // Name, version and the zone its sessions count in: the platform zone, which the console set itself
      // and checked at its start (the portal's ADR 0535).
      database: {
        ...info!,
        sizeBytes: Number(info!.sizeBytes),
        connections: info!.connections,
        maxConnections: Number(info!.maxConnections),
        connectionsShare: connections,
        level: dbLevel,
        largestTables: tables.map((t) => ({ name: t.name, sizeBytes: Number(t.sizeBytes), rows: Number(t.rows) })),
      },
      // Redis: only whether it answers with TLS (server-probes.ts); the console holds no Redis password.
      cache: null,
      alerts: alerts.map((a) => ({
        key: a.key,
        host: a.host,
        metric: a.metric,
        detail: a.detail,
        value: a.value,
        limit: a.limitValue,
        since: a.since.toISOString(),
        ticket: a.ticketId ? { id: a.ticketId, number: numbers.get(a.ticketId) ?? null } : null,
      })),
    };
  });
}

/** Removing a host probe's pinned certificate, and the servers over a period. */
function registerServerPinsAndHistory(app: FastifyInstance, ctx: WatchContext) {
  const { db, auth } = ctx;
  /**
   * "Accept the new certificate" of a server's host probe (ADR 0001): after a server was set up
   * again its probe has a new certificate, which the console refuses while the old one is pinned.
   * Removing the pin lets the next read (within five minutes) pin the new one.
   */
  app.delete<{ Params: { address: string } }>(
    "/api/server/probe-pins/:address",
    { preHandler: guard("serverProbes", "write") },
    async (req, reply) => {
      const address = z
        .string()
        .regex(/^\d{1,3}(\.\d{1,3}){3}$/)
        .parse(req.params.address);
      const [gone] = await db.admin<
        { certSha256: string }[]
      >`delete from admin.server_probe_pins where address = ${address} returning cert_sha256`;
      if (!gone) return reply.code(404).send({ error: "no certificate is pinned for this address" });
      await auth.audit(req.staff!.id, "server_probe_pin_removed", { address, cert: gone.certSha256 }, req.ip);
      return { ok: true };
    },
  );

  /** The servers over a period (a day, a week, a month, a year; or `hours`): means and peaks per point, a summary per metric. */
  app.get("/api/server/history", { preHandler: watch }, async (req) => {
    const q = z
      .object({
        period: z.enum(Object.keys(PERIODS) as [Period, ...Period[]]).optional(),
        hours: z.coerce.number().int().min(1).max(8784).optional(),
      })
      .parse(req.query);
    const hours = q.period ? PERIODS[q.period].hours : (q.hours ?? 24);
    const bucket = q.period ? PERIODS[q.period].bucket : bucketFor(hours);
    const rows = await db.admin<
      {
        host: string;
        at: Date;
        load: number;
        memory: number;
        disk: number;
        loadPeak: number;
        memoryPeak: number;
        diskPeak: number;
        dbSize: string | null;
      }[]
    >`
      select host, to_timestamp(floor(extract(epoch from sampled_at) / ${bucket}) * ${bucket}) as at,
        avg(load)::real as load, avg(memory)::real as memory, avg(disk)::real as disk,
        max(load)::real as load_peak, max(memory)::real as memory_peak, max(disk)::real as disk_peak, max(db_size_bytes)::text as db_size
      from admin.server_history where sampled_at > now() - make_interval(hours => ${hours}) group by host, at order by at`;
    const [first] = await db.admin<{ at: Date | null }[]>`select min(sampled_at) as at from admin.server_history`;
    const hosts = new Map<
      string,
      {
        at: string;
        load: number;
        memory: number;
        disk: number;
        loadPeak: number;
        memoryPeak: number;
        diskPeak: number;
      }[]
    >();
    const database = new Map<string, number>();
    for (const r of rows) {
      const at = r.at.toISOString();
      hosts.set(r.host, [
        ...(hosts.get(r.host) ?? []),
        {
          at,
          load: r.load,
          memory: r.memory,
          disk: r.disk,
          loadPeak: r.loadPeak,
          memoryPeak: r.memoryPeak,
          diskPeak: r.diskPeak,
        },
      ]);
      if (r.dbSize !== null) database.set(at, Math.max(database.get(at) ?? 0, Number(r.dbSize)));
    }
    return {
      hours,
      period: q.period ?? null,
      bucketSeconds: bucket,
      since: iso(first?.at ?? null) ?? null,
      hosts: [...hosts].map(([host, points]) => ({
        host,
        points,
        summary: {
          load: summaryOf(points, "load"),
          memory: summaryOf(points, "memory"),
          disk: summaryOf(points, "disk"),
        },
      })),
      database: [...database].map(([at, sizeBytes]) => ({ at, sizeBytes })),
    };
  });
}

/** The platform team's log, from the console and the portal. */
function registerLog(app: FastifyInstance, ctx: WatchContext) {
  const { sql, auth } = ctx;
  /**
   * The platform team's log: the console's own (admin.audit), what was done to organisations (their
   * audit trail, operator.*) and what the portal's platform area logged before the console (platform.*).
   */
  app.get("/api/log", { preHandler: watch }, async (req) => {
    type Row = {
      at: Date;
      source: string;
      action: string;
      tenantId: string | null;
      orgName: string | null;
      target: string | null;
      details: Record<string, unknown>;
      operator: string | null;
    };
    // Two roles, two queries: the console's own log, and the portal's tables.
    // Team changes, MCP calls and data access are for the team area's readers (admins, auditors); the
    // others see the console's changes only.
    const all = can(req.staff!.roles, "team", "read");
    const own = (await auth.consoleLog(100))
      .filter((a) => all || kindOf(a.action) === "changes")
      .map((a): Row => ({
        at: a.at,
        source: "console",
        action: a.action,
        tenantId: null,
        orgName: null,
        target: typeof a.detail?.id === "string" ? a.detail.id : a.detail?.id != null ? String(a.detail.id) : null,
        details: a.detail,
        operator: a.email,
      }));
    const portal = await sql<Row[]>`
      (select a.created_at as at, 'organisation' as source, a.action, a.tenant_id, t.name as org_name, a.target, a.details, a.details->>'operator' as operator
       from audit_log a join tenants t on t.id = a.tenant_id where a.action like 'operator.%' order by a.created_at desc limit 100)
      union all
      (select p.created_at, 'portal', p.action, null, null, p.target, p.details, coalesce(ac.email, p.details->>'operator')
       from platform_audit_log p left join accounts ac on ac.id = p.actor_id order by p.seq desc limit 100)`;
    const rows = [...own, ...portal].sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, 150);
    return {
      entries: rows.map((r) => {
        const { operator: _, ...details } = r.details ?? {};
        return {
          at: r.at.toISOString(),
          source: r.source,
          action: r.action.replace(/^(operator|platform)\./, ""),
          organisation: org(r.tenantId, r.orgName),
          operator: r.operator,
          target: r.target,
          details,
        };
      }),
    };
  });
}
