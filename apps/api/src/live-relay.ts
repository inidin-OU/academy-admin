import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";

/*
 * The live relay's nodes (the portal's ADR 0334, the console's ADR 0010): servers of ours that hold a browser's live
 * connection to an AI provider, so the browser talks only to us. Each node makes its own row in platform.relay_nodes
 * and reports into it every 15 seconds (where browsers reach it, its key, version, capacity and the sessions it
 * carries); the portal sends a new session only to a node that is switched on, reported recently and has room.
 * Here operations sees every node, how fresh its report is and its sessions, and switches it on or off. Off: no new
 * session goes to it, the running ones finish. The sessions are the portal's (relay_sessions): the console reads
 * what they were (provider, mode, organisation, times, length, how they ended), never who or what was said.
 */

/** A report older than this marks a node as not reporting (the portal's relay/sessions.ts NODE_FRESH_SECONDS). */
export const NODE_FRESH_SECONDS = 45;
const Id = z.object({ id: z.uuid() });
export const SwitchNode = z.object({
  enabled: z.boolean().describe("On: the portal sends it new sessions; off: only running ones finish"),
});

export interface RelayNodeView {
  id: string;
  name: string;
  region: string;
  publicUrl: string;
  capacity: number;
  version: string | null;
  enabled: boolean;
  /** Whether it reported within NODE_FRESH_SECONDS. */
  fresh: boolean;
  lastSeenAt: string;
  /** Seconds since its last report. */
  reportAgeSeconds: number;
  createdAt: string;
  /** What the node says it carries now. */
  activeSessions: number;
  /** From the portal's sessions: connected and not ended; the last 24 hours (made, their minutes, those that failed). */
  sessions: { open: number; day: number; dayMinutes: number; dayFailed: number } | null;
}

export interface RelaySessionView {
  id: string;
  provider: string;
  mode: string;
  organisation: string | null;
  createdAt: string;
  connectedAt: string | null;
  endedAt: string | null;
  seconds: number | null;
  endReason: string | null;
}

/** How a session ended normally; every other reason counts as failed. */
const NORMAL_ENDS = ["client_closed", "client_gone", "time", "stopped"];

/** Whether the portal's sessions are there (a console installed alone has none). */
async function hasSessions(sql: Sql): Promise<boolean> {
  const [r] = await sql<{ there: boolean }[]>`select to_regclass('public.relay_sessions') is not null as there`;
  return Boolean(r?.there);
}

export async function relayNodes(sql: Sql): Promise<RelayNodeView[]> {
  const rows = await sql<
    {
      id: string;
      name: string;
      region: string;
      publicUrl: string;
      capacity: number;
      version: string | null;
      enabled: boolean;
      activeSessions: number;
      lastSeenAt: Date;
      createdAt: Date;
      age: number;
    }[]
  >`
    select id, name, region, public_url, capacity, version, enabled, active_sessions, last_seen_at, created_at,
      extract(epoch from (now() - last_seen_at))::float8 as age
    from relay_nodes order by name`;
  const counts = new Map<string, { open: number; day: number; dayMinutes: number; dayFailed: number }>();
  const there = rows.length > 0 && (await hasSessions(sql));
  if (there) {
    const per = await sql<{ nodeId: string; open: number; day: number; daySeconds: number; dayFailed: number }[]>`
      select node_id,
        count(*) filter (where connected_at is not null and ended_at is null)::int as open,
        count(*) filter (where created_at > now() - interval '24 hours')::int as day,
        coalesce(sum(seconds) filter (where created_at > now() - interval '24 hours'), 0)::int as day_seconds,
        count(*) filter (where created_at > now() - interval '24 hours' and ended_at is not null
          and end_reason is not null and end_reason <> all (${NORMAL_ENDS}))::int as day_failed
      from relay_sessions where node_id in ${sql(rows.map((r) => r.id))}
        and (ended_at is null or created_at > now() - interval '24 hours')
      group by node_id`;
    for (const p of per)
      counts.set(p.nodeId, {
        open: p.open,
        day: p.day,
        dayMinutes: Math.round(p.daySeconds / 60),
        dayFailed: p.dayFailed,
      });
  }
  const none = { open: 0, day: 0, dayMinutes: 0, dayFailed: 0 };
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    region: r.region,
    publicUrl: r.publicUrl,
    capacity: r.capacity,
    version: r.version,
    enabled: r.enabled,
    fresh: r.age <= NODE_FRESH_SECONDS,
    lastSeenAt: r.lastSeenAt.toISOString(),
    reportAgeSeconds: Math.max(0, Math.round(r.age)),
    createdAt: r.createdAt.toISOString(),
    activeSessions: r.activeSessions,
    sessions: there ? (counts.get(r.id) ?? none) : null,
  }));
}

export function liveRelayRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const read = { preHandler: guard("liveServers", "read") };
  const write = { preHandler: guard("liveServers", "write") };

  app.get("/api/live/relay-nodes", read, async () => ({
    freshSeconds: NODE_FRESH_SECONDS,
    nodes: await relayNodes(sql),
  }));

  // The node's last 50 sessions: what they were, never who or what was said.
  app.get<{ Params: { id: string } }>("/api/live/relay-nodes/:id/sessions", read, async (req) => {
    const { id } = Id.parse(req.params);
    const [node] = await sql`select 1 from relay_nodes where id = ${id}`;
    if (!node) throw new AuthError(404, "not_found", "no such relay node");
    if (!(await hasSessions(sql))) return { sessions: [] };
    const rows = await sql<
      {
        id: string;
        provider: string;
        mode: string;
        organisation: string | null;
        createdAt: Date;
        connectedAt: Date | null;
        endedAt: Date | null;
        seconds: number | null;
        endReason: string | null;
      }[]
    >`
      select s.id, s.provider, s.mode, t.name as organisation, s.created_at, s.connected_at, s.ended_at, s.seconds, s.end_reason
      from relay_sessions s left join tenants t on t.id = s.tenant_id
      where s.node_id = ${id} order by s.created_at desc limit 50`;
    const iso = (d: Date | null) => (d ? d.toISOString() : null);
    return {
      sessions: rows.map((r): RelaySessionView => ({
        ...r,
        createdAt: r.createdAt.toISOString(),
        connectedAt: iso(r.connectedAt),
        endedAt: iso(r.endedAt),
      })),
    };
  });

  // On or off: only `enabled` changes; the node's own report stays as it wrote it.
  app.put<{ Params: { id: string } }>("/api/live/relay-nodes/:id/enabled", write, async (req) => {
    const { id } = Id.parse(req.params);
    const { enabled } = SwitchNode.parse(req.body);
    const [row] = await sql<
      { name: string }[]
    >`update relay_nodes set enabled = ${enabled} where id = ${id} returning name`;
    if (!row) throw new AuthError(404, "not_found", "no such relay node");
    await auth.audit(req.staff?.id ?? null, "relay_node_enabled", { id, name: row.name, enabled }, req.ip);
    return { node: (await relayNodes(sql)).find((n) => n.id === id) ?? null };
  });
}
