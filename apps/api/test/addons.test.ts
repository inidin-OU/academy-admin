/*
 * Add-ons for organisations (the portal's ADR 0412 and 0413) in the console: first on a portal that
 * doesn't keep them yet (the core schema of db/core-schema.sql), then with the portal's two
 * migrations laid over it (portal-addons-schema.sql), which afterAll takes away again.
 */
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { connect, regrant } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

const config = { ...loadConfig(), logLevel: "silent" as const, consoleKey: Buffer.alloc(32, 9) };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
const origin = config.origin;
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
const QUOTAS = {
  knowledgeSources: 10,
  knowledgeDocuments: 10000,
  knowledgeMb: 10240,
  knowledgePages: 10000,
  mediaGb: 100,
  deliveryGb: 1000,
  liveHours: 500,
  liveRoomSize: 100,
  creativeRooms: 50,
  labPlaces: 25,
  labStorageGb: 50,
};
const PLAN = {
  monthlyCents: 69900,
  yearlyCents: 699000,
  learners: 250,
  extraLearnersCents: 9900,
  supportMinutes: 60,
  baseShareCents: 500,
  quotas: QUOTAS,
  published: false,
};
const NODE = {
  monthlyCents: 25900,
  yearlyCents: 259000,
  onceCents: null,
  effect: {},
  plans: ["enterprise", "business"],
  maxQuantity: 5,
  costCents: 8700,
  published: true,
};
const RUNS = {
  monthlyCents: null,
  yearlyCents: null,
  onceCents: 6900,
  effect: { factoryRuns: 30 },
  plans: ["free", "pro", "business", "enterprise"],
  maxQuantity: 20,
  costCents: 1000,
  published: true,
};

/** Takes the portal's add-on tables away, as on a portal before its migration 0441. */
async function withoutAddons() {
  await sql.unsafe(`drop table if exists organisation_run_credit_uses, organisation_run_credits, organisation_addon_orders, organisation_addons cascade;
    alter table organisation_plans drop column if exists addons;
    alter table platform_payments drop constraint if exists platform_payments_kind_check;
    alter table platform_payments add constraint platform_payments_kind_check
      check (kind in ('premium', 'organisation_plan', 'course_order', 'course_feature', 'organisation_sale', 'other'));
    update pricing_plans set quotas = quotas - 'factoryRuns';`);
}

beforeAll(async () => {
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
  await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
  await withoutAddons();
  app = await buildApp(config, db);
});
afterAll(async () => {
  await withoutAddons();
  await app.close();
  await end();
});

async function member(roles: Role[]) {
  const email = `addons${++n}-${Date.now()}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    post: (url: string, payload: object = {}) =>
      app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
    put: (url: string, payload: object) => app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
  };
}

const organisation = async () =>
  (
    await sql<
      { id: string }[]
    >`insert into tenants (slug, name) values (${`addons-${++n}-${Date.now()}`}, ${`Add-on org ${n}`}) returning id`
  )[0]!.id;
const lastAudit = async (action: string) =>
  (
    await db.admin<
      { detail: Record<string, unknown> }[]
    >`select detail from admin.audit where action = ${action} order by at desc, id desc limit 1`
  )[0]?.detail;

describe("add-ons for organisations", () => {
  it("keeps working on a portal without them, and refuses what it can't keep", async () => {
    const admin = await member(["admin"]);
    const pricing = await admin.get("/api/pricing");
    expect(pricing.statusCode, pricing.body).toBe(200);
    expect(pricing.json().addons).toBeNull();
    expect((await admin.put("/api/pricing", { addons: { lab_node: NODE } })).json()).toMatchObject({
      error: "portal_outdated",
    });
    // The plans' factory runs are a quota like the others: kept in the quotas, left out for no limit.
    const saved = await admin.put("/api/pricing", {
      plans: { business: { ...PLAN, quotas: { ...QUOTAS, factoryRuns: 50 } } },
    });
    expect(saved.json().plans.find((p: { key: string }) => p.key === "business").quotas.factoryRuns).toBe(50);
    await admin.put("/api/pricing", { plans: { business: PLAN } });
    expect(
      (await sql<{ quotas: Record<string, number> }[]>`select quotas from pricing_plans where key = 'business'`)[0]!
        .quotas,
    ).toEqual(QUOTAS);

    const org = await organisation();
    expect((await admin.get(`/api/organisations/${org}/addons`)).json()).toEqual({
      catalogue: null,
      manual: null,
      orders: null,
      runCredits: null,
    });
    expect(
      (await admin.post(`/api/organisations/${org}/run-credits`, { runs: 5, note: "Goodwill" })).json(),
    ).toMatchObject({ error: "portal_outdated" });
    expect(
      (await admin.put(`/api/organisations/${org}/plan`, { plan: "business", addons: { lab_node: 1 } })).json(),
    ).toMatchObject({ error: "portal_outdated" });
    expect((await admin.put(`/api/organisations/${org}/plan`, { plan: "business" })).statusCode).toBe(200);
    // The ledger's filter knows the kind already.
    expect((await admin.get("/api/finance/payments?kind=organisation_addon")).statusCode).toBe(200);
  });

  describe("on a portal that keeps them", () => {
    beforeAll(async () => {
      await sql.unsafe(await readFile(new URL("./portal-addons-schema.sql", import.meta.url), "utf8"));
      await regrant(sql);
    });

    it("edits the catalogue with the price list, refuses a missing price, and logs it", async () => {
      const admin = await member(["admin"]);
      const before = (await admin.get("/api/pricing")).json();
      expect(before.addons.map((a: { key: string }) => a.key)).toEqual([
        "lab_node",
        "storage_100gb",
        "factory_runs_25",
        "onboarding_team",
        "onboarding_business",
        "onboarding_enterprise",
        "consulting_hour",
        "subject_review_hour",
      ]);
      expect(before.addons[0]).toMatchObject({
        key: "lab_node",
        kind: "recurring",
        monthlyCents: 24900,
        yearlyCents: 249000,
        onceCents: null,
        plans: ["business", "enterprise"],
        maxQuantity: 5,
        costCents: 8700,
        published: false,
        currency: "eur",
      });
      // The portal's migration 0443 gave every plan its runs.
      expect(before.plans.map((p: { quotas: { factoryRuns?: number } }) => p.quotas.factoryRuns)).toEqual([
        2, 10, 50, 200,
      ]);

      // A price that doesn't apply to the kind is cleared; unknown effects are left out; plans in the portal's order.
      const saved = await admin.put("/api/pricing", {
        addons: {
          lab_node: { ...NODE, onceCents: 100 },
          factory_runs_25: { ...RUNS, monthlyCents: 500, effect: { factoryRuns: 30, bogus: 1 } },
        },
      });
      expect(saved.statusCode, saved.body).toBe(200);
      const rows = await sql<
        {
          key: string;
          monthlyCents: number | null;
          onceCents: number | null;
          effect: unknown;
          plans: string[];
          published: boolean;
          updatedBy: string | null;
        }[]
      >`
        select key, monthly_cents, once_cents, effect, plans, published, updated_by from organisation_addons where key in ('lab_node', 'factory_runs_25') order by position`;
      expect(rows).toEqual([
        {
          key: "lab_node",
          monthlyCents: 25900,
          onceCents: null,
          effect: {},
          plans: ["business", "enterprise"],
          published: true,
          updatedBy: null,
        },
        {
          key: "factory_runs_25",
          monthlyCents: null,
          onceCents: 6900,
          effect: { factoryRuns: 30 },
          plans: ["free", "pro", "business", "enterprise"],
          published: true,
          updatedBy: null,
        },
      ]);
      expect(saved.json().addons.find((a: { key: string }) => a.key === "lab_node")).toMatchObject({
        monthlyCents: 25900,
        onceCents: null,
        published: true,
      });
      expect(await lastAudit("pricing_saved")).toMatchObject({ addons: { lab_node: { monthlyCents: 25900 } } });

      expect(
        (await admin.put("/api/pricing", { addons: { lab_node: { ...NODE, monthlyCents: null } } })).json().error,
      ).toBe("addon_price_missing");
      expect(
        (await admin.put("/api/pricing", { addons: { factory_runs_25: { ...RUNS, onceCents: null } } })).json().error,
      ).toBe("addon_price_missing");
      expect(
        (await admin.put("/api/pricing", { addons: { consulting_hour: { ...RUNS, onceCents: 0 } } })).json().error,
      ).toBe("validation_failed");
      expect((await admin.put("/api/pricing", { addons: { free_lunch: RUNS } })).json().error).toBe(
        "validation_failed",
      );
      // Storage has a price but no way to order it in the portal: shown as not orderable, never offered;
      // saved unoffered it keeps its price for planning.
      expect(
        before.addons.filter((a: { orderable: boolean }) => !a.orderable).map((a: { key: string }) => a.key),
      ).toEqual(["storage_100gb"]);
      const storage = {
        ...NODE,
        effect: { mediaGb: 100 },
        plans: ["pro", "business", "enterprise"],
        maxQuantity: 20,
        costCents: 200,
      };
      const refused = await admin.put("/api/pricing", { addons: { storage_100gb: storage } });
      expect([refused.statusCode, refused.json().error]).toEqual([409, "addon_not_orderable"]);
      expect(
        (await admin.put("/api/pricing", { addons: { storage_100gb: { ...storage, published: false } } })).statusCode,
      ).toBe(200);
      expect(await sql`select published from organisation_addons where key = 'storage_100gb'`).toEqual([
        { published: false },
      ]);
      // Quoted add-ons may go without a price.
      expect(
        (
          await admin.put("/api/pricing", {
            addons: {
              onboarding_enterprise: {
                ...RUNS,
                onceCents: null,
                effect: {},
                plans: ["enterprise"],
                maxQuantity: 1,
                costCents: 0,
              },
            },
          })
        ).statusCode,
      ).toBe(200);

      const auditor = await member(["auditor"]);
      expect((await auditor.get("/api/pricing")).json().addons).toHaveLength(8);
      expect((await auditor.put("/api/pricing", { addons: { lab_node: NODE } })).statusCode).toBe(403);
    }, 60_000);

    it("gives recurring add-ons with a plan set by hand, keeps them when left out, and checks them against the catalogue", async () => {
      const admin = await member(["admin"]);
      const org = await organisation();
      const put = (body: object) => admin.put(`/api/organisations/${org}/plan`, body);
      expect((await put({ plan: "enterprise", addons: { lab_node: 2, storage_100gb: 0 } })).statusCode).toBe(200);
      const given = async () =>
        (await sql<{ addons: unknown }[]>`select addons from organisation_plans where tenant_id = ${org}`)[0]?.addons;
      expect(await given()).toEqual({ lab_node: 2 });
      expect(await lastAudit("organisation_plan_set")).toMatchObject({
        id: org,
        addons: { lab_node: 2, storage_100gb: 0 },
      });
      const [entry] = await sql<
        { action: string; details: Record<string, unknown> }[]
      >`select action, details from audit_log where tenant_id = ${org} order by seq desc limit 1`;
      expect(entry).toMatchObject({
        action: "operator.plan_set",
        details: { plan: "enterprise", addons: { lab_node: 2 } },
      });

      expect((await put({ plan: "enterprise", extraPacks: 1 })).statusCode).toBe(200);
      expect(await given()).toEqual({ lab_node: 2 });
      expect((await put({ plan: "enterprise", addons: { factory_runs_25: 1 } })).json().error).toBe(
        "addon_not_recurring",
      );
      expect((await put({ plan: "enterprise", addons: { lab_node: 6 } })).json().error).toBe("addon_quantity");
      expect((await put({ plan: "enterprise", addons: {} })).statusCode).toBe(200);
      expect(await given()).toEqual({});

      await put({ plan: "business", addons: { storage_100gb: 3 } });
      const view = (await admin.get(`/api/organisations/${org}/addons`)).json();
      expect(view.manual).toEqual({ plan: "business", addons: { storage_100gb: 3 } });
      expect(view.catalogue.find((a: { key: string }) => a.key === "storage_100gb")).toEqual({
        key: "storage_100gb",
        kind: "recurring",
        maxQuantity: 20,
        plans: ["pro", "business", "enterprise"],
        published: false,
      });
      expect(view.orders).toEqual([]);
      expect(view.runCredits).toEqual({ left: 0, packs: [] });
    });

    it("gives factory runs as a pack of 12 months, counts what is left as the portal does, and lists the orders", async () => {
      const admin = await member(["admin"]);
      const org = await organisation();
      const given = await admin.post(`/api/organisations/${org}/run-credits`, {
        runs: 5,
        note: "Goodwill after the outage",
      });
      expect(given.statusCode, given.body).toBe(201);
      expect(given.json().runCredits).toMatchObject({
        left: 5,
        packs: [{ runs: 5, left: 5, note: "Goodwill after the outage", fromOrder: false }],
      });
      const [pack] = await sql<
        { id: string; months: number }[]
      >`select id, round(extract(epoch from expires_at - now()) / 86400 / 30)::int as months from organisation_run_credits where tenant_id = ${org}`;
      expect(pack!.months).toBe(12);
      expect(await lastAudit("organisation_run_credits_given")).toEqual({
        id: org,
        credit: pack!.id,
        runs: 5,
        note: "Goodwill after the outage",
      });

      // A run the pack paid for counts; one that failed gives its run back.
      const [topic] = await sql<
        { id: string }[]
      >`insert into kit_topics (key, title, language, tenant_id, work_path) values (${`addons-${n}-${Date.now()}`}, 'Runs', 'en', ${org}, 'org_internal') returning id`;
      for (const status of ["done", "failed"]) {
        const [job] = await sql<
          { id: string }[]
        >`insert into kit_jobs (topic_id, kind, status, cost_cap_eur) values (${topic!.id}, 'order', ${status}, 5) returning id`;
        await sql`insert into organisation_run_credit_uses (job_id, credit_id) values (${job!.id}, ${pack!.id})`;
      }
      const [order] = await sql<
        { id: string }[]
      >`insert into organisation_addon_orders (tenant_id, addon, quantity, amount_cents, status, paid_at)
        values (${org}, 'factory_runs_25', 2, 11800, 'fulfilled', now()) returning id`;
      await sql`insert into organisation_run_credits (tenant_id, runs, expires_at, order_id) values (${org}, 50, now() + interval '12 months', ${order!.id})`;
      await sql`insert into organisation_run_credits (tenant_id, runs, expires_at, note) values (${org}, 9, now() - interval '1 day', 'expired')`;
      await sql`insert into organisation_addon_orders (tenant_id, addon, quantity, status, message) values (${org}, 'consulting_hour', 6, 'requested', 'Help with our rollout, please.')`;

      const view = (await admin.get(`/api/organisations/${org}/addons`)).json();
      expect(view.runCredits.left).toBe(54);
      expect(view.runCredits.packs.map((p: { left: number; fromOrder: boolean }) => [p.left, p.fromOrder])).toEqual([
        [4, false],
        [50, true],
      ]);
      expect(
        view.orders.map((o: { addon: string; quantity: number; amountCents: number | null; status: string }) => [
          o.addon,
          o.quantity,
          o.amountCents,
          o.status,
        ]),
      ).toEqual([
        ["consulting_hour", 6, null, "requested"],
        ["factory_runs_25", 2, 11800, "fulfilled"],
      ]);

      expect((await admin.post(`/api/organisations/${org}/run-credits`, { runs: 5, note: " " })).json().error).toBe(
        "validation_failed",
      );
      expect((await admin.post(`/api/organisations/${org}/run-credits`, { runs: 0, note: "None" })).json().error).toBe(
        "validation_failed",
      );
      expect(
        (
          await admin.post("/api/organisations/00000000-0000-4000-8000-000000000000/run-credits", {
            runs: 1,
            note: "Nobody",
          })
        ).statusCode,
      ).toBe(404);
      const auditor = await member(["auditor"]),
        support = await member(["support"]);
      expect((await auditor.get(`/api/organisations/${org}/addons`)).statusCode).toBe(200);
      expect(
        (await auditor.post(`/api/organisations/${org}/run-credits`, { runs: 1, note: "Auditor" })).statusCode,
      ).toBe(403);
      expect((await support.get(`/api/organisations/${org}/addons`)).statusCode).toBe(403);
    }, 60_000);
  });
});
