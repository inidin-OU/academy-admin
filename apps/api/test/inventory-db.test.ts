// Exercises the inventory (ADR 0012) with in-process HTTP requests.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { connect } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

/*
 * What is installed where (ADR 0012): each application reports its server's row through its own function, and
 * the tab Server → Installed shows the servers and the lab images' packages to the watching team.
 */
const config = { ...loadConfig(), logLevel: "silent" as const };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
let n = 0;

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
});
afterAll(async () => {
  await app.close();
  await end();
});

async function member(roles: Role[]) {
  const email = `inv${++n}-${Date.now()}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Inventory ${n}`, roles);
  const origin = config.origin;
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return { get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }) };
}

const items = [
  { kind: "component", ecosystem: "node", name: "node", version: "26.13.1" },
  { kind: "package", ecosystem: "npm", name: "fastify", version: "5.6.2" },
];

describe("the inventory (ADR 0012)", () => {
  it("keeps one row per server and application, replaced by the next report, and drops malformed items", async () => {
    await sql`delete from server_inventory`;
    const fn = await sql<{ name: string; secdef: boolean; public: boolean }[]>`
      select p.proname as name, p.prosecdef as secdef, has_function_privilege('public', p.oid, 'execute') as public
      from pg_proc p where p.pronamespace = 'platform'::regnamespace and p.proname like 'inventory_report%' order by 1`;
    expect(fn).toEqual([
      { name: "inventory_report", secdef: true, public: false },
      { name: "inventory_report_portal", secdef: true, public: false },
      { name: "inventory_report_site", secdef: true, public: false },
    ]);
    const bad = [
      ...items,
      { kind: "other", ecosystem: "npm", name: "x", version: "1" },
      { kind: "package", name: "y" },
    ];
    const [first] = await sql<{ n: number }[]>`
      select platform.inventory_report_portal('web-1', 'abcdef1', ${JSON.stringify(bad)}::text::jsonb) as n`;
    expect(first!.n).toBe(2);
    await sql`select platform.inventory_report_portal('web-1', 'abcdef2', ${JSON.stringify(items.slice(0, 1))}::text::jsonb)`;
    await sql`select platform.inventory_report_site('web-1', null, ${JSON.stringify(items)}::text::jsonb)`;
    const rows = await sql<{ host: string; app: string; releaseCommit: string | null; items: unknown[] }[]>`
      select host, app, release_commit, items from server_inventory order by app`;
    expect(rows).toEqual([
      { host: "web-1", app: "portal", releaseCommit: "abcdef2", items: items.slice(0, 1) },
      { host: "web-1", app: "site", releaseCommit: null, items },
    ]);
    // Not an array: refused, the row stays.
    await expect(sql`select platform.inventory_report_portal('web-1', null, '{}'::jsonb)`).rejects.toThrow(/array/);
    // The core role can't write another application's row.
    await expect(db.core`select platform.inventory_report_portal('web-1', null, '[]'::jsonb)`).rejects.toMatchObject({
      code: "42501",
    });
  });

  it("shows the servers to the watching team, and no one else", async () => {
    await sql`delete from server_inventory`;
    await sql`select platform.inventory_report('admin', 'web-1', 'abcdef1', ${JSON.stringify(items)}::text::jsonb)`;
    const support = await member(["support"]);
    const body = (await support.get("/api/server/inventory")).json();
    expect(body.servers).toEqual([
      { host: "web-1", app: "admin", commit: "abcdef1", recordedAt: expect.any(String), items },
    ]);
    expect(body.labs).toEqual(expect.any(Array));
    const content = await member(["content"]);
    expect((await content.get("/api/server/inventory")).statusCode).toBe(403);
  });
});
