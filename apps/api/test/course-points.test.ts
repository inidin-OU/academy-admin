/*
 * Course features, vouchers of points and the course points of the platform's learners (the portal's
 * ADR 0437): the catalogue under Pricing, vouchers that give points, and an account's points with the
 * goodwill points the team gives. Packs of points are gone: the console never names their table.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { connect } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

let config: ReturnType<typeof loadConfig>;
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
let n = 0;

const COSTS = {
  aiInputPerMillion: 0.4,
  aiOutputPerMillion: 2,
  requestInputTokens: 4000,
  requestOutputTokens: 600,
  companionRequestsPerLearner: 40,
  learnerRequestsHeavy: 300,
  deeplPerMillionChars: 20,
  charsPerTranslation: 800,
  translationsPerLearner: 30,
  serverBase: 300,
  storagePerGb: 0.02,
  deliveryPerGb: 0.005,
  livePerHour: 0.01,
  knowledgePerPage: 0.0005,
  supportPerHour: 40,
  paymentPercent: 2.7,
  paymentFixed: 0.25,
  vatPercent: 21,
  proFeaturesPerLearner: 0.3,
  proSupportPerLearner: 0.5,
  buffer: 3,
  targetMargin: 50,
};
const PRICES = { short: { points: 2, cents: 190 }, medium: { points: 3, cents: 290 }, long: { points: 6, cents: 490 } };

beforeAll(async () => {
  config = { ...loadConfig(), logLevel: "silent" as const };
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  for (const [key, position] of [
    ["free", 1],
    ["pro", 2],
    ["business", 3],
    ["enterprise", 4],
  ] as const) {
    await sql`insert into pricing_plans (key, position, monthly_cents, learners) values (${key}, ${position}, 0, 0) on conflict do nothing`;
  }
  await sql`insert into pricing_costs (id, costs) values (true, ${sql.json(COSTS)}) on conflict do nothing`;
  await sql`insert into premium_settings (id, month_cents, year_cents) values (true, 2490, 19900) on conflict do nothing`;
  // The schema comes without the portal's seed rows (db/core-schema.sql is made from its migrations,
  // schema only): the catalogue its 0470_course_features.sql fills.
  await sql`insert into course_features (key, prices, position) values
    ('read_aloud', ${sql.json(PRICES)}, 1),
    ('audio_narrated', ${sql.json({ short: { points: 3, cents: 390 }, medium: { points: 5, cents: 590 }, long: { points: 9, cents: 990 } })}, 2),
    ('audio_dialog', ${sql.json({ short: { points: 5, cents: 590 }, medium: { points: 8, cents: 890 }, long: { points: 14, cents: 1490 } })}, 3)
    on conflict (key) do nothing`;
  // The schema has no organisation kinds: this file makes organisations, so it adds the one they need.
  await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
  app = await buildApp(config, db);
});
afterAll(async () => {
  await app.close();
  await end();
});

async function member(roles: Role[]) {
  const email = `points${++n}-${Date.now()}@example.test`;
  const origin = config.origin;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Points ${n}`, roles);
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
    get: (url: string, headers: Record<string, string> = {}) =>
      app.inject({ method: "GET", url, headers: { ...headers, cookie } }),
    post: send("POST"),
    put: send("PUT"),
  };
}

const first = async <T>(rows: Promise<T[]>): Promise<T> => (await rows)[0]!;
const learner = async (name = "Lea") =>
  (
    await sql<{ id: string; email: string }[]>`
  insert into accounts (email, name) values (${`learner${++n}-${Date.now()}@example.test`}, ${name}) returning id, email`
  )[0]!;

describe("the course features' catalogue", () => {
  it("lists the features with points and prices, and saves them where the portal reads them", async () => {
    const admin = await member(["admin"]);
    const auditor = await member(["auditor"]);
    const view = (await auditor.get("/api/pricing")).json();
    expect(view.courseFeatures.map((f: { key: string }) => f.key)).toEqual([
      "read_aloud",
      "audio_narrated",
      "audio_dialog",
    ]);
    expect(view.courseFeatures[0]).toMatchObject({
      key: "read_aloud",
      prices: PRICES,
      audience: ["pro", "free"],
      published: false,
    });

    const prices = {
      short: { points: 0, cents: 0 },
      medium: { points: 4, cents: 350 },
      long: { points: 1000, cents: 100_000 },
    };
    // At most the two audiences, as the portal takes them; saved in the portal's order.
    const saved = await admin.put("/api/pricing", {
      courseFeatures: { audio_dialog: { prices, audience: ["free", "pro", "free"], published: true } },
    });
    expect(saved.statusCode).toBe(400);
    const ok = await admin.put("/api/pricing", {
      courseFeatures: { audio_dialog: { prices, audience: ["free", "pro"], published: true } },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().courseFeatures.find((f: { key: string }) => f.key === "audio_dialog")).toMatchObject({
      prices,
      audience: ["pro", "free"],
      published: true,
    });
    const [row] = await sql<
      { prices: unknown; audience: string[]; published: boolean }[]
    >`select prices, audience, published from course_features where key = 'audio_dialog'`;
    expect(row).toEqual({ prices, audience: ["pro", "free"], published: true });
    // The others stay as they were; the change is in the console's log.
    const [other] = await sql<{ prices: unknown }[]>`select prices from course_features where key = 'read_aloud'`;
    expect(other!.prices).toEqual(PRICES);
    const [entry] = await sql<
      { detail: { courseFeatures: Record<string, unknown> } }[]
    >`select detail from admin.audit where action = 'pricing_saved' order by id desc limit 1`;
    expect(Object.keys(entry!.detail.courseFeatures)).toEqual(["audio_dialog"]);

    // Validated like the portal's SaveCourseFeature.
    for (const bad of [
      { prices: { ...prices, short: { points: 1001, cents: 0 } }, audience: [], published: false },
      { prices: { ...prices, short: { points: 0, cents: 100_001 } }, audience: [], published: false },
      { prices: { ...prices, short: { points: 1.5, cents: 0 } }, audience: [], published: false },
      { prices, audience: ["organisation"], published: false },
      { prices: { short: prices.short, medium: prices.medium }, audience: [], published: false },
    ])
      expect((await admin.put("/api/pricing", { courseFeatures: { read_aloud: bad } })).json().error).toBe(
        "validation_failed",
      );
    expect(
      (
        await admin.put("/api/pricing", { courseFeatures: { podcast: { prices, audience: [], published: false } } })
      ).json().error,
    ).toBe("validation_failed");
    // Auditors read prices, they don't change them.
    expect(
      (
        await auditor.put("/api/pricing", {
          courseFeatures: { read_aloud: { prices, audience: [], published: false } },
        })
      ).statusCode,
    ).toBe(403);
    await sql`update course_features set prices = ${sql.json(PRICES)}, audience = '{pro,free}', published = false where key = 'audio_dialog'`;
  });
});

describe("vouchers of points", () => {
  it("are made with their points and days, nothing off and never for an organisation", async () => {
    const accounting = await member(["accounting"]);
    const lea = await learner();
    const made = await accounting.post("/api/vouchers", {
      appliesTo: "points",
      points: 25,
      pointsDays: 60,
      learnerEmail: lea.email,
    });
    expect(made.statusCode).toBe(201);
    expect(made.json().voucher).toMatchObject({
      appliesTo: "points",
      points: 25,
      pointsDays: 60,
      percentOff: null,
      amountOffCents: null,
      currency: null,
      learner: { id: lea.id },
      organisation: null,
      duration: "once",
      maxRedemptions: 1,
      redeemed: 0,
      active: true,
    });
    const [row] = await sql<
      { points: number; pointsDays: number }[]
    >`select points, points_days from platform_vouchers where id = ${made.json().voucher.id}`;
    expect(row).toEqual({ points: 25, pointsDays: 60 });
    const anyone = await accounting.post("/api/vouchers", {
      appliesTo: "points",
      points: 200,
      pointsDays: 365,
      maxRedemptions: 50,
    });
    expect(anyone.json().voucher).toMatchObject({ points: 200, pointsDays: 365, learner: null, maxRedemptions: 50 });
    const listed = (await accounting.get("/api/vouchers")).json().vouchers;
    expect(listed.find((v: { id: string }) => v.id === anyone.json().voucher.id)).toMatchObject({
      appliesTo: "points",
      points: 200,
      pointsDays: 365,
    });
    // A discount voucher has no points.
    expect(
      (await accounting.post("/api/vouchers", { percentOff: 10, appliesTo: "premium" })).json().voucher,
    ).toMatchObject({ points: null, pointsDays: null });
    const { id: org } = await first(
      sql<
        { id: string }[]
      >`insert into tenants (slug, name) values (${`points-${Date.now()}`}, 'Points org') returning id`,
    );
    const { slug } = await first(sql<{ slug: string }[]>`select slug from tenants where id = ${org}`);
    for (const bad of [
      { appliesTo: "points", points: 10 },
      { appliesTo: "points", pointsDays: 10 },
      { appliesTo: "points", points: 0, pointsDays: 10 },
      { appliesTo: "points", points: 201, pointsDays: 10 },
      { appliesTo: "points", points: 10, pointsDays: 366 },
      { appliesTo: "points", points: 10, pointsDays: 30, percentOff: 10 },
      { appliesTo: "points", points: 10, pointsDays: 30, amountOffCents: 100, currency: "eur" },
      { appliesTo: "points", points: 10, pointsDays: 30, organisationSlug: slug },
      { appliesTo: "points", points: 10, pointsDays: 30, duration: "months", durationMonths: 3 },
      { appliesTo: "premium", percentOff: 10, points: 10, pointsDays: 30 },
      { appliesTo: "point_pack", percentOff: 10 },
    ])
      expect((await accounting.post("/api/vouchers", bad)).json().error).toBe("validation_failed");
  });
});

describe("a learner's course points", () => {
  it("shows the balance, the lots and the features bought, and takes goodwill points with a reason", async () => {
    const accounting = await member(["accounting"]);
    const auditor = await member(["auditor"]);
    const support = await member(["support"]);
    const lea = await learner("Lea Points");
    const { id: tenant } = await first(
      sql<
        { id: string }[]
      >`insert into tenants (slug, name) values (${`academy-${Date.now()}`}, 'Academy') returning id`,
    );
    const { id: user } = await first(
      sql<
        { id: string }[]
      >`insert into users (tenant_id, email, name, roles, account_id, external) values (${tenant}, ${lea.email}, 'Lea', '{student}', ${lea.id}, true) returning id`,
    );
    const { id: course } = await first(
      sql<
        { id: string }[]
      >`insert into courses (tenant_id, slug, title, created_by) values (${tenant}, ${`k8s-${n}`}, 'Kubernetes', ${user}) returning id`,
    );
    await sql`insert into course_point_lots (account_id, source, period, points_total, points_left, expires_at) values
      (${lea.id}, 'pro_month', '2026-11-01', 40, 31, now() + interval '10 days'),
      (${lea.id}, 'pro_month', '2026-10-01', 40, 12, now() - interval '1 day')`;
    // Bought later with points, and with a course on request for money.
    const { id: later } = await first(sql<
      { id: string }[]
    >`insert into course_feature_orders (account_id, course_id, pay, points, status, paid_at)
      values (${lea.id}, ${course}, 'points', 9, 'paid', now()) returning id`);
    await sql`insert into course_feature_grants (account_id, course_id, feature_order_id, feature, size, points, status) values
      (${lea.id}, ${course}, ${later}, 'read_aloud', 'medium', 3, 'ready'), (${lea.id}, ${course}, ${later}, 'audio_narrated', 'medium', 6, 'ordered')`;
    const { id: order } = await first(sql<
      { id: string }[]
    >`insert into course_orders (account_id, tenant_id, user_id, size, pay, amount_cents, currency, status, created_at)
      values (${lea.id}, ${tenant}, ${user}, 'short', 'money', 2280, 'eur', 'paid', now() - interval '1 day') returning id`);
    await sql`insert into course_feature_grants (account_id, course_order_id, feature, size, cents, status) values (${lea.id}, ${order}, 'audio_dialog', 'short', 590, 'ordered')`;

    expect((await support.get(`/api/learners/${lea.id}/points`)).statusCode).toBe(403);
    const seen = (await auditor.get(`/api/learners/${lea.id}/points`)).json().points;
    expect(seen.balance).toBe(31);
    expect(seen.lots).toEqual([
      expect.objectContaining({
        source: "pro_month",
        period: "2026-11-01",
        pointsTotal: 40,
        pointsLeft: 31,
        expired: false,
        reason: null,
        givenBy: null,
      }),
      expect.objectContaining({ source: "pro_month", period: "2026-10-01", pointsLeft: 12, expired: true }),
    ]);
    expect(seen.purchases).toEqual([
      expect.objectContaining({
        id: later,
        with: "later",
        course: { id: course, title: "Kubernetes" },
        pay: "points",
        points: 9,
        amountCents: null,
        status: "paid",
        features: [
          { key: "read_aloud", status: "ready" },
          { key: "audio_narrated", status: "ordered" },
        ],
      }),
      expect.objectContaining({
        id: order,
        with: "course",
        course: null,
        pay: "money",
        points: null,
        amountCents: 590,
        currency: "eur",
        status: "paid",
        features: [{ key: "audio_dialog", status: "ordered" }],
      }),
    ]);

    // Goodwill: points 1–200, days 1–365, a reason of 3–500 characters; auditors and support don't give.
    expect(
      (await auditor.post(`/api/learners/${lea.id}/points`, { points: 5, days: 30, reason: "Sorry for the outage" }))
        .statusCode,
    ).toBe(403);
    expect(
      (await support.post(`/api/learners/${lea.id}/points`, { points: 5, days: 30, reason: "Sorry for the outage" }))
        .statusCode,
    ).toBe(403);
    for (const bad of [
      { points: 0, days: 30, reason: "Sorry" },
      { points: 201, days: 30, reason: "Sorry" },
      { points: 5, days: 0, reason: "Sorry" },
      { points: 5, days: 366, reason: "Sorry" },
      { points: 5, days: 30, reason: "  ab  " },
      { points: 5, days: 30, reason: "x".repeat(501) },
      { points: 5, days: 30 },
    ]) {
      expect((await accounting.post(`/api/learners/${lea.id}/points`, bad)).json().error).toBe("validation_failed");
    }
    const given = await accounting.post(`/api/learners/${lea.id}/points`, {
      points: 15,
      days: 30,
      reason: "  Sorry for the outage on 18.11.  ",
    });
    expect(given.statusCode).toBe(201);
    const after = given.json().points;
    expect(after.balance).toBe(46);
    const lot = after.lots.find((l: { source: string }) => l.source === "goodwill");
    expect(lot).toMatchObject({
      pointsTotal: 15,
      pointsLeft: 15,
      reason: "Sorry for the outage on 18.11.",
      expired: false,
      givenBy: { name: expect.stringMatching(/^Points /) },
    });
    const days = (new Date(lot.expiresAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
    // In the portal's table as its goodwill lot, with who gave it; and in the console's log.
    const [row] = await sql<{ source: string; reason: string; createdBy: string | null; period: Date | null }[]>`
      select source, reason, created_by, period from course_point_lots where id = ${lot.id}`;
    const [staff] = await sql<
      { staffId: string; detail: Record<string, unknown> }[]
    >`select staff_id, detail from admin.audit where action = 'course_points_given' order by id desc limit 1`;
    expect(row).toEqual({
      source: "goodwill",
      reason: "Sorry for the outage on 18.11.",
      createdBy: staff!.staffId,
      period: null,
    });
    expect(staff!.detail).toMatchObject({
      id: lea.id,
      lot: lot.id,
      points: 15,
      days: 30,
      reason: "Sorry for the outage on 18.11.",
    });

    // Only a platform account of its own: an organisation's staff have no points.
    const { id: staffAccount } = await first(
      sql<
        { id: string }[]
      >`insert into accounts (email, name, tenant_id) values (${`staff${n}@example.test`}, 'Staff', ${tenant}) returning id`,
    );
    expect((await accounting.get(`/api/learners/${staffAccount}/points`)).statusCode).toBe(404);
    expect(
      (await accounting.post(`/api/learners/${staffAccount}/points`, { points: 5, days: 30, reason: "Sorry" }))
        .statusCode,
    ).toBe(404);
  });

  it("lists features bought with money among the customer's purchases", async () => {
    const accounting = await member(["accounting"]);
    const max = await learner("Max");
    const { id: tenant } = await first(
      sql<{ id: string }[]>`insert into tenants (slug, name) values (${`buyer-${Date.now()}`}, 'Academy') returning id`,
    );
    const { id: user } = await first(
      sql<
        { id: string }[]
      >`insert into users (tenant_id, email, name, roles) values (${tenant}, ${max.email}, 'Max', '{student}') returning id`,
    );
    const { id: course } = await first(
      sql<
        { id: string }[]
      >`insert into courses (tenant_id, slug, title, created_by) values (${tenant}, ${`go-${n}`}, 'Go', ${user}) returning id`,
    );
    const { id: bought } = await first(sql<
      { id: string }[]
    >`insert into course_feature_orders (account_id, course_id, pay, amount_cents, currency, status, paid_at)
      values (${max.id}, ${course}, 'money', 590, 'eur', 'paid', now()) returning id`);
    await sql`insert into course_feature_grants (account_id, course_id, feature_order_id, feature, size, cents, status) values (${max.id}, ${course}, ${bought}, 'audio_narrated', 'medium', 590, 'ordered')`;
    const list = (
      await accounting.get("/api/finance/customers", { "x-academy-search": encodeURIComponent(max.email) })
    ).json().customers;
    expect(list).toEqual([expect.objectContaining({ accountId: max.id, purchases: 1 })]);
    const detail = (await accounting.get(`/api/finance/customers/${max.id}`)).json();
    expect(detail.packs).toBeUndefined();
    expect(detail.features).toEqual([
      expect.objectContaining({
        id: bought,
        courseTitle: "Go",
        features: ["audio_narrated"],
        amountCents: 590,
        status: "paid",
      }),
    ]);
  });
});
