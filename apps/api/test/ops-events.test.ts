/**
 * Logs → Errors and events (migration 0054, ADR 0049): the store's report function counts a kind and keeps its last
 * samples, a server's shipment is named by its address, the console's own errors and the website's (migration 0056)
 * reach the store, and only admins and auditors read (only admins change a kind's state), every reading logged.
 */
import { randomBytes, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { eventOf } from "../src/log-redaction.js";
import { grouped, shippedEvents } from "../src/ops-events-ingest.js";
import { ConsoleEvents } from "../src/ops-events-recorder.js";
import { recordShipped } from "../src/ops-events-shipped.js";
import { listKinds, reportEvents } from "../src/ops-events-store.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";

describe("a server's shipment", () => {
  it("reads lines of the common format, skips what isn't one, and counts a burst once", () => {
    const line = {
      level: 50,
      time: Date.now(),
      component: "portal-cron",
      msg: "backup failed after 3 tries",
      code: "E_DISK",
    };
    const body = [
      JSON.stringify(line),
      JSON.stringify({ ...line, msg: "backup failed after 4 tries" }),
      JSON.stringify({ level: 30, msg: "fine" }),
      "not json",
      "[1,2]",
    ].join("\n");
    const shipped = shippedEvents(body, "db-1");
    expect(shipped?.skipped).toBe(3);
    expect(shipped?.events).toHaveLength(1);
    expect(shipped?.events[0]).toMatchObject({ component: "portal-cron", count: 2, host: "db-1", level: "error" });
    expect(shippedEvents("x".repeat(300 * 1024), "db-1")).toBeNull();
    expect(shippedEvents(Array.from({ length: 501 }, () => "{}").join("\n"), "db-1")).toBeNull();
  });

  it("redacts what a line carries, again", () => {
    const shipped = shippedEvents(
      JSON.stringify({ level: "fatal", msg: "login failed for a@b.example token=abc123" }),
      "web-1",
    );
    expect(shipped?.events[0]?.msg).not.toContain("a@b.example");
    expect(shipped?.events[0]?.msg).not.toContain("abc123");
    expect(shipped?.events[0]?.component).toBe("unknown");
  });
});

describe("the store of errors and events", () => {
  const config = { ...loadConfig(), logLevel: "silent" as const };
  let sql: Sql;
  let db: Db;
  let end: () => Promise<void>;
  let app: FastifyInstance;
  let n = 0;
  const component = `test-${randomBytes(4).toString("hex")}`;
  const address = `10.250.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200) + 1}`;

  beforeAll(async () => {
    ({ db, sql, end } = connect(config));
    await migrate(db.admin);
    app = await buildApp(config, db);
  });
  afterAll(async () => {
    await sql`delete from platform.ops_events where component like ${`${component}%`} or component = 'console-web'`;
    await sql`delete from admin.host_packages where address = ${address}`;
    await app.close();
    await end();
  });

  async function member(roles: Role[]) {
    const email = `events${++n}-${randomBytes(3).toString("hex")}@example.test`;
    const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Watcher ${n}`, roles);
    const origin = config.origin;
    const post = (url: string, payload: object, cookie = "") =>
      app.inject({ method: "POST", url, payload, headers: { origin, ...(cookie ? { cookie } : {}) } });
    const login = (await post("/api/auth/login", { email, password: startPassword })).json();
    const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
    const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
    const cookie = String(done.headers["set-cookie"]).split(";")[0] ?? "";
    return {
      get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
      post: (url: string, payload: object) => post(url, payload, cookie),
    };
  }

  const event = (c: string, msg: string, extra: Record<string, unknown> = {}) =>
    eventOf({ component: c, level: "error", msg, host: "web-1", ...extra });

  it("counts a kind, keeps its organisations and makes a resolved kind new again", async () => {
    const c = `${component}-a`;
    const tenant = randomUUID();
    const requestId = randomBytes(16).toString("hex");
    const burst = [event(c, "boom 1"), event(c, "boom 2", { tenant }), event(c, "boom 3", { tenant, requestId })];
    expect(await reportEvents(db.admin, grouped(burst))).toBe(1);
    const page = await listKinds(db.admin, { days: 1, component: c, limit: 10 });
    expect(page.kinds).toHaveLength(1);
    expect(page.kinds[0]).toMatchObject({ count: 3, tenants: 1, state: "new" });
    const byRequest = await listKinds(db.admin, { days: 1, requestId, limit: 10 });
    expect(byRequest.kinds.map((k) => k.component)).toEqual([c]);
    await sql`update platform.ops_events set state = 'resolved' where component = ${c}`;
    await reportEvents(db.admin, grouped([event(c, "boom 4")]));
    const [row] = await sql<{ state: string; count: string }[]>`
      select state, count::text from platform.ops_events where component = ${c}`;
    expect(row).toEqual({ state: "new", count: "4" });
  });

  it("drops a report that doesn't fit, and keeps the rest", async () => {
    const good = grouped([event(`${component}-b`, "fine")]);
    const bad = { ...good[0], fingerprint: "nope" };
    expect(await reportEvents(db.admin, [...good, bad as never])).toBe(1);
  });

  it("takes the website's own components only, through its own function (migration 0056)", async () => {
    const report = (events: object[]) =>
      sql<{ kept: number }[]>`select platform.ops_event_report_site(${JSON.stringify(events)}::text::jsonb) as kept`;
    const msg = `site failure ${randomBytes(4).toString("hex")}`;
    const site = grouped([event("site-server", msg)]);
    expect((await report(site))[0]?.kept).toBe(1);
    // One entry of another component: nothing of the batch.
    const mixed = grouped([event("site-web", msg), event("portal-api", msg)]);
    expect((await report(mixed))[0]?.kept).toBe(0);
    const [fn] = await sql<{ secdef: boolean; public: boolean }[]>`
      select p.prosecdef as secdef, has_function_privilege('public', p.oid, 'execute') as public
      from pg_proc p where p.oid = 'platform.ops_event_report_site(jsonb)'::regprocedure`;
    expect(fn).toEqual({ secdef: true, public: false });
    await sql`delete from platform.ops_events where component = 'site-server' and msg = ${msg}`;
  });

  it("names a shipment's server as the console knows its address", async () => {
    await sql`insert into admin.host_packages (address, host, roles, packages, components, updates, reported_at)
      values (${address}, 'db-test-1', '{}', '[]', '[]', '[]', now())`;
    const line = JSON.stringify({ level: "warn", component: `${component}-c`, msg: "disk at 91%" });
    expect(await recordShipped(db, address, line)).toEqual({ kinds: 1, kept: 1, skipped: 0 });
    const [row] = await sql<
      { host: string }[]
    >`select host from platform.ops_events where component = ${`${component}-c`}`;
    expect(row?.host).toBe("db-test-1");
  });

  it("writes the console's own errors in batches", async () => {
    const events = new ConsoleEvents(db.admin);
    const c = `${component}-d`;
    events.record(event(c, "own failure"));
    events.record(event(c, "own failure"));
    await events.stop();
    const [row] = await sql<{ count: string }[]>`select count::text from platform.ops_events where component = ${c}`;
    expect(row?.count).toBe("2");
  });

  it("lets admins and auditors read, only admins change the state, and logs the reading", async () => {
    const c = `${component}-e`;
    await reportEvents(db.admin, grouped([event(c, "seen", { tenant: randomUUID() })]));
    const [kind] = await sql<
      { fingerprint: string }[]
    >`select fingerprint from platform.ops_events where component = ${c}`;
    const fp = kind?.fingerprint ?? "";
    const admin = await member(["admin"]);
    const auditor = await member(["auditor"]);
    const ops = await member(["operations"]);
    expect((await ops.get("/api/logs/events")).statusCode).toBe(403);
    const list = await auditor.get(`/api/logs/events?days=1&component=${c}`);
    expect(list.statusCode).toBe(200);
    expect(list.headers["x-request-id"]).toBeTruthy();
    expect(list.json().kinds).toHaveLength(1);
    const seen = (await auditor.get(`/api/logs/events/${fp}`)).json().kind;
    expect(seen.tenants[0]).not.toHaveProperty("name");
    expect((await admin.get(`/api/logs/events/${fp}`)).json().kind.tenants[0]).toHaveProperty("name");
    expect((await auditor.post(`/api/logs/events/${fp}/state`, { state: "known" })).statusCode).toBe(403);
    expect((await admin.post(`/api/logs/events/${fp}/state`, { state: "known" })).json()).toEqual({
      fingerprint: fp,
      state: "known",
    });
    expect((await admin.get("/api/logs/events/requests/short")).statusCode).toBe(400);
    const reads = await sql<{ n: number }[]>`
      select count(*)::int as n from admin.audit where action = 'ops_events_read' and at > now() - interval '1 minute'`;
    expect(reads[0]?.n).toBeGreaterThanOrEqual(3);
  }, 90_000);

  it("takes a browser error of the console's pages from any team member", async () => {
    const support = await member(["support"]);
    const res = await support.post("/api/logs/events/client", {
      message: "x is undefined",
      page: "/logs/events",
      agent: "Firefox 133 (Windows)",
      stack: "TypeError\n    at f (https://admin.example/_next/a.js:1:2)",
    });
    expect(res.statusCode).toBe(204);
    const [row] = await sql<{ msg: string; stack: string | null }[]>`
      select msg, stack from platform.ops_events where component = 'console-web' order by last_seen desc limit 1`;
    expect(row?.msg).toBe("/logs/events: x is undefined");
    expect(row?.stack?.split("\n")[0]).toBe("browser: Firefox 133 (Windows)");
    const odd = await support.post("/api/logs/events/client", { message: "x", page: "/a", agent: "<script>" });
    expect(odd.statusCode).toBe(400);
  }, 60_000);
});
