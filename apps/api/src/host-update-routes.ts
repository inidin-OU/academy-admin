/**
 * Server → Updates (ADR 0029, step U4 of the plan "Server-Updates aus der Konsole"): per server the updates apt offers,
 * the findings of the security watch about them, whether its update helper asks, and its last orders. An administrator
 * sends an order: a preview (simulate) of chosen packages; installing exactly what a preview showed; restarting chosen
 * services; restarting the server. Every order but a preview needs a fresh second step (the password and the code, or
 * a passkey, within ten minutes) and goes into the audit log. On the database server, restarting a service or the
 * server needs the platform's maintenance window locked (E5); on a lab node, what ends its sessions needs it drained
 * (U6, host-update-lab.ts). Nothing here acts by itself.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import { checkLabDrained, labNodeAt } from "./host-update-lab.js";
import { createOrder, ordersOf, OrderError, type HostUpdateOrder } from "./host-update-orders.js";
import { missingTableIgnored } from "./ignored.js";

/** A helper that asked within this long counts as listening. */
const LISTENING_MS = 5 * 60_000;
/** A preview an upgrade takes must be this fresh: the plan may change as the mirrors do. */
const PREVIEW_MS = 30 * 60_000;

const Address = z.string().regex(/^\d{1,3}(\.\d{1,3}){3}$/);
const Send = z.discriminatedUnion("action", [
  z.object({ action: z.literal("simulate"), address: Address, packages: z.array(z.string()).min(1).max(200) }),
  z.object({ action: z.literal("upgrade"), address: Address, preview: z.uuid() }),
  z.object({ action: z.literal("restart"), address: Address, units: z.array(z.string()).min(1).max(20) }),
  z.object({ action: z.literal("reboot"), address: Address }),
]);

/** Whether the platform's maintenance window is locked now (the portal's ADR 0284); false where there is no portal. */
async function maintenanceLocked(db: Db): Promise<boolean> {
  const rows = await db.core`
    select 1 from maintenance_windows where cancelled_at is null and ended_at is null
      and least(locked_at, case when announced_at is not null then starts_at end) <= now() limit 1`.catch(
    missingTableIgnored("host-update.maintenance", "a maintenance window that can't be read counts as not locked", []),
  );
  return rows.length > 0;
}

/** Every server with a package report: its updates, the open findings about them, its helper and its orders. */
async function overview(db: Db) {
  const servers = await db.admin<
    {
      address: string;
      host: string;
      roles: string[];
      updates: {
        package: string;
        source: string;
        installed: string;
        candidate: string;
        origin: string;
        security: boolean;
      }[];
      rebootRequired: boolean;
      reportedAt: Date;
      seenAt: Date | null;
      services: { name: string; state: string }[] | null;
    }[]
  >`
    select p.address, p.host, p.roles, p.updates, p.reboot_required, p.reported_at, h.seen_at, s.data->'services' as services
    from admin.host_packages p
    left join admin.host_update_helpers h on h.address = p.address
    left join admin.server_samples s on s.address = p.address
    order by p.host, p.address`;
  const findings = await db.admin<
    { address: string; package: string; advisory: string; severity: string; summary: string | null; fixed: string[] }[]
  >`
    select split_part(key, '|', 2) as address, package, advisory, severity, summary, fixed from admin.security_findings
    where resolved_at is null and scope = 'server' and key like 'server|%|system|%'`;
  const locked = await maintenanceLocked(db);
  return {
    maintenanceLocked: locked,
    servers: await Promise.all(
      servers.map(async (s) => ({
        address: s.address,
        host: s.host,
        roles: s.roles,
        updates: s.updates,
        rebootRequired: s.rebootRequired,
        reportedAt: s.reportedAt.toISOString(),
        helperSeenAt: s.seenAt?.toISOString() ?? null,
        listening: !!s.seenAt && Date.now() - s.seenAt.getTime() < LISTENING_MS,
        services: (s.services ?? []).map((x) => x.name).filter((n) => n.endsWith(".service")),
        findings: findings
          .filter((f) => f.address === s.address)
          .map(({ package: source, advisory, severity, summary, fixed }) => ({
            source,
            advisory,
            severity,
            summary,
            fixed,
          })),
        orders: await ordersOf(db, s.address, 10),
        labNode: await labNodeAt(db, s.address),
      })),
    ),
  };
}

/** The packages and the plan of a preview an upgrade installs: done, of this server, and fresh. */
async function previewOf(db: Db, address: string, id: string): Promise<Pick<HostUpdateOrder, "packages" | "expect">> {
  const [p] = await db.admin<{ packages: string[]; changes: { name: string; new: string }[]; finishedAt: Date }[]>`
    select packages, changes, finished_at from admin.host_update_orders
    where id = ${id} and address = ${address} and action = 'simulate' and state = 'done'`;
  if (!p) throw new AuthError(409, "update_no_preview", "install only what a finished preview of this server showed");
  if (Date.now() - p.finishedAt.getTime() > PREVIEW_MS)
    throw new AuthError(409, "update_preview_old", "the preview is older than 30 minutes: show it again");
  return { packages: p.packages, expect: p.changes.map((c) => `${c.name}=${c.new}`) };
}

/** Restarts on the database server only while the maintenance window is locked (E5 of the plan). */
async function checkRestartAllowed(db: Db, address: string, action: string): Promise<void> {
  if (action !== "restart" && action !== "reboot") return;
  const [p] = await db.admin<{ roles: string[] }[]>`select roles from admin.host_packages where address = ${address}`;
  if (p?.roles.includes("db") && !(await maintenanceLocked(db)))
    throw new AuthError(
      409,
      "update_needs_maintenance",
      "on the database server, restarts wait for the maintenance window's lock",
    );
}

/** The routes of Server → Updates. */
export function hostUpdateRoutes(app: FastifyInstance, db: Db, config: Config) {
  const auth = new Auth(db.admin, config);

  app.get("/api/server/updates", { preHandler: guard("serverUpdates", "read") }, async () => overview(db));

  app.get<{ Params: { id: string } }>(
    "/api/server/updates/orders/:id",
    { preHandler: guard("serverUpdates", "read") },
    async (req, reply) => {
      const id = z.uuid().parse(req.params.id);
      const [row] = await db.admin<
        { address: string }[]
      >`select address from admin.host_update_orders where id = ${id}`;
      if (!row) return reply.code(404).send({ error: "no such order" });
      return { order: (await ordersOf(db, row.address, 50)).find((o) => o.id === id) ?? null };
    },
  );

  /**
   * An administrator's order to a server's helper. A preview needs only the right; the others a fresh second step.
   * An upgrade names its preview and installs exactly that preview's plan.
   */
  app.post("/api/server/updates/orders", { preHandler: guard("serverUpdates", "write") }, async (req, reply) => {
    const body = Send.parse(req.body);
    const [known] = await db.admin`select 1 from admin.host_packages where address = ${body.address}`;
    if (!known) return reply.code(404).send({ error: "no server with a package report at this address" });
    if (body.action !== "simulate") await auth.requireFresh(req.sessionToken);
    await checkRestartAllowed(db, body.address, body.action);
    const fields =
      body.action === "simulate"
        ? { packages: body.packages }
        : body.action === "upgrade"
          ? await previewOf(db, body.address, body.preview)
          : body.action === "restart"
            ? { units: body.units }
            : {};
    await checkLabDrained(db, body.address, { action: body.action, ...fields });
    try {
      const order = await createOrder(db, {
        address: body.address,
        action: body.action,
        ...fields,
        staffId: req.staff!.id,
      });
      await auth.audit(
        req.staff!.id,
        "host_update_order",
        { order: order.id, address: order.address, action: order.action, packages: order.packages, units: order.units },
        req.ip,
      );
      return reply.code(201).send({ order });
    } catch (err) {
      if (err instanceof OrderError)
        throw new AuthError(err.kind === "busy" ? 409 : 400, `update_${err.kind}`, err.message);
      throw err;
    }
  });
}
