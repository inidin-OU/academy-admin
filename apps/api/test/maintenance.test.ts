// Exercises “maintenance windows in the console” with in-process HTTP requests.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { connect } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

/* Operations → Maintenance (the portal's ADR 0284): planning, announcing, locking, testing, ending. */
const config = { ...loadConfig(), logLevel: "silent" as const };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
const origin = config.origin;
let n = 0;
const hours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
  // Windows of earlier runs in this database would overlap the ones planned here.
  await sql`update maintenance_windows set ended_at = now(), ended_by = 'test' where ended_at is null and cancelled_at is null and locked_at is not null`;
  await sql`update maintenance_windows set cancelled_at = now(), cancelled_by = 'test' where ended_at is null and cancelled_at is null`;
});
afterAll(async () => {
  await sql`update maintenance_windows set ended_at = now(), ended_by = 'test' where ended_at is null and cancelled_at is null and (locked_at is not null or (announced_at is not null and starts_at <= now()))`;
  await sql`update maintenance_windows set cancelled_at = now(), cancelled_by = 'test' where ended_at is null and cancelled_at is null`;
  await app.close();
  await end();
});

async function member(roles: Role[]) {
  const email = `m${++n}-${Date.now()}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  const send =
    (method: "POST" | "PUT") =>
    (url: string, payload: object = {}) =>
      app.inject({ method, url, payload, headers: { cookie, origin } });
  return {
    email,
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    post: send("POST"),
    put: send("PUT"),
  };
}

describe("maintenance windows in the console", () => {
  it("plans, announces at least 48 hours ahead (closer only with a reason), moves and cancels", async () => {
    const ops = await member(["operations"]);
    const auditor = await member(["auditor"]);
    const planned = await ops.post("/api/maintenance", {
      startsAt: hours(72),
      plannedEndAt: hours(73.5),
      reason: "Database upgrade",
      publicNote: { de: "Ein großes Update.", en: "A big update." },
    });
    expect(planned.statusCode).toBe(201);
    const id = planned.json().window.id as string;
    expect(planned.json().window).toMatchObject({
      phase: "draft",
      publicNote: { de: "Ein großes Update.", en: "A big update." },
    });
    // Plain text only: it goes to everyone by mail.
    expect(
      (
        await ops.post("/api/maintenance", {
          startsAt: hours(100),
          plannedEndAt: hours(101),
          reason: "x y z",
          publicNote: { en: "see https://example.com" },
        })
      ).statusCode,
    ).toBe(400);
    // No overlap with another window.
    expect(
      (
        await ops.post("/api/maintenance", { startsAt: hours(73), plannedEndAt: hours(74), reason: "Another one" })
      ).json().error,
    ).toBe("maintenance_overlap");
    // Auditors read along, but don't plan.
    expect((await auditor.get("/api/maintenance")).statusCode).toBe(200);
    expect(
      (await auditor.post("/api/maintenance", { startsAt: hours(200), plannedEndAt: hours(201), reason: "Not mine" }))
        .statusCode,
    ).toBe(403);

    expect((await ops.post(`/api/maintenance/${id}/announce`)).json().window.phase).toBe("announced");
    const list = (await ops.get("/api/maintenance")).json();
    expect(list.recipients).toBeGreaterThanOrEqual(0);

    // Moved: everyone told gets a mail about it (changed_at); moved closer than 48 hours it needs a reason.
    const moved = await ops.put(`/api/maintenance/${id}`, {
      startsAt: hours(96),
      plannedEndAt: hours(97),
      reason: "Database upgrade",
      publicNote: {},
    });
    expect(moved.json().window.changedAt).not.toBeNull();
    expect(
      (
        await ops.put(`/api/maintenance/${id}`, {
          startsAt: hours(10),
          plannedEndAt: hours(11),
          reason: "Database upgrade",
          publicNote: {},
        })
      ).json().error,
    ).toBe("maintenance_short_notice");

    const short = (
      await ops.post("/api/maintenance", { startsAt: hours(5), plannedEndAt: hours(6), reason: "Security fix" })
    ).json().window.id as string;
    expect((await ops.post(`/api/maintenance/${short}/announce`)).json().error).toBe("maintenance_short_notice");
    expect(
      (await ops.post(`/api/maintenance/${short}/announce`, { shortNotice: "A security fix that can't wait" })).json()
        .window,
    ).toMatchObject({ phase: "announced", shortNotice: "A security fix that can't wait" });

    expect((await ops.post(`/api/maintenance/${id}/cancel`)).json().window.phase).toBe("cancelled");
    expect((await ops.post(`/api/maintenance/${short}/cancel`)).json().window.phase).toBe("cancelled");
    // Operations may plan, but not lock: that is the platform administrators'.
    expect(
      (await ops.post("/api/maintenance/lock-now", { plannedEndAt: hours(1), reason: "Emergency" })).statusCode,
    ).toBe(403);
  });

  it("locks now, lets test accounts in, moves the end and ends the lock, for administrators right after a second step", async () => {
    const admin = await member(["admin"]);
    const locked = await admin.post("/api/maintenance/lock-now", {
      plannedEndAt: hours(1),
      reason: "The database server is failing",
    });
    expect(locked.statusCode).toBe(201);
    const w = locked.json().window;
    expect(w.phase).toBe("locked");
    expect((await admin.get("/api/maintenance/current")).json().current).toMatchObject({ id: w.id, phase: "locked" });
    expect(
      (await admin.get("/api/attention")).json().items.some((i: { kind: string }) => i.kind === "maintenance_locked"),
    ).toBe(true);
    // Only one lock at a time.
    expect(
      (await admin.post("/api/maintenance/lock-now", { plannedEndAt: hours(2), reason: "Again" })).json().error,
    ).toBe("maintenance_overlap");

    expect(
      (await admin.put(`/api/maintenance/${w.id}/test-accounts`, { emails: ["nobody@nowhere.test"] })).json(),
    ).toMatchObject({ error: "maintenance_unknown_accounts", missing: ["nobody@nowhere.test"] });
    const [acc] = await sql<
      { id: string; email: string }[]
    >`insert into accounts (email, name) values (${`tester-${Date.now()}@example.test`}, 'Tester') returning id, email`;
    const testing = await admin.put(`/api/maintenance/${w.id}/test-accounts`, { emails: [acc!.email] });
    expect(testing.json().window).toMatchObject({ phase: "testing", testAccounts: [acc!.email] });

    const later = hours(3);
    expect(
      (await admin.put(`/api/maintenance/${w.id}/end-time`, { plannedEndAt: later })).json().window.plannedEndAt,
    ).toBe(later);
    const ended = await admin.post(`/api/maintenance/${w.id}/end`);
    expect(ended.json().window.phase).toBe("ended");
    expect((await admin.get("/api/maintenance/current")).json().current).toBeNull();
    const [logged] = await sql<
      { n: number }[]
    >`select count(*)::int as n from admin.audit where action in ('maintenance_locked', 'maintenance_test_accounts', 'maintenance_ended') and detail->>'id' = ${w.id}`;
    expect(logged!.n).toBe(3);
  });

  it("needs a fresh second step to lock", async () => {
    const admin = await member(["admin"]);
    await sql`update admin.sessions set second_step_at = now() - interval '1 hour' where staff_id = (select id from admin.staff where email = ${admin.email})`;
    expect(
      (await admin.post("/api/maintenance/lock-now", { plannedEndAt: hours(1), reason: "Emergency" })).json().error,
    ).toBe("fresh_step_required");
  });

  it("lists the live sessions of each window, not only the earliest's, and counts one marked live as not quiet", async () => {
    const ops = await member(["operations"]);
    const tag = `maint-live-${Date.now()}`;
    await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
    const [t] = await sql<{ id: string }[]>`insert into tenants (slug, name) values (${tag}, 'Live org') returning id`;
    const [host] = await sql<
      { id: string }[]
    >`insert into users (tenant_id, email, name, roles) values (${t!.id}, ${`host@${tag}.test`}, 'Hosta', '{trainer}') returning id`;
    const session = async (title: string, startsInHours: number, status = "scheduled") =>
      (
        await sql<{ id: string }[]>`
      insert into live_sessions (tenant_id, title, scheduled_start, duration_minutes, host_id, status)
      values (${t!.id}, ${title}, ${hours(startsInHours)}, 60, ${host!.id}, ${status}) returning id`
      )[0]!.id;
    try {
      const first = (
        await ops.post("/api/maintenance", { startsAt: hours(300), plannedEndAt: hours(302), reason: "First window" })
      ).json().window.id as string;
      const second = (
        await ops.post("/api/maintenance", { startsAt: hours(400), plannedEndAt: hours(402), reason: "Second window" })
      ).json().window.id as string;
      const inFirst = await session("In the first", 300.5);
      const inSecond = await session("In the second", 401);
      await session("Between them", 350);
      const windows = (await ops.get("/api/maintenance")).json().windows as {
        id: string;
        affected: { id: string; title: string; host: string }[];
      }[];
      expect(windows.find((w) => w.id === first)!.affected.map((a) => a.id)).toEqual([inFirst]);
      expect(windows.find((w) => w.id === second)!.affected.map((a) => a.id)).toEqual([inSecond]);
      expect(windows.find((w) => w.id === second)!.affected[0]).toMatchObject({
        title: "In the second",
        host: "Hosta",
      });

      // A session marked live keeps the portal from quiet, as factory steps, lab sessions and jobs do.
      const before = (await ops.get("/api/maintenance")).json().status;
      const running = await session("Running now", -0.5, "live");
      const status = (await ops.get("/api/maintenance")).json().status;
      expect(status.liveSessions).toBe(before.liveSessions + 1);
      expect(status.quiet).toBe(false);
      await sql`update live_sessions set status = 'ended', ended_at = now() where id = ${running}`;
      expect((await ops.get("/api/maintenance")).json().status.liveSessions).toBe(before.liveSessions);

      for (const id of [first, second]) await ops.post(`/api/maintenance/${id}/cancel`);
    } finally {
      await sql`delete from live_sessions where tenant_id = ${t!.id}`;
      await sql`delete from users where tenant_id = ${t!.id}`;
      await sql`delete from tenants where id = ${t!.id}`;
    }
  });

  it("switches the deploy rule for administrators only, and lists what waits", async () => {
    const ops = await member(["operations"]);
    const admin = await member(["admin"]);
    expect((await ops.put("/api/maintenance/deploy-gate", { on: true })).statusCode).toBe(403);
    expect((await admin.put("/api/maintenance/deploy-gate", { on: true })).json()).toEqual({ deployGate: true });
    await sql`insert into portal_deploys (commit, subject) values (${"a".repeat(40)}, 'Better search (#1)')`;
    const list = (await ops.get("/api/maintenance")).json();
    expect(list.deployGate).toBe(true);
    expect(list.waitingDeploys.some((d: { commit: string }) => d.commit === "a".repeat(40))).toBe(true);
    // What waits is the deploy script's to write, not the console's.
    await expect(db.core`update portal_deploys set status = 'deployed', deployed_at = now()`).rejects.toMatchObject({
      code: "42501",
    });
    expect((await admin.put("/api/maintenance/deploy-gate", { on: false })).json()).toEqual({ deployGate: false });
    await sql`delete from portal_deploys`;
  });

  it("keeps no zone of the mails: each mail names its recipient's own (ADR 0021, addendum Z7)", async () => {
    const ops = await member(["operations"]);
    // No such route: the address reads as a window's id, which it is not.
    expect((await ops.put("/api/maintenance/time-zone", { timeZone: "UTC" })).statusCode).toBe(400);
    expect((await ops.get("/api/maintenance")).json()).not.toHaveProperty("timeZone");
  });
});
