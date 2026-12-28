/**
 * The alarm on the platform's errors (migration 0058, ADR 0053): a new kind of error raises one alert, a kind far
 * above its baseline in a window raises one, the alerts go to one platform ticket while it is open, show on the kind's
 * page and in the console's log, and the settings are the admins' to change. A job's links answer for any id.
 */
import { randomBytes, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { eventOf } from "../src/log-redaction.js";
import { opsEventAlarmRound } from "../src/ops-event-alarm.js";
import {
  alarmState,
  countWindows,
  isSpike,
  raiseNewKinds,
  raiseSpike,
  WARMUP_WINDOWS,
  type AlarmSettings,
  type Counted,
} from "../src/ops-event-alarm-store.js";
import { grouped } from "../src/ops-events-ingest.js";
import { reportEvents } from "../src/ops-events-store.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";

const PAGE = "https://admin.example.test/server";
const SETTINGS: AlarmSettings = {
  newKinds: true,
  spikes: true,
  windowMinutes: 15,
  baselineHours: 24,
  factor: 10,
  minCount: 50,
};

describe("isSpike", () => {
  const c = (o: Partial<Counted>): Counted => ({
    fingerprint: "f",
    delta: 100,
    before: 2,
    windows: WARMUP_WINDOWS,
    spans: 1.1,
    since: new Date(),
    ...o,
  });
  it("needs a full window, a warm kind, enough occurrences and the factor over the baseline", () => {
    expect(isSpike(c({}), SETTINGS)).toBe(true);
    expect(isSpike(c({ spans: 3 }), SETTINGS)).toBe(false);
    expect(isSpike(c({ windows: WARMUP_WINDOWS - 1 }), SETTINGS)).toBe(false);
    expect(isSpike(c({ delta: 49, before: 0 }), SETTINGS)).toBe(false);
    expect(isSpike(c({ before: 11 }), SETTINGS)).toBe(false);
    // A quiet kind's baseline counts as one: 50 at once is a spike.
    expect(isSpike(c({ delta: 50, before: 0 }), SETTINGS)).toBe(true);
  });
});

describe("the alarm on the platform's errors", () => {
  const config = { ...loadConfig(), logLevel: "silent" as const };
  let sql: Sql;
  let db: Db;
  let end: () => Promise<void>;
  let app: FastifyInstance;
  let watchedFrom: Date;
  let n = 0;
  const component = `alarm-${randomBytes(4).toString("hex")}`;

  beforeAll(async () => {
    ({ db, sql, end } = connect(config));
    await migrate(db.admin);
    app = await buildApp(config, db);
    watchedFrom = (await alarmState(db.admin))?.watchedFrom ?? new Date();
    // Only kinds of this test count as new: kinds of other suites in the same database stay out.
    await sql`update admin.ops_event_alarm set watched_from = now(), ticket_id = null`;
  });
  afterAll(async () => {
    await sql`delete from platform.ops_events where component like ${`${component}%`}`;
    await sql`update admin.ops_event_alarm set watched_from = ${watchedFrom}, window_minutes = 15, ticket_id = null`;
    await sql`delete from support_tickets where subject like 'Errors: %' and context->>'page' = 'https://admin.example.test/logs/events'`;
    await app.close();
    await end();
  });

  async function member(roles: Role[]) {
    const email = `alarm${++n}-${randomBytes(3).toString("hex")}@example.test`;
    const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Alarm ${n}`, roles);
    const origin = config.origin;
    const send = (method: "POST" | "PUT", url: string, payload: object, cookie = "") =>
      app.inject({ method, url, payload, headers: { origin, ...(cookie ? { cookie } : {}) } });
    const login = (await send("POST", "/api/auth/login", { email, password: startPassword })).json();
    const pw = (
      await send("POST", "/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })
    ).json();
    const done = await send("POST", "/api/auth/enroll", {
      ticket: pw.ticket,
      code: hotp(base32Decode(pw.secret), totpStep()),
    });
    const cookie = String(done.headers["set-cookie"]).split(";")[0] ?? "";
    return {
      get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
      put: (url: string, payload: object) => send("PUT", url, payload, cookie),
    };
  }

  /** Reports one kind of this test; its fingerprint. */
  async function kind(suffix: string, level: "warn" | "error" | "fatal" = "error"): Promise<string> {
    const events = grouped([eventOf({ component: `${component}-${suffix}`, level, msg: `${suffix} failed` })]);
    await reportEvents(db.admin, events);
    const [row] = await sql<{ fingerprint: string }[]>`
      select fingerprint from platform.ops_events where component = ${`${component}-${suffix}`}`;
    return row?.fingerprint ?? "";
  }

  it("raises a new kind of error once, and not a warning", async () => {
    const error = await kind("new");
    const warn = await kind("warned", "warn");
    const from = new Date(Date.now() - 60_000);
    const raised = (await raiseNewKinds(db.admin, from)).map((a) => a.fingerprint);
    expect(raised).toContain(error);
    expect(raised).not.toContain(warn);
    expect((await raiseNewKinds(db.admin, from)).map((a) => a.fingerprint)).not.toContain(error);
  });

  it("counts a kind's window against its baseline and raises a spike once", async () => {
    const fp = await kind("spike", "warn");
    await sql`insert into admin.ops_event_watch (fingerprint, counted, counted_at, baseline, windows)
      values (${fp}, 1, now() - interval '16 minutes', 0.5, 10)
      on conflict (fingerprint) do update set counted = 1, counted_at = now() - interval '16 minutes', baseline = 0.5, windows = 10`;
    await sql`update platform.ops_events set count = count + 100 where fingerprint = ${fp}`;
    const mine = (await countWindows(db.admin, SETTINGS)).find((c) => c.fingerprint === fp);
    expect(mine).toMatchObject({ delta: 100, before: 0.5, windows: 10 });
    expect(mine && isSpike(mine, SETTINGS)).toBe(true);
    const [watch] = await sql<{ baseline: number; windows: number }[]>`
      select baseline, windows from admin.ops_event_watch where fingerprint = ${fp}`;
    expect(watch?.baseline).toBeGreaterThan(0.5);
    expect(watch?.windows).toBe(11);
    if (!mine) return;
    expect(await raiseSpike(db.admin, mine)).toMatchObject({ fingerprint: fp, reason: "spike", count: "100" });
    // The same storm a window later: quiet for six hours.
    expect(await raiseSpike(db.admin, { ...mine, since: new Date() })).toBeNull();
  });

  it("tells the alerts on one ticket while it is open, logs each, and shows them on the kind's page", async () => {
    const first = await kind("ticketed");
    const look = await opsEventAlarmRound(db, PAGE);
    expect(look.ticketId).toBeTruthy();
    const [ticket] = await sql<{ subject: string; queue: string; category: string }[]>`
      select subject, queue, category from support_tickets where id = ${look.ticketId}`;
    expect(ticket).toMatchObject({ queue: "platform", category: "server" });
    expect(ticket?.subject).toMatch(/^Errors: \d+ new kinds?/);
    const second = await kind("noted");
    const again = await opsEventAlarmRound(db, PAGE);
    expect(again.ticketId).toBe(look.ticketId);
    const [messages] = await sql<{ n: number }[]>`
      select count(*)::int as n from support_ticket_messages where ticket_id = ${look.ticketId}`;
    expect(messages?.n).toBe(2);
    const audited = await sql<{ detail: { fingerprint: string } }[]>`
      select detail from admin.audit where action = 'ops_event_alert' and detail->>'fingerprint' = any(${[first, second]})`;
    expect(audited).toHaveLength(2);

    const admin = await member(["admin"]);
    const page = (await admin.get(`/api/logs/events/${first}`)).json();
    expect(page.kind.alerts).toMatchObject([{ reason: "new", ticketId: look.ticketId }]);
    expect(page.kind.jobs).toEqual({});
    const list = (await admin.get("/api/logs/events/alarm?days=1")).json();
    expect(list.alarm).toMatchObject({ newKinds: true, spikes: true, windowMinutes: 15 });
    expect(list.alerts.map((a: { fingerprint: string }) => a.fingerprint)).toEqual(
      expect.arrayContaining([first, second]),
    );
  });

  it("lets admins change the settings within their ranges, and auditors only read", async () => {
    const admin = await member(["admin"]);
    const auditor = await member(["auditor"]);
    expect((await auditor.get("/api/logs/events/alarm")).statusCode).toBe(200);
    expect((await auditor.put("/api/logs/events/alarm", { windowMinutes: 30 })).statusCode).toBe(403);
    expect((await admin.put("/api/logs/events/alarm", { windowMinutes: 1 })).statusCode).toBe(400);
    expect((await admin.put("/api/logs/events/alarm", { windowMinutes: 240, baselineHours: 4 })).statusCode).toBe(400);
    const changed = await admin.put("/api/logs/events/alarm", { windowMinutes: 30 });
    expect(changed.json().alarm).toMatchObject({ windowMinutes: 30, minCount: 50 });
    const [line] = await sql<{ detail: unknown }[]>`
      select detail from admin.audit where action = 'ops_event_alarm_set' order by id desc limit 1`;
    expect(line?.detail).toEqual({ windowMinutes: 30 });
  });

  it("answers a job's links for an id that is no factory or platform job", async () => {
    const admin = await member(["admin"]);
    for (const id of [randomUUID(), "event-abc.123"]) {
      const res = await admin.get(`/api/logs/events/jobs/${id}`);
      expect(res.statusCode).toBe(200);
      expect(res.json().job).toMatchObject({ id, kind: null, topicId: null, requestId: null });
    }
    expect((await admin.get("/api/logs/events/jobs/no%20job")).statusCode).toBe(400);
  });
});
