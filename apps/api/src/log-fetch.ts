/**
 * Info lines on demand (ADR 0052): the servers keep their info lines (30
 * days); an administrator fetches a server's lines of the last minutes, of one of its services or all of ours, or every
 * server's lines that name one request. The console never connects to a server for this: each fetch is an order of the
 * update helper's (action `logs`, host-update-orders.ts), which the server pulls within a minute, reads with its log
 * shipper as root, redacts there and answers with at most 48 KB. Every fetch is in the console's log; the lines stay
 * a day in the console, then only who fetched what and when.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { AuthError } from "./auth.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import { createOrder, expireOrders, OrderError, UNIT } from "./host-update-orders.js";
import { REQUEST_ID } from "./log-redaction.js";

/** A server's helper that asked within this long can answer a fetch. */
const LISTENING_MS = 5 * 60_000;
/** How long fetched lines stay in the console. */
const KEEP_HOURS = 24;

/** A fetch of one server's lines (also the MCP tool's input). */
export const UnitFetch = z.object({
  address: z
    .string()
    .regex(/^\d{1,3}(\.\d{1,3}){3}$/)
    .describe("The server's private address, as the server page names it"),
  unit: z
    .string()
    .regex(UNIT)
    .optional()
    .describe("One of the server's services, e.g. academy-portal-api.service; without: all of ours"),
  minutes: z.coerce.number().int().min(5).max(1440).default(60).describe("The last minutes, 5 to 1440 (default 60)"),
});

/** A request's id, as nginx and the APIs make it. */
export const RequestIdParam = z.object({
  requestId: z.string().regex(REQUEST_ID).describe("The request's id (X-Request-Id), as an event's sample names it"),
});

/** One fetched line as the page shows it: the common format's fields, levels by name. */
export interface FetchedLine {
  time: string | null;
  level: string;
  component: string;
  msg: string;
  requestId: string | null;
  stack: string | null;
}

/** One server's part of a fetch: its order's state, the helper's note and the lines. */
export interface FetchedServer {
  address: string;
  host: string;
  state: string;
  note: string | null;
  lines: FetchedLine[];
}

/** pino's numbers as names. */
const levelName = (v: unknown): string => {
  if (typeof v === "string") return v.slice(0, 10);
  const n = typeof v === "number" ? v : 30;
  return n >= 60 ? "fatal" : n >= 50 ? "error" : n >= 40 ? "warn" : n >= 30 ? "info" : "debug";
};
const text = (v: unknown, max: number): string | null => (typeof v === "string" ? v.slice(0, max) : null);

/** A time as ISO, from the line's ISO text or milliseconds. */
function timeOf(v: unknown): string | null {
  const at = typeof v === "number" || typeof v === "string" ? new Date(v) : null;
  return at && !Number.isNaN(at.getTime()) ? at.toISOString() : null;
}

/** The lines of a helper's answer (log-ship.sh lines): JSON lines of the common format; others are left out. */
export function parseLines(output: string | null): { note: string | null; lines: FetchedLine[] } {
  const rows = (output ?? "").split("\n");
  const note = rows[0]?.startsWith("# ") ? rows[0].slice(2, 200) : null;
  const lines: FetchedLine[] = [];
  for (const row of rows) {
    if (!row.startsWith("{")) continue;
    try {
      const l = JSON.parse(row) as Record<string, unknown>;
      const err = (l.err ?? {}) as Record<string, unknown>;
      lines.push({
        time: timeOf(l.time),
        level: levelName(l.level),
        component: text(l.component, 40) ?? "unknown",
        msg: text(l.msg, 2000) ?? text(err.message, 2000) ?? "",
        requestId: text(l.requestId ?? l.reqId, 64),
        stack: text(l.stack ?? err.stack, 8000),
      });
    } catch {
      // Not a whole line (the answer was cut): left out.
    }
  }
  return { note, lines };
}

/** The servers whose update helper asked lately, with their names. */
async function listening(db: Db): Promise<{ address: string; host: string }[]> {
  return db.admin<{ address: string; host: string }[]>`
    select h.address, coalesce(p.host, h.address) as host from admin.host_update_helpers h
    left join admin.host_packages p on p.address = h.address
    where h.seen_at > now() - make_interval(secs => ${LISTENING_MS / 1000}) order by 2, 1`;
}

/** A request's window: an hour before its first kept sample to a quarter hour after its last (at most a day); else the last day. */
export async function requestWindow(db: Db, requestId: string, now = new Date()): Promise<{ from: Date; to: Date }> {
  const [row] = await db.admin<{ first: Date | null; last: Date | null }[]>`
    select min(at) as first, max(at) as last from platform.ops_event_samples where request_id = ${requestId}`;
  const day = 86_400_000;
  if (!row?.first || !row.last) return { from: new Date(now.getTime() - day), to: now };
  const to = new Date(Math.min(now.getTime(), row.last.getTime() + 15 * 60_000));
  return { from: new Date(Math.max(row.first.getTime() - 3_600_000, to.getTime() - day)), to };
}

/** What a fetch asks for. */
interface FetchAsk {
  kind: "unit" | "request";
  requestId?: string;
  units: string[];
  from: Date;
  to: Date;
}

/** Makes a fetch and an order for each server; a server with an order open is named as busy instead. */
async function startFetch(db: Db, staffId: string, ask: FetchAsk, servers: { address: string; host: string }[]) {
  const [row] = await db.admin<{ id: string }[]>`
    insert into admin.log_fetches (staff_id, kind, request_id, units, log_from, log_to)
    values (${staffId}, ${ask.kind}, ${ask.requestId ?? null}, ${ask.units}::text[], ${ask.from}, ${ask.to}) returning id`;
  if (!row) throw new Error("the fetch wasn't stored");
  const id = row.id;
  const busy: string[] = [];
  for (const s of servers) {
    try {
      await createOrder(db, {
        address: s.address,
        action: "logs",
        units: ask.units,
        logFrom: ask.from,
        logTo: ask.to,
        ...(ask.requestId ? { requestId: ask.requestId } : {}),
        fetchId: id,
        staffId,
      });
    } catch (err) {
      if (!(err instanceof OrderError) || err.kind !== "busy") throw err;
      busy.push(s.host);
    }
  }
  return { id, sent: servers.length - busy.length, busy };
}

/** The lines of fetches older than a day go; who fetched what and when stays. */
async function forgetOld(db: Db): Promise<void> {
  await db.admin`update admin.host_update_orders set output = null
    where action = 'logs' and output is not null and finished_at < now() - make_interval(hours => ${KEEP_HOURS})`;
}

/** A fetch with each server's state and lines; null when there is none. */
export async function fetchOf(db: Db, id: string) {
  await expireOrders(db);
  await forgetOld(db);
  const [f] = await db.admin<
    { kind: string; requestId: string | null; units: string[]; logFrom: Date; logTo: Date; createdAt: Date }[]
  >`select kind, request_id, units, log_from, log_to, created_at from admin.log_fetches where id = ${id}`;
  if (!f) return null;
  const orders = await db.admin<
    { address: string; host: string; state: string; reason: string | null; output: string | null }[]
  >`
    select o.address, coalesce(p.host, o.address) as host, o.state, o.reason, o.output from admin.host_update_orders o
    left join admin.host_packages p on p.address = o.address where o.fetch_id = ${id} order by 2, 1`;
  const servers: FetchedServer[] = orders.map((o) => {
    const { note, lines } = parseLines(o.output);
    return { address: o.address, host: o.host, state: o.state, note: note ?? o.reason, lines };
  });
  return {
    id,
    kind: f.kind,
    requestId: f.requestId,
    units: f.units,
    from: f.logFrom.toISOString(),
    to: f.logTo.toISOString(),
    createdAt: f.createdAt.toISOString(),
    done: servers.every((s) => !["waiting", "fetched"].includes(s.state)),
    servers,
  };
}

/** The signed-in team member the guard let in. */
function staffOf(req: FastifyRequest) {
  if (!req.staff) throw new AuthError(401, "unauthenticated", "sign in first");
  return req.staff;
}

/** The routes of the fetches: a server's lines, a request's lines on every server, and a fetch's answer. */
export function logFetchRoutes(app: FastifyInstance, db: Db) {
  const audit = (staffId: string, action: string, detail: Record<string, unknown>, ip: string) =>
    db.admin`insert into admin.audit (staff_id, action, detail, ip) values (${staffId}, ${action},
      ${db.admin.json(detail as never)}, ${ip})`;

  app.post("/api/server/logs", { preHandler: guard("serverLogs", "write") }, async (req, reply) => {
    const body = UnitFetch.parse(req.body);
    const server = (await listening(db)).find((s) => s.address === body.address);
    if (!server)
      throw new AuthError(
        409,
        "logs_no_helper",
        "this server's update helper hasn't asked for five minutes: it can't answer",
      );
    const to = new Date();
    const ask = {
      kind: "unit" as const,
      units: body.unit ? [body.unit] : [],
      from: new Date(to.getTime() - body.minutes * 60_000),
      to,
    };
    const fetch = await startFetch(db, staffOf(req).id, ask, [server]);
    if (!fetch.sent) throw new AuthError(409, "logs_busy", "the server has an order open: wait for its answer");
    await audit(
      staffOf(req).id,
      "server_logs_read",
      { fetch: fetch.id, address: body.address, unit: body.unit ?? null, minutes: body.minutes },
      req.ip,
    );
    return reply.code(201).send({ fetch });
  });

  app.post<{ Params: { requestId: string } }>(
    "/api/logs/requests/:requestId/fetch",
    { preHandler: guard("serverLogs", "write") },
    async (req, reply) => {
      const { requestId } = RequestIdParam.parse(req.params);
      const servers = await listening(db);
      if (!servers.length)
        throw new AuthError(409, "logs_no_helper", "no server's update helper asked for five minutes");
      const window = await requestWindow(db, requestId);
      const fetch = await startFetch(
        db,
        staffOf(req).id,
        { kind: "request", requestId, units: [], ...window },
        servers,
      );
      // As with the events' own pages: the request's id is not in the log, only that one was fetched and where.
      await audit(staffOf(req).id, "request_logs_read", { fetch: fetch.id, servers: fetch.sent }, req.ip);
      return reply.code(201).send({ fetch });
    },
  );

  app.get<{ Params: { id: string } }>(
    "/api/logs/fetches/:id",
    { preHandler: guard("serverLogs", "read") },
    async (req, reply) => {
      const fetch = await fetchOf(db, z.uuid().parse(req.params.id));
      return fetch ? { fetch } : reply.code(404).send({ error: "not_found", message: "no such fetch" });
    },
  );
}
