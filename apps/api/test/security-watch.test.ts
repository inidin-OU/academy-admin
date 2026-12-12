// Exercises the security watch (ADR 0013) with in-process HTTP requests.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { runWatch, securityRoutes, type Fetcher, type WatchDeps } from "../src/security-watch.js";
import { connect } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

/*
 * The security watch (ADR 0013) against a stand-in for OSV and nodejs.org: it keeps findings per advisory,
 * package and place, mails new high and critical ones once, and resolves what is no longer there.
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
  const email = `sec${++n}-${Date.now()}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Security ${n}`, roles);
  const origin = config.origin;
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

/** OSV and nodejs.org as the watch reads them: lodash 4.17.20 has one high advisory, everything else none. */
const world =
  (state: { lodash: string; calls: string[] }): Fetcher =>
  async (url, init) => {
    state.calls.push(url);
    const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (url.endsWith("/querybatch")) {
      const { queries } = JSON.parse(String(init?.body)) as {
        queries: { package: { name: string }; version: string }[];
      };
      return reply({
        results: queries.map((q) =>
          q.package.name === "lodash" && q.version === state.lodash && state.lodash === "4.17.20"
            ? { vulns: [{ id: "GHSA-test-1" }] }
            : {},
        ),
      });
    }
    if (url.includes("/vulns/GHSA-test-1"))
      return reply({
        id: "GHSA-test-1",
        summary: "Prototype pollution",
        aliases: ["CVE-2026-0001"],
        database_specific: { severity: "HIGH" },
        affected: [
          {
            package: { ecosystem: "npm", name: "lodash" },
            ranges: [{ events: [{ introduced: "0" }, { fixed: "4.17.21" }] }],
          },
        ],
      });
    if (url.endsWith("/dist/index.json")) return reply([{ version: "v26.13.1", security: true }]);
    return new Response("not here", { status: 404 });
  };

describe("the security watch (ADR 0013)", () => {
  it("finds, mails once, resolves, and shows it to the watching team", async () => {
    await sql`delete from server_inventory`;
    await sql`delete from lab_image_packages`;
    await db.admin`delete from admin.host_packages`;
    await db.admin`delete from admin.security_findings`;
    await db.admin`update admin.security_watch set recipients = '{ops@example.test}', started_at = null, finished_at = null, error = null`;
    const items = (lodash: string) => [
      { kind: "component", ecosystem: "node", name: "node", version: "26.13.1" },
      { kind: "package", ecosystem: "npm", name: "lodash", version: lodash },
    ];
    await sql`select platform.inventory_report('admin', 'web-1', null, ${JSON.stringify(items("4.17.20"))}::text::jsonb)`;
    const state = { lodash: "4.17.20", calls: [] as string[] };
    const mails: { to: string; subject: string; text: string }[] = [];
    const deps: WatchDeps = {
      fetch: world(state),
      send: async (to, subject, text) => void mails.push({ to, subject, text }),
      page: "https://admin.example.test/security",
    };

    const first = await runWatch(db, deps, { force: true });
    expect(first).toMatchObject({ ran: true, counts: { packages: 1, advisories: 1, open: 1, new: 1, mailed: 1 } });
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ to: "ops@example.test", subject: "Security watch: 1 new finding" });
    expect(mails[0]!.text).toContain("[HIGH] npm lodash 4.17.20 on web-1 · admin: GHSA-test-1 (fixed in 4.17.21)");
    // Only package names and versions went out: no place, no host.
    expect(state.calls.every((u) => !u.includes("web-1"))).toBe(true);

    // Not due again within the day; forced, it finds the same and mails nothing new.
    expect(await runWatch(db, deps)).toEqual({ ran: false });
    expect(await runWatch(db, deps, { force: true })).toMatchObject({ counts: { open: 1, new: 0, mailed: 0 } });
    expect(mails).toHaveLength(1);

    // The watching team sees it; content doesn't.
    const support = await member(["support"]);
    const view = (await support.get("/api/security")).json();
    expect(view.findings).toEqual([
      expect.objectContaining({
        package: "lodash",
        version: "4.17.20",
        severity: "high",
        fixed: ["4.17.21"],
        resolvedAt: null,
      }),
    ]);
    expect((await support.put("/api/security/settings", { recipients: [] })).statusCode).toBe(403);
    expect((await (await member(["content"])).get("/api/security")).statusCode).toBe(403);

    // Updated: the next check resolves it.
    state.lodash = "4.17.21";
    await sql`select platform.inventory_report('admin', 'web-1', null, ${JSON.stringify(items("4.17.21"))}::text::jsonb)`;
    expect(await runWatch(db, deps, { force: true })).toMatchObject({ counts: { open: 0, new: 0 } });
    const [row] = await db.admin<{ resolvedAt: Date | null }[]>`select resolved_at from admin.security_findings`;
    expect(row!.resolvedAt).not.toBeNull();

    // An administrator saves the addresses; empty means every administrator.
    const admin = await member(["admin"]);
    const saved = await admin.put("/api/security/settings", { recipients: ["Ops@Example.test", "ops@example.test"] });
    expect(saved.json().watch.recipients).toEqual(["ops@example.test"]);
    expect((await admin.put("/api/security/settings", { recipients: ["not an address"] })).statusCode).toBe(400);
  });

  it("keeps every finding as it was when OSV can't be read, and says so", async () => {
    await db.admin`update admin.security_watch set started_at = null, finished_at = null, error = null`;
    const before = await db.admin`select key, resolved_at from admin.security_findings order by key`;
    const broken: WatchDeps = {
      fetch: async () => new Response("down", { status: 503 }),
      send: async () => undefined,
      page: "https://admin.example.test/security",
    };
    await expect(runWatch(db, broken, { force: true })).rejects.toThrow(/answered 503/);
    expect(await db.admin`select key, resolved_at from admin.security_findings order by key`).toEqual(before);
    const [w] = await db.admin<{ error: string | null }[]>`select error from admin.security_watch`;
    expect(w!.error).toMatch(/answered 503/);
    // The routes take a stand-in too (as the tests' app has none of its own).
    expect(typeof securityRoutes).toBe("function");
  });
});
