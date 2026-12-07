/**
 * The platform's retention plan and the accounting archive (the portal's ADR 0324): the plan with
 * what goes next and the last run, counts only, for the support area's readers; the archive for the
 * accounting role alone, its records only with a stated purpose, which the log keeps; 409
 * portal_outdated while the portal is older than its migration 0371.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";

const config = { ...loadConfig(), logLevel: "silent" as const };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
let n = 0;

const PLAN = [
  ["inactive_accounts", 1, null, 24, "last_sign_in", 30, "erase", "sweep"],
  ["accounting_records", 2, null, 84, "financial_year_end", null, "lock_then_delete", "sweep"],
  ["server_logs", 3, 30, null, "created", null, "delete", "server"],
  ["companion_conversations", 5, null, null, null, null, "with_account", "person"],
] as const;

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
});
afterAll(async () => {
  await sql`delete from accounting_archive`;
  await sql`delete from platform_retention_runs`;
  await sql`delete from platform_retention_plan`;
  await app.close();
  await end();
});
beforeEach(async () => {
  await sql`delete from accounting_archive`;
  await sql`delete from platform_retention_runs`;
  await sql`delete from platform_retention_plan`;
  for (const [kind, position, days, months, from, notice, action, by] of PLAN) {
    await sql`insert into platform_retention_plan (kind, position, period_days, period_months, counted_from, notice_days, action, done_by, basis)
      values (${kind}, ${position}, ${days}, ${months}, ${from}, ${notice}, ${action}, ${by}, ${`Why ${kind} is kept so long.`})`;
  }
});

async function member(roles: Role[]) {
  const email = `r${++n}-${Date.now()}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
  const post = (url: string, payload: object) =>
    app.inject({ method: "POST", url, payload, headers: { origin: config.origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  const [staff] = await db.admin<{ id: string }[]>`select id from admin.staff where email = ${email}`;
  return {
    id: staff!.id,
    get: (url: string, headers: Record<string, string> = {}) =>
      app.inject({ method: "GET", url, headers: { cookie, ...headers } }),
  };
}

const PURPOSE = {
  "x-academy-access-purpose": "legal_duty",
  "x-academy-access-note": encodeURIComponent("Tax audit 2026, invoices of an erased organisation"),
};

describe("the retention plan", () => {
  it("shows each kind with what goes next and the last run, to the support area's readers", async () => {
    await sql`insert into platform_retention_runs (day, started_at, finished_at, counts, forecast) values
      -- fixed clock: yesterday by the database's clock, which the code reads too
      (current_date - 1, now() - interval '1 day', now() - interval '1 day' + interval '5 seconds', ${sql.json({ inactive_accounts: 1, inactive_accounts_notified: 3, accounting_records: 0 })},
       ${sql.json({ inactive_accounts: { dueNow: 0, within30Days: 3, nextAt: "2026-12-11T03:00:00.000Z", notified: 3, toNotify30Days: 2 }, accounting_records: { dueNow: 0, within30Days: 0, nextAt: "2034-01-01T00:00:00.000Z" } })})`;
    await sql`insert into platform_retention_runs (started_at, counts) values (now(), '{}')`; // still running
    await sql`insert into accounting_archive (source, source_id, record, occurred_at, reason) values ('course_feature_orders', ${randomUUID()}, '{"amount_cents": 1690}', now(), 'account_erased')`;
    for (const roles of [["support"], ["operations"], ["auditor"], ["admin"]] as Role[][]) {
      expect((await (await member(roles)).get("/api/privacy/retention")).statusCode, roles.join()).toBe(200);
    }
    for (const roles of [["accounting"], ["content"], ["reviewer"]] as Role[][]) {
      expect((await (await member(roles)).get("/api/privacy/retention")).statusCode, roles.join()).toBe(403);
    }
    const body = (await (await member(["support"])).get("/api/privacy/retention")).json();
    expect(body.plan.map((k: { kind: string }) => k.kind)).toEqual([
      "inactive_accounts",
      "accounting_records",
      "server_logs",
      "companion_conversations",
    ]);
    expect(body.plan[0]).toMatchObject({
      period: { months: 24 },
      countedFrom: "last_sign_in",
      noticeDays: 30,
      action: "erase",
      doneBy: "sweep",
      next: { dueNow: 0, within30Days: 3, notified: 3 },
      lastCount: 1,
    });
    expect(body.plan[2]).toMatchObject({ period: { days: 30 }, doneBy: "server", next: null, lastCount: null });
    expect(body.plan[3]).toMatchObject({ period: null, action: "with_account" });
    expect(body.lastRun).toMatchObject({ scheduled: true, counts: { inactive_accounts: 1 }, failed: [] });
    expect(body.runs).toHaveLength(2);
    expect(body.archive.records).toBe(1);
    // Counts only: nothing of the archive's records.
    expect(JSON.stringify(body)).not.toContain("1690");
  });
});

describe("the accounting archive", () => {
  it("is read by accounting alone, its records only with a purpose, which the log keeps", async () => {
    const id = randomUUID();
    await sql`insert into accounting_archive (source, source_id, tenant_id, organisation, record, occurred_at, reason) values
      ('marketplace_invoices', ${id}, ${randomUUID()}, ${sql.json({ name: "Seller OÜ", vatNumber: "EE123456789" })}, ${sql.json({ number: "S-2026-1", buyer_name: "Bob Buyer", gross_cents: 4490 })},
       '2026-05-01T10:00:00Z', 'organisation_erased'),
      ('course_feature_orders', ${randomUUID()}, null, null, '{"amount_cents": 990}', '2025-03-01T10:00:00Z', 'account_erased')`;
    const accounting = await member(["accounting"]);
    for (const roles of [["admin"], ["auditor"], ["support"], ["operations"]] as Role[][]) {
      const other = await member(roles);
      expect((await other.get("/api/finance/archive/summary")).statusCode, roles.join()).toBe(403);
      expect((await other.get("/api/finance/archive", PURPOSE)).statusCode, roles.join()).toBe(403);
    }
    const summary = (await accounting.get("/api/finance/archive/summary")).json();
    expect(summary.years).toEqual([
      { source: "marketplace_invoices", year: 2026, records: 1, goesAt: expect.stringMatching(/^2033-12-31T22:00:00/) },
      {
        source: "course_feature_orders",
        year: 2025,
        records: 1,
        goesAt: expect.stringMatching(/^2032-12-31T22:00:00/),
      },
    ]);
    const without = await accounting.get("/api/finance/archive");
    expect([without.statusCode, without.json().error]).toEqual([400, "access_purpose_required"]);
    expect((await accounting.get("/api/finance/archive?accessPurpose=legal_duty")).json().error).toBe(
      "personal_data_in_url",
    );
    const all = (await accounting.get("/api/finance/archive", PURPOSE)).json();
    expect(all.records).toHaveLength(2);
    const invoices = (
      await accounting.get("/api/finance/archive?source=marketplace_invoices&year=2026", PURPOSE)
    ).json();
    expect(invoices.records).toEqual([
      expect.objectContaining({
        sourceId: id,
        reason: "organisation_erased",
        organisation: { name: "Seller OÜ", vatNumber: "EE123456789" },
        record: { number: "S-2026-1", buyer_name: "Bob Buyer", gross_cents: 4490 },
      }),
    ]);
    const [logged] = await db.admin<
      { detail: { access: { purpose: string }; found: { records: string[] }; source?: string } }[]
    >`
      select detail from admin.audit where staff_id = ${accounting.id} and action = 'accounting_archive_read' order by at desc, id desc limit 1`;
    expect(logged!.detail).toMatchObject({
      source: "marketplace_invoices",
      year: 2026,
      access: { purpose: "legal_duty" },
      found: { records: [invoices.records[0].id] },
    });
  });

  it("answers portal_outdated while the portal is older than its migration 0371", async () => {
    const support = await member(["support"]);
    const accounting = await member(["accounting"]);
    await sql`alter table platform_retention_plan rename to platform_retention_plan_away`;
    await sql`alter table accounting_archive rename to accounting_archive_away`;
    try {
      const res = await support.get("/api/privacy/retention");
      expect([res.statusCode, res.json().error]).toEqual([409, "portal_outdated"]);
      expect((await accounting.get("/api/finance/archive/summary")).json().error).toBe("portal_outdated");
      expect((await accounting.get("/api/finance/archive", PURPOSE)).json().error).toBe("portal_outdated");
    } finally {
      await sql`alter table platform_retention_plan_away rename to platform_retention_plan`;
      await sql`alter table accounting_archive_away rename to accounting_archive`;
    }
  });
});
