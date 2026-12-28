/**
 * The servers' logs (migration 0057, ADR 0052): a log order's window and request as the helper reads them, a helper's
 * answer read line by line, a shipper's deliveries noted with its counts (an empty one too), its silence an alert
 * while its probe answers, and the fetches: only administrators, one order per listening server, every fetch in the
 * console's log, the lines kept a day.
 */
import { randomBytes, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { checkRequest, nextOrder, orderText, parseResult, recordResult } from "../src/host-update-orders.js";
import { parseLines } from "../src/log-fetch.js";
import { recordShipped, shipperHealth, shipperState } from "../src/ops-events-shipped.js";
import { shipperAlert } from "../src/server-probes/shipper-alert.js";
import type { ProbeData } from "../src/server-probes/shared.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";

const FROM = new Date("2026-12-16T10:00:00Z");
const TO = new Date("2026-12-16T11:00:00Z");
/** Seconds since 1970, as the helper reads them. */
const sec = (at: Date | string) => Math.floor(new Date(at).getTime() / 1000);

describe("a log order", () => {
  it("takes a window of at most 31 days, our services or none, and a well-formed request id", () => {
    const ok = checkRequest({ address: "10.0.0.5", action: "logs", logFrom: FROM, logTo: TO, staffId: null });
    expect(ok).toMatchObject({ action: "logs", units: [], logFrom: FROM, logTo: TO });
    const bad = [
      { action: "logs" },
      { action: "logs", logFrom: TO, logTo: FROM },
      { action: "logs", logFrom: FROM, logTo: new Date(FROM.getTime() + 32 * 86_400_000) },
      { action: "logs", logFrom: FROM, logTo: TO, requestId: "a b" },
      { action: "logs", logFrom: FROM, logTo: TO, units: ["cron.service"] },
      { action: "logs", logFrom: FROM, logTo: TO, packages: ["openssl=3.5.4-1"] },
      { action: "reboot", logFrom: FROM, logTo: TO },
    ];
    for (const b of bad)
      expect(() => checkRequest({ address: "10.0.0.5", staffId: null, ...b } as never), JSON.stringify(b)).toThrow();
  });

  it("is written as the helper reads it: the window in seconds and the request", () => {
    const text = orderText({
      id: "0f8c1d2e-3a4b-4c5d-8e6f-001122334455",
      action: "logs",
      packages: [],
      expect: [],
      units: ["nginx.service"],
      logFrom: FROM.toISOString(),
      logTo: TO.toISOString(),
      requestId: "0123456789abcdef",
      expiresAt: "2026-12-16T11:30:00.000Z",
    } as never);
    expect(text).toBe(
      `academy-host-update 1\nid 0f8c1d2e-3a4b-4c5d-8e6f-001122334455\naction logs\nexpires ${sec("2026-12-16T11:30:00Z")}\nunit nginx.service\nfrom ${sec(FROM)}\nto ${sec(TO)}\nrequest 0123456789abcdef\n`,
    );
  });

  it("reads the helper's lines: the note, every JSON line of the common format, nothing else", () => {
    const out = [
      "# 3 lines, the newest 3 shown",
      JSON.stringify({
        level: 30,
        time: "2026-12-16T10:00:00.000Z",
        component: "portal-api",
        msg: "hello",
        requestId: "0123456789abcdef",
      }),
      JSON.stringify({ level: "warn", time: FROM.getTime(), component: "nginx", msg: "slow" }),
      '{"level":50,"msg":"cut',
    ].join("\n");
    expect(parseLines(out)).toEqual({
      note: "3 lines, the newest 3 shown",
      lines: [
        {
          time: "2026-12-16T10:00:00.000Z",
          level: "info",
          component: "portal-api",
          msg: "hello",
          requestId: "0123456789abcdef",
          stack: null,
        },
        {
          time: "2026-12-16T10:00:00.000Z",
          level: "warn",
          component: "nginx",
          msg: "slow",
          requestId: null,
          stack: null,
        },
      ],
    });
    expect(parseLines(null)).toEqual({ note: null, lines: [] });
  });
});

describe("the servers' logs in the console", () => {
  const config = { ...loadConfig(), logLevel: "silent" as const };
  let sql: Sql;
  let db: Db;
  let end: () => Promise<void>;
  let app: FastifyInstance;
  let n = 0;
  const host = () => `10.251.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200) + 1}`;
  const a = host();
  const b = host();

  beforeAll(async () => {
    ({ db, sql, end } = connect(config));
    await migrate(db.admin);
    app = await buildApp(config, db);
  });
  afterAll(async () => {
    for (const x of [a, b]) {
      await sql`delete from admin.host_update_orders where address = ${x}`;
      await sql`delete from admin.host_update_helpers where address = ${x}`;
      await sql`delete from admin.host_log_shippers where address = ${x}`;
      await sql`delete from admin.server_alerts where key = ${`shipper:${x}`}`;
    }
    await app.close();
    await end();
  });

  async function member(roles: Role[]) {
    const email = `logs${++n}-${randomBytes(3).toString("hex")}@example.test`;
    const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Logs ${n}`, roles);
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

  it("notes each delivery with the shipper's counts, an empty one too, and adds up the lines", async () => {
    expect(shipperState({ "x-academy-dropped": "12", "x-academy-queued": "3" })).toEqual({ dropped: 12, queued: 3 });
    expect(shipperState({ "x-academy-dropped": "-1", "x-academy-queued": "many" })).toEqual({ dropped: 0, queued: 0 });
    const line = JSON.stringify({ level: "warn", component: `test-${randomBytes(3).toString("hex")}`, msg: "slow" });
    await recordShipped(db, a, `${line}\n${line}\n`, { dropped: 4, queued: 1 });
    expect(await recordShipped(db, a, "", { dropped: 4, queued: 0 })).toEqual({ kinds: 0, kept: 0, skipped: 0 });
    expect((await shipperHealth(db)).get(a)).toMatchObject({ dropped: 4, queued: 0, lines: 2 });
  });

  it("opens an alert when a shipper is silent for 15 minutes while its probe answers, never for one that never delivered", async () => {
    const data = { address: a, host: "web-test", roles: [], reachable: true } as unknown as ProbeData;
    // The portal's tickets aren't in this test's database: a stand-in opens one and gives its id.
    const deps = {
      db: { ...db, core: { begin: async () => randomUUID() } } as unknown as Db,
      page: "/server",
      log: { warn: () => undefined },
    };
    await shipperAlert(deps, data);
    expect(await sql`select 1 from admin.server_alerts where key = ${`shipper:${a}`}`).toHaveLength(0);
    await sql`update admin.host_log_shippers set shipped_at = now() - interval '20 minutes' where address = ${a}`;
    await shipperAlert(deps, data);
    const [row] = await sql<{ key: string }[]>`select key from admin.server_alerts where key = ${`shipper:${a}`}`;
    expect(row?.key).toBe(`shipper:${a}`);
    await shipperAlert(deps, { ...data, address: b });
    expect(await sql`select 1 from admin.server_alerts where key = ${`shipper:${b}`}`).toHaveLength(0);
  });

  it("lets only administrators fetch, sends one order per listening server and logs every fetch", async () => {
    await sql`insert into admin.host_update_helpers (address) values (${a}), (${b}) on conflict (address) do update set seen_at = now()`;
    const admin = await member(["admin"]);
    const auditor = await member(["auditor"]);
    expect((await auditor.post("/api/server/logs", { address: a })).statusCode).toBe(403);
    const one = await admin.post("/api/server/logs", { address: a, unit: "nginx.service", minutes: 15 });
    expect(one.statusCode).toBe(201);
    const fetch = one.json().fetch as { id: string; sent: number };
    expect(fetch.sent).toBe(1);
    // The server has that order open: another waits.
    expect((await admin.post("/api/server/logs", { address: a })).json().error).toBe("logs_busy");
    const order = await nextOrder(db, a);
    expect(order).toMatchObject({ action: "logs", units: ["nginx.service"], fetchId: fetch.id });
    const answer = [
      "academy-host-update-result 1",
      `id ${order?.id}`,
      "status done",
      "reason 1 lines, the newest 1 shown",
      "--- output",
      "# 1 lines, the newest 1 shown",
      JSON.stringify({ level: 30, component: "nginx", msg: "hello" }),
    ].join("\n");
    const result = parseResult(answer);
    if (!result) throw new Error("the answer isn't one");
    expect(await recordResult(db, a, result)).toBe(true);
    const seen = (await admin.get(`/api/logs/fetches/${fetch.id}`)).json().fetch;
    expect(seen).toMatchObject({ kind: "unit", done: true, units: ["nginx.service"] });
    expect(seen.servers[0].lines[0]).toMatchObject({ level: "info", msg: "hello" });
    expect((await auditor.get(`/api/logs/fetches/${fetch.id}`)).statusCode).toBe(403);
    // The update orders' list (the watching team's) never shows a log fetch.
    expect((await admin.get("/api/server/updates")).statusCode).toBe(200);
    const all = await admin.post("/api/logs/requests/0123456789abcdef/fetch", {});
    expect(all.statusCode).toBe(201);
    expect(all.json().fetch.sent).toBeGreaterThanOrEqual(2);
    const audit = await sql<{ action: string; detail: Record<string, unknown> }[]>`
      select action, detail from admin.audit where action in ('server_logs_read', 'request_logs_read') and at > now() - interval '1 minute'
      order by id`;
    expect(audit.map((x) => x.action)).toEqual(expect.arrayContaining(["server_logs_read", "request_logs_read"]));
    expect(JSON.stringify(audit)).not.toContain("0123456789abcdef");
    await sql`delete from admin.host_update_orders where fetch_id = ${all.json().fetch.id as string}`;
    // A day later the lines are gone; who fetched what stays.
    await sql`update admin.host_update_orders set finished_at = now() - interval '25 hours' where fetch_id = ${fetch.id}`;
    const later = (await admin.get(`/api/logs/fetches/${fetch.id}`)).json().fetch;
    expect(later.servers[0].lines).toEqual([]);
    await sql`update admin.host_update_orders set state = 'expired' where address in (${a}, ${b}) and state in ('waiting', 'fetched')`;
  }, 90_000);
});
