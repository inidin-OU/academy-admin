import { readFileSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";
import { heldState, nodeState, type HeldState } from "./lab-images.js";
import { readProbe, type ProbeData } from "./server-probes.js";

/*
 * What is on a lab node, for Lab → Nodes: its images as the image builder has them (lab_node_images,
 * the portal's ADR 0493: which version it is to have, which it runs, its last build), and its host
 * as its host probe tells it now (ADR 0001), read on the spot instead of the five-minute round.
 * lab_nodes.images was the old registry's list (ADR 0488) and stays empty since K6.
 */

export type NodeImageState = ReturnType<typeof nodeState>;
export interface NodeImage {
  key: string;
  /** An organisation's own image (its own nodes only), else the platform's. */
  own: boolean;
  wanted: number | null;
  active: number | null;
  state: NodeImageState;
  builtAt: string | null;
  sizeMb: number | null;
  /** Older versions of a platform image it keeps for running courses (ADR 0014), newest first. */
  held: { number: number; state: HeldState }[];
}

/** Each node's images, by node id; empty before the console's migration 0032. */
export async function imagesByNode(sql: Sql): Promise<Map<string, NodeImage[]>> {
  const out = new Map<string, NodeImage[]>();
  const [there] = await sql<{ ok: boolean }[]>`select to_regclass('lab_node_images') is not null as ok`;
  if (!there?.ok) return out;
  const rows = await sql<
    {
      nodeId: string;
      imageId: string;
      key: string;
      own: boolean;
      wanted: number | null;
      active: number | null;
      buildNumber: number | null;
      rebuildRequestedAt: Date | null;
      buildStartedAt: Date | null;
      buildFinishedAt: Date | null;
      buildOk: boolean | null;
      buildLog: string | null;
      builtAt: Date | null;
      sizeMb: number | null;
    }[]
  >`
    select ni.node_id, ni.image_id, i.key, i.tenant_id is not null as own, w.number as wanted, a.number as active, b.number as build_number,
      ni.rebuild_requested_at, ni.build_started_at, ni.build_finished_at, ni.build_ok, null::text as build_log, ni.built_at, ni.size_mb
    from lab_node_images ni join lab_images i on i.id = ni.image_id
      left join lab_image_versions w on w.id = ni.wanted_version
      left join lab_image_versions a on a.id = ni.active_version
      left join lab_image_versions b on b.id = ni.build_version
    order by i.tenant_id nulls first, i.key`;
  const held = await sql<
    {
      nodeId: string;
      imageId: string;
      number: number;
      buildStartedAt: Date;
      buildFinishedAt: Date | null;
      buildOk: boolean | null;
    }[]
  >`
    select h.node_id, v.image_id, v.number, h.build_started_at, h.build_finished_at, h.build_ok
    from lab_node_image_holds h join lab_image_versions v on v.id = h.version_id
    order by v.number desc`;
  for (const r of rows) {
    const list = out.get(r.nodeId) ?? [];
    list.push({
      key: r.key,
      own: r.own,
      wanted: r.wanted,
      active: r.active,
      state: nodeState(r),
      builtAt: r.builtAt?.toISOString() ?? null,
      sizeMb: r.sizeMb,
      held: held
        .filter((h) => h.nodeId === r.nodeId && h.imageId === r.imageId)
        .map((h) => ({ number: h.number, state: heldState(h) })),
    });
    out.set(r.nodeId, list);
  }
  return out;
}

/** A node's counts for its line: images it runs, and images chosen for it. */
export function imageCounts(list: NodeImage[] | undefined): { images: number; imagesWanted: number } {
  const l = list ?? [];
  return { images: l.filter((i) => i.active !== null).length, imagesWanted: l.filter((i) => i.wanted !== null).length };
}

/** The images a pool's active nodes run, each key once (null: the shared pool). */
export async function poolImages(sql: Sql, pool: string | null): Promise<number> {
  const [there] = await sql<{ ok: boolean }[]>`select to_regclass('lab_node_images') is not null as ok`;
  if (!there?.ok) return 0;
  const [r] = await sql<{ n: number }[]>`
    select count(distinct ni.image_id)::int as n from lab_node_images ni join lab_nodes n on n.id = ni.node_id
    where n.status = 'active' and n.tenant_id is not distinct from ${pool} and ni.active_version is not null`;
  return r?.n ?? 0;
}

/** GET /api/lab/nodes: each node with its images, their counts for its line. */
export async function withImages<T extends { id: string }>(sql: Sql, nodes: T[]) {
  const images = await imagesByNode(sql);
  return nodes.map((n) => ({ ...n, ...imageCounts(images.get(n.id)), imageList: images.get(n.id) ?? [] }));
}

/** GET /api/lab/pools: each pool with the images its active nodes run. */
export async function withPoolImages<T extends { pool: { id: string } | null }>(sql: Sql, pools: T[]) {
  const out = [];
  for (const p of pools) out.push({ ...p, images: await poolImages(sql, p.pool?.id ?? null) });
  return out;
}

/** What the page shows of a probe's answer: the host now. */
export function liveOf(p: ProbeData) {
  return {
    checkedAt: p.checkedAt,
    reachable: p.reachable,
    error: p.error,
    host: p.host,
    cpus: p.cpus ?? null,
    load: p.load ?? null,
    memory: p.memory ?? null,
    disks: (p.disks ?? []).map((d) => ({ path: d.path, totalBytes: d.totalBytes, freeBytes: d.freeBytes })),
    uptimeSeconds: p.uptimeSeconds ?? null,
    services: p.services ?? [],
    releases: p.releases ?? [],
  };
}

/** POST /api/lab/nodes/:id/refresh: the node's host probe read now, and its images as they are now. */
export function labNodeLiveRoutes(app: FastifyInstance, db: Db, config: Config) {
  app.post<{ Params: { id: string } }>(
    "/api/lab/nodes/:id/refresh",
    { preHandler: guard("labNodes", "read") },
    async (req) => {
      const { id } = z.object({ id: z.uuid() }).parse(req.params);
      const [node] = await db.core<{ name: string; address: string | null }[]>`
        select name, address from lab_nodes where id = ${id} and status <> 'removed'`;
      if (!node) throw new AuthError(404, "not_found", "no such lab node");
      const images = (await imagesByNode(db.core)).get(id) ?? [];
      const probe = config.hostProbes;
      let host: string | null = null;
      try {
        host = node.address ? new URL(node.address).hostname : null;
      } catch {
        host = null;
      }
      if (!probe.certFile || !probe.keyFile) return { images, live: null, why: "no_probe_certificate" as const };
      if (!host || !/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith("127."))
        return { images, live: null, why: "no_address" as const };
      const data = await readProbe(
        db,
        { address: host, roles: ["lab"], labNode: node.name },
        {
          port: probe.port,
          redisTlsPort: probe.redisTlsPort,
          ca: null,
          cert: readFileSync(probe.certFile, "utf8"),
          key: readFileSync(probe.keyFile, "utf8"),
        },
      );
      return { images, live: liveOf(data), why: null };
    },
  );
}
