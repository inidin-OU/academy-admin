/**
 * The closed beta (the portal's beta_codes, its migration 0431, ADR 0401): codes made, listed and
 * deleted (unused only) by operations, read by the auditor, closed to the rest; the switch with the
 * other settings; logged without the note; and portal_outdated while the portal lacks the table.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { ALPHABET, newCode, shownCode } from "../src/beta-codes.js";
import { loadConfig, type Config } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";

let config: Config;
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
let n = 0;

beforeAll(async () => {
  config = { ...loadConfig(), logLevel: "silent" as const };
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  // The plans a code names (the core schema comes without the portal's seed rows; alone, this file
  // runs before the others that make them).
  for (const [key, position] of [
    ["free", 1],
    ["pro", 2],
    ["business", 3],
    ["enterprise", 4],
  ] as const) {
    await sql`insert into pricing_plans (key, position, monthly_cents, learners) values (${key}, ${position}, 0, 0) on conflict do nothing`;
  }
  await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
  app = await buildApp(config, db);
});
afterAll(async () => {
  await sql`delete from beta_codes`;
  await sql`delete from platform_settings where key = 'betaMode'`;
  await sql`delete from organisation_plans where beta`;
  await app.close();
  await end();
});
beforeEach(async () => {
  await sql`delete from beta_codes`;
});

async function member(roles: Role[]) {
  const email = `beta${++n}-${Date.now()}@example.test`;
  const origin = config.origin;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  const [staff] = await db.admin<{ id: string }[]>`select id from admin.staff where email = ${email}`;
  return {
    id: staff!.id,
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    post: (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
    put: (url: string, payload: object) => app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
    del: (url: string) => app.inject({ method: "DELETE", url, headers: { cookie, origin } }),
  };
}
const audit = (staffId: string) => db.admin<{ action: string; detail: Record<string, unknown> }[]>`
  select action, detail from admin.audit where staff_id = ${staffId} and action like 'beta_code%' order by at, id`;

describe("beta codes", { timeout: 60_000 }, () => {
  it("are twelve characters of the table's alphabet, shown as BETA-XXXX-XXXX-XXXX", () => {
    for (let i = 0; i < 50; i++) {
      const code = newCode();
      expect(code).toMatch(/^[2-9A-HJKMNP-TV-Z]{12}$/);
      expect([...code].every((c) => ALPHABET.includes(c))).toBe(true);
    }
    expect(shownCode("K7M2PQRSTV23")).toBe("BETA-K7M2-PQRS-TV23");
  });

  it("are made, listed and deleted by operations, read by the auditor, closed to the rest, logged", async () => {
    const ops = await member(["operations"]);
    const auditor = await member(["auditor"]);
    const support = await member(["support"]);

    expect((await auditor.get("/api/beta-codes")).json()).toMatchObject({
      betaMode: false,
      counts: { open: 0, used: 0, expired: 0 },
      codes: [],
    });
    expect((await support.get("/api/beta-codes")).statusCode).toBe(403);
    expect((await auditor.post("/api/beta-codes", { count: 1 })).statusCode).toBe(403);

    const made = await ops.post("/api/beta-codes", { count: 3, note: "  Request   #12 " });
    expect(made.statusCode, made.body).toBe(201);
    const created = made.json().created as { id: string; code: string }[];
    expect(created).toHaveLength(3);
    for (const c of created)
      expect(c.code).toMatch(/^BETA-[2-9A-HJKMNP-TV-Z]{4}-[2-9A-HJKMNP-TV-Z]{4}-[2-9A-HJKMNP-TV-Z]{4}$/);
    expect(new Set(created.map((c) => c.code)).size).toBe(3);

    const list = (await auditor.get("/api/beta-codes")).json();
    expect(list.counts).toEqual({ open: 3, used: 0, expired: 0 });
    // Each runs out 30 days after it was made (the portal's migration 0481), shown with the list.
    for (const c of list.codes as { validUntil: string; createdAt: string }[])
      expect(Date.parse(c.validUntil) - Date.parse(c.createdAt)).toBeGreaterThan(29 * 86_400_000);
    expect(list.codes.map((c: { note: string }) => c.note)).toEqual(["Request #12", "Request #12", "Request #12"]);
    // Who only reads sees open codes masked (an open code opens an organisation); operations sees them whole.
    for (const c of list.codes as { code: string }[]) expect(c.code).toMatch(/^BETA-••••-••••-[2-9A-HJKMNP-TV-Z]{4}$/);
    expect(((await ops.get("/api/beta-codes")).json().codes as { code: string }[]).map((c) => c.code).sort()).toEqual(
      created.map((c) => c.code).sort(),
    );

    // The portal spends one with an organisation's signup.
    const [tenant] = await sql<{ id: string }[]>`
      insert into tenants (slug, name, region, cell_id) values (${`beta-${Date.now()}`}, 'Beta Org', 'eu', 'local') returning id`;
    const stored = created[0]!.code.replace(/^BETA-|-/g, "");
    await sql`update beta_codes set used_at = now(), used_for = 'organisation', tenant_id = ${tenant!.id} where code = ${stored}`;
    expect((await ops.get("/api/beta-codes")).json().counts).toEqual({ open: 2, used: 1, expired: 0 });
    // One that ran out unused counts apart; it stays listed under open, to be deleted.
    const late = created[1]!.code.replace(/^BETA-|-/g, "");
    await sql`update beta_codes set valid_until = now() - interval '1 day' where code = ${late}`;
    const after = (await ops.get("/api/beta-codes")).json();
    expect(after.counts).toEqual({ open: 1, used: 1, expired: 1 });
    expect(after.codes).toHaveLength(2);
    await sql`update beta_codes set valid_until = now() + interval '30 days' where code = ${late}`;
    const used = (await ops.get("/api/beta-codes?show=used")).json().codes;
    expect(used).toEqual([
      expect.objectContaining({
        id: created[0]!.id,
        code: created[0]!.code,
        usedFor: "organisation",
        organisation: "Beta Org",
      }),
    ]);
    expect((await ops.get("/api/beta-codes?show=all")).json().codes).toHaveLength(3);

    // A used code stays as the record of its registration; an open one goes.
    expect((await ops.del(`/api/beta-codes/${created[0]!.id}`)).statusCode).toBe(404);
    expect((await auditor.del(`/api/beta-codes/${created[1]!.id}`)).statusCode).toBe(403);
    expect((await ops.del(`/api/beta-codes/${created[1]!.id}`)).statusCode).toBe(200);
    expect((await ops.get("/api/beta-codes")).json().counts).toEqual({ open: 1, used: 1, expired: 0 });

    // Checked as the table checks; the note never goes into the log.
    expect((await ops.post("/api/beta-codes", { count: 0 })).statusCode).toBe(400);
    expect((await ops.post("/api/beta-codes", { count: 101 })).statusCode).toBe(400);
    expect((await ops.post("/api/beta-codes", { count: 1, note: "x".repeat(201) })).statusCode).toBe(400);
    expect((await ops.post("/api/beta-codes", { count: 1, note: "<b>hi</b>" })).statusCode).toBe(400);
    expect((await ops.post("/api/beta-codes", {})).json().created).toHaveLength(1);
    const log = await audit(ops.id);
    expect(log.map((l) => l.action)).toEqual(["beta_codes_created", "beta_code_deleted", "beta_codes_created"]);
    expect(log[0]!.detail).toMatchObject({ count: 3 });
    expect(JSON.stringify(log)).not.toContain("Request");
    await sql`delete from tenants where id = ${tenant!.id}`;
  });

  it("carry a plan, Enterprise unless chosen, with an optional end (portal ADR 0408)", async () => {
    const ops = await member(["operations"]);
    const made = (await ops.post("/api/beta-codes", { count: 1 })).json().created[0];
    const business = (await ops.post("/api/beta-codes", { count: 1, plan: "business", planUntil: "2099-06-30" })).json()
      .created[0];
    const codes = (await ops.get("/api/beta-codes")).json().codes as {
      id: string;
      plan: string;
      planUntil: string | null;
    }[];
    expect(codes.find((c) => c.id === made.id)).toMatchObject({ plan: "enterprise", planUntil: null });
    expect(codes.find((c) => c.id === business.id)).toMatchObject({ plan: "business", planUntil: "2099-06-30" });
    expect((await ops.post("/api/beta-codes", { count: 1, plan: "platinum" })).statusCode).toBe(400);
    expect((await ops.post("/api/beta-codes", { count: 1, planUntil: "2020-01-01" })).statusCode).toBe(400);
    expect((await ops.post("/api/beta-codes", { count: 1, planUntil: "" })).json().created).toHaveLength(1);
  });

  it("end every running beta plan at once, by finance; a beta plan yields to the organisation's own subscription", async () => {
    const ops = await member(["operations"]);
    const accounting = await member(["accounting"]);
    const tag = `beta-plan-${Date.now()}`;
    const org = async (i: number) =>
      (
        await sql<
          { id: string }[]
        >`insert into tenants (slug, name) values (${`${tag}-${i}`}, ${`Beta plan ${tag} ${i}`}) returning id`
      )[0]!.id;
    const a = await org(1),
      b = await org(2),
      c = await org(3);
    await sql`insert into organisation_plans (tenant_id, plan, note, beta) values (${a}, 'enterprise', 'Closed beta', true), (${b}, 'enterprise', 'Closed beta', true)`;
    await sql`insert into organisation_plans (tenant_id, plan, note) values (${c}, 'business', 'Contract')`;
    expect((await ops.get("/api/beta-codes")).json().betaPlans).toEqual({ organisations: 2, open: 2, ends: [] });
    // Accounting sees the beta plans alone, never the codes (betaCodes.planEnd, the owner's plan of 29.11.2026).
    expect((await accounting.get("/api/beta-codes")).statusCode).toBe(403);
    expect((await accounting.get("/api/beta-codes/plans")).json()).toEqual({
      betaPlans: { organisations: 2, open: 2, ends: [] },
    });

    expect((await ops.post("/api/beta-codes/end-plans", { until: "2099-01-31" })).statusCode).toBe(403);
    expect((await accounting.post("/api/beta-codes/end-plans", { until: "2020-01-31" })).statusCode).toBe(400);
    const set = await accounting.post("/api/beta-codes/end-plans", { until: "2099-01-31" });
    expect(set.json()).toEqual({ organisations: 2 });
    expect((await ops.get("/api/beta-codes")).json().betaPlans).toEqual({
      organisations: 2,
      open: 0,
      ends: ["2099-01-31"],
    });
    const until = await sql<
      { tenantId: string; until: Date | null }[]
    >`select tenant_id, until from organisation_plans where tenant_id in (${a}, ${b}, ${c}) order by tenant_id`;
    expect(
      until
        .filter((r) => r.until)
        .map((r) => r.tenantId)
        .sort(),
    ).toEqual([a, b].sort());
    // Each organisation's own trail has it.
    const [trail] = await sql<
      { action: string }[]
    >`select action from audit_log where tenant_id = ${a} order by seq desc limit 1`;
    expect(trail!.action).toBe("operator.beta_plan_end_set");
    expect((await accounting.post("/api/beta-codes/end-plans", { until: null })).json()).toEqual({ organisations: 2 });
    expect((await ops.get("/api/beta-codes")).json().betaPlans).toMatchObject({ open: 2, ends: [] });

    // A subscription of its own replaces the beta plan; a plan set by hand still wins.
    for (const id of [a, c]) {
      await sql`insert into organisation_subscriptions (tenant_id, plan, interval, amount_cents, currency, status) values (${id}, 'pro', 'month', 11900, 'eur', 'active')`;
    }
    const admin = await member(["admin"]);
    const list = (await admin.get(`/api/organisation-plans?q=${encodeURIComponent(`Beta plan ${tag}`)}`)).json()
      .organisations as { tenantId: string; plan: string; source: string }[];
    const of = (id: string) => list.find((o) => o.tenantId === id);
    expect(of(a)).toMatchObject({ plan: "pro", source: "subscription" });
    expect(of(b)).toMatchObject({ plan: "enterprise", source: "manual" });
    expect(of(c)).toMatchObject({ plan: "business", source: "manual" });
    // Set by hand, a beta plan becomes an ordinary one.
    await admin.put(`/api/organisations/${b}/plan`, { plan: "business" });
    expect((await sql<{ beta: boolean }[]>`select beta from organisation_plans where tenant_id = ${b}`)[0]!.beta).toBe(
      false,
    );
    await sql`delete from organisation_subscriptions where tenant_id in (${a}, ${c})`;
  });

  it("switch on with the other settings, and the page says so", async () => {
    const ops = await member(["operations"]);
    expect((await ops.get("/api/settings")).json().settings.betaMode).toBe(false);
    const on = await ops.put("/api/settings", { betaMode: true });
    expect(on.json().settings.betaMode).toBe(true);
    expect((await ops.get("/api/beta-codes")).json().betaMode).toBe(true);
    await ops.put("/api/settings", { betaMode: false });
    expect((await ops.get("/api/beta-codes")).json().betaMode).toBe(false);
  });

  it("refuse broken JSON and an oversized body with 400 and 413, not 500", async () => {
    const ops = await member(["operations"]);
    const raw = (payload: string) =>
      app.inject({
        method: "POST",
        url: "/api/beta-codes",
        payload,
        headers: { origin: config.origin, "content-type": "application/json" },
      });
    expect((await raw('{"count":')).statusCode).toBe(400);
    expect((await raw(JSON.stringify({ note: "x".repeat(2_000_000) }))).statusCode).toBe(413);
    expect((await ops.post("/api/beta-codes", { count: 1 })).statusCode).toBe(201);
  });

  it("answer portal_outdated while the portal lacks the table", async () => {
    const ops = await member(["operations"]);
    await sql`alter table beta_codes rename to beta_codes_away`;
    try {
      const res = await ops.get("/api/beta-codes");
      expect([res.statusCode, res.json().error]).toEqual([409, "portal_outdated"]);
      expect((await ops.post("/api/beta-codes", { count: 1 })).json().error).toBe("portal_outdated");
      expect((await ops.del("/api/beta-codes/00000000-0000-4000-8000-000000000000")).json().error).toBe(
        "portal_outdated",
      );
    } finally {
      await sql`alter table beta_codes_away rename to beta_codes`;
    }
  });
});
