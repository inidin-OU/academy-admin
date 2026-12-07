/*
 * Setting up the lab's nodes (from lab.ts): the joins for new servers. Only database work: a node in
 * the private network joins by its pairing code (the portal's ADR 0492), a self-hoster's tunnelled
 * node with a token for its installer. The images a node builds are the image builder's
 * (lab-images.ts, the portal's ADR 0493).
 */
import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";
import { handOver, pairingFor, staffOf } from "./lab-pairing.js";

const Id = z.object({ id: z.uuid() });
const NODE_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** A join token is good this long (the portal's JOIN_HOURS). */
const JOIN_HOURS = 24;
/** A heartbeat older than this marks a node as down (the portal's NODE_FRESH_SECONDS). */
export const NODE_FRESH_SECONDS = 30;

/** What a node reports of its sandbox (the portal's lab_nodes.sandbox, ADR 0445 and 0493). */
export interface NodeSandbox {
  runtime: "process" | "container";
  gvisor: string | null;
  /** Where docker keeps its images and how full that disk is. */
  storage?: { dir: string; totalMb: number; freeMb: number; usedMb?: number };
}

/** How new lab nodes reach the portal: through its door in the private network, through a self-hoster's tunnel, or not yet. */
export const labWay = (config: Pick<Config, "labDoor" | "labTunnel">): "internal" | "wireguard" | null =>
  config.labDoor ? "internal" : config.labTunnel ? "wireguard" : null;

/**
 * A node's sandbox as it reports it: its runtime, gVisor and where it keeps its images (an older
 * agent's image digests are left out). Only a remote node (an address in the private network or the
 * tunnel) is set up apart; the main server's node is set up by its deploy.
 */
export function sandboxView(r: { tunnelIp: string | null; sandbox: NodeSandbox | null }) {
  const s = r.sandbox;
  return {
    sandbox: s ? { runtime: s.runtime, gvisor: s.gvisor, storage: s.storage ?? null } : null,
    remote: !!r.tunnelIp,
  };
}

/** The nodes' setup (lab.ts calls it): the joins for new servers. */
export function labNodeRoutes(app: FastifyInstance, db: Db, config: Config) {
  joinRoutes({
    app,
    sql: db.core,
    config,
    auth: new Auth(db.admin, config),
    operations: {
      read: { preHandler: guard("labNodes", "read") },
      write: { preHandler: guard("labNodes", "write") },
    },
  });
}

interface Ctx {
  app: FastifyInstance;
  sql: Sql;
  config: Config;
  auth: Auth;
  operations: { read: { preHandler: ReturnType<typeof guard> }; write: { preHandler: ReturnType<typeof guard> } };
}

// Remote nodes: joins for new servers, each with a one-time token for its installer.
function joinRoutes({ app, sql, config, auth, operations }: Ctx) {
  type JoinRow = { id: string; name: string; tenantId: string | null; expiresAt: Date };
  async function joinView(rows: JoinRow[]) {
    const ids = [...new Set(rows.map((r) => r.tenantId).filter((t): t is string => !!t))];
    const names = new Map(
      (ids.length
        ? await sql<{ id: string; name: string }[]>`select id, name from tenants where id in ${sql(ids)}`
        : []
      ).map((t) => [t.id, t.name]),
    );
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      pool: r.tenantId ? { id: r.tenantId, name: names.get(r.tenantId) ?? "?" } : null,
      expiresAt: r.expiresAt.toISOString(),
    }));
  }

  app.get("/api/lab/joins", operations.read, async () => ({
    way: labWay(config),
    door: config.labDoor,
    joins: await joinView(
      await sql<
        JoinRow[]
      >`select id, name, tenant_id, expires_at from lab_node_joins where used_at is null and expires_at > now() order by created_at desc`,
    ),
  }));

  app.post("/api/lab/joins", operations.write, async (req, reply) => {
    const way = labWay(config);
    if (!way) throw new AuthError(409, "lab_way_off", "the portal has no door (nor a tunnel) for new lab nodes yet");
    if (way === "wireguard" && !config.portalApiUrl)
      throw new AuthError(
        409,
        "portal_api_url_missing",
        "the console doesn't know the portal API's address (PORTAL_API_URL)",
      );
    const body = z
      .object({
        name: z.string().regex(NODE_NAME),
        tenantId: z.uuid().nullable().default(null),
        // The node's pairing code (portal ADR 0492): with it the console hands the node the join itself.
        code: z.string().max(600).optional(),
      })
      .parse(req.body);
    // Checked before anything is made: a wrong or expired code, or none in the private network, makes no join.
    const pairing = await pairingFor(body.code, way, config.labDoorCaFile);
    if (body.tenantId) {
      const [t] = await sql`select 1 from tenants where id = ${body.tenantId}`;
      if (!t) throw new AuthError(404, "not_found", "no such organisation");
    }
    const [taken] = await sql`select 1 from lab_nodes where name = ${body.name} and status <> 'removed'`;
    if (taken) throw new AuthError(409, "join_name_taken", `there is a lab node ${body.name} already`);
    // As the portal's joins.ts: the token is shown only now, its hash is kept; a new join for a name replaces its open one.
    const token = `lj_${randomBytes(32).toString("base64url")}`;
    const join = await sql.begin(async (tx) => {
      // The organisation's row before its open join's (the portal's ADR 0315, lock order): an erasure locks the row,
      // then deletes the join in its cascade, while the new join references it. FOR KEY SHARE is enough.
      if (body.tenantId) await tx`select id from tenants where id = ${body.tenantId} for key share`;
      await tx`delete from lab_node_joins where name = ${body.name} and used_at is null`;
      const [j] = await tx<JoinRow[]>`
        insert into lab_node_joins (name, tenant_id, class, token_hash, expires_at)
        values (${body.name}, ${body.tenantId}, 'standard', ${createHash("sha256").update(token).digest("hex")}, now() + make_interval(hours => ${JOIN_HOURS}))
        returning id, name, tenant_id, expires_at`;
      return j!;
    });
    await auth.audit(staffOf(req), "lab_node_join", { id: join.id, name: join.name, tenantId: join.tenantId }, req.ip);
    const [view] = await joinView([join]);
    if (pairing) {
      // The node takes the token and joins by itself; refused or unreachable, the join goes again.
      await handOver(pairing, { token, doorUrl: config.labDoor ?? "" }, () =>
        sql`delete from lab_node_joins where id = ${join.id} and used_at is null`.then(() => undefined),
      );
      await auth.audit(staffOf(req), "lab_node_paired", { id: join.id, address: pairing.code.address }, req.ip);
      return reply.code(201).send({ join: view, way, paired: true, address: pairing.code.address });
    }
    // A self-hoster's tunnel (pairingFor let only it through without a code): the lab node's installer
    // (its own repository, Academy-lab-node; the portal's ADR 0497) with the token and the portal API's host.
    return reply.code(201).send({
      join: view,
      way,
      token,
      command: `sudo API_HOST=${new URL(config.portalApiUrl ?? "https://api.invalid").host} ./install.sh --tunnel ${token}`,
    });
  });

  app.delete<{ Params: { id: string } }>("/api/lab/joins/:id", operations.write, async (req) => {
    const { id } = Id.parse(req.params);
    const rows = await sql`delete from lab_node_joins where id = ${id} and used_at is null`;
    if (!rows.count) throw new AuthError(404, "not_found", "no such join");
    await auth.audit(req.staff!.id, "lab_node_join_revoked", { id }, req.ip);
    return { ok: true };
  });
}
