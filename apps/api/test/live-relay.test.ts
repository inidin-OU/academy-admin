// Exercises the live relay's nodes (ADR 0010) with in-process HTTP requests.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { connect } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

/**
 * The live relay's nodes on the Live page (the console's ADR 0010): every node with how fresh its report is and its
 * sessions from the portal's relay_sessions, and the switch only the console turns.
 */
const config = { ...loadConfig(), logLevel: "silent" as const };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
const origin = config.origin;
let n = 0;

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
  await sql`delete from relay_sessions`;
  await sql`delete from relay_nodes`;
});
afterAll(async () => {
  await sql`delete from relay_sessions`;
  await sql`delete from relay_nodes`;
  await app.close();
  await end();
});

async function member(roles: Role[]) {
  const email = `relay${++n}-${Date.now()}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Relay ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    put: (url: string, payload: object) => app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
  };
}

describe("the live relay's nodes (ADR 0010)", () => {
  it("lists every node with its report's age and its sessions, never who", async () => {
    expect(
      (
        await sql<
          { s: string }[]
        >`select n.nspname as s from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relname = 'relay_nodes'`
      )[0]!.s,
    ).toBe("platform");
    const [main] = await sql<{ id: string }[]>`
      insert into relay_nodes (name, region, public_url, capacity, public_key, version, active_sessions, last_seen_at)
      values ('main', 'eu-par', 'wss://relay.example.test', 50, ${"k".repeat(43)}, '1.2.0', 1, now() - interval '5 seconds') returning id`;
    await sql`
      insert into relay_nodes (name, region, public_url, capacity, public_key, last_seen_at)
      values ('old', 'eu-ams', 'wss://relay2.example.test', 20, ${"l".repeat(43)}, now() - interval '2 hours')`;
    const [tenant] = await sql<{ id: string; name: string }[]>`select id, name from tenants limit 1`;
    const session = (
      connected: string | null,
      ended: string | null,
      seconds: number | null,
      reason: string | null,
    ) => sql`
      insert into relay_sessions (id, node_id, tenant_id, user_id, provider, mode, upstream_host, connect_by, max_seconds,
        created_at, connected_at, ended_at, seconds, end_reason)
      values (gen_random_uuid(), ${main!.id}, ${tenant?.id ?? null}, gen_random_uuid(), 'openai', 'live_conversation', 'api.openai.com',
        now() + interval '1 minute', 600, now() - interval '1 hour', ${connected}, ${ended}, ${seconds}, ${reason})`;
    await session(new Date().toISOString(), null, null, null);
    await session(new Date().toISOString(), new Date().toISOString(), 300, "client_closed");
    await session(new Date().toISOString(), new Date().toISOString(), 60, "provider_failed");

    const auditor = await member(["auditor"]);
    const res = await auditor.get("/api/live/relay-nodes");
    expect(res.statusCode).toBe(200);
    const { nodes, freshSeconds } = res.json();
    expect(freshSeconds).toBe(45);
    expect(nodes.map((x: { name: string; fresh: boolean; enabled: boolean }) => [x.name, x.fresh, x.enabled])).toEqual([
      ["main", true, true],
      ["old", false, true],
    ]);
    expect(nodes[0]).toMatchObject({ region: "eu-par", version: "1.2.0", activeSessions: 1, capacity: 50 });
    expect(nodes[0].sessions).toEqual({ open: 1, day: 3, dayMinutes: 6, dayFailed: 1 });
    expect(nodes[1].sessions).toEqual({ open: 0, day: 0, dayMinutes: 0, dayFailed: 0 });
    expect(nodes[1].reportAgeSeconds).toBeGreaterThanOrEqual(7190);

    const list = await auditor.get(`/api/live/relay-nodes/${main!.id}/sessions`);
    expect(list.statusCode).toBe(200);
    const sessions = list.json().sessions;
    expect(sessions).toHaveLength(3);
    expect(Object.keys(sessions[0]).sort()).toEqual(
      ["connectedAt", "createdAt", "endReason", "endedAt", "id", "mode", "organisation", "provider", "seconds"].sort(),
    );
    expect(sessions[0].organisation).toBe(tenant?.name ?? null);
    // The auditor reads, never switches.
    expect((await auditor.put(`/api/live/relay-nodes/${main!.id}/enabled`, { enabled: false })).statusCode).toBe(403);
  });

  it("is switched off and on by operations, into the console's log; the node's report stays", async () => {
    const ops = await member(["operations"]);
    const [main] = await sql<{ id: string }[]>`select id from relay_nodes where name = 'main'`;
    const off = await ops.put(`/api/live/relay-nodes/${main!.id}/enabled`, { enabled: false });
    expect(off.statusCode).toBe(200);
    expect(off.json().node).toMatchObject({ name: "main", enabled: false, version: "1.2.0" });
    const [row] = await sql<{ enabled: boolean }[]>`select enabled from relay_nodes where id = ${main!.id}`;
    expect(row!.enabled).toBe(false);
    const [log] = await db.admin<{ detail: { name: string; enabled: boolean } }[]>`
      select detail from admin.audit where action = 'relay_node_enabled' order by id desc limit 1`;
    expect(log!.detail).toMatchObject({ name: "main", enabled: false });
    expect((await ops.put(`/api/live/relay-nodes/${main!.id}/enabled`, { enabled: true })).json().node.enabled).toBe(
      true,
    );
    expect((await ops.put(`/api/live/relay-nodes/${crypto.randomUUID()}/enabled`, { enabled: true })).statusCode).toBe(
      404,
    );
    expect((await ops.get(`/api/live/relay-nodes/${crypto.randomUUID()}/sessions`)).statusCode).toBe(404);
  });
});
