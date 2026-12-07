/**
 * The console's scheduler of the marketplace's payout runs (ADR 0009): when a run is due, that it
 * prepares, reminds and releases as the settings say, and that it is the only scheduler running
 * while `platform_settings.payoutScheduler` says `console` (the portal's own test has the other half).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { prepareRun, releaseRun, RUN_PROVIDERS } from "../src/marketplace-money.js";
import { payoutScheduler, runDue, savePayoutScheduler, sweepPayoutRuns } from "../src/marketplace-scheduler.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";
import { keepMarketplaceSettings } from "./marketplace-kept.js";

let config: ReturnType<typeof loadConfig>;
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
let n = 0;
const errors: unknown[] = [];
const log = { error: (o: unknown) => void errors.push(o) };

/** Puts the marketplace's settings back as this file found them (set in beforeAll). */
let putBack: (() => Promise<void>) | undefined;

beforeAll(async () => {
  config = { ...loadConfig(), logLevel: "silent" as const };
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
  await sql`insert into platform_marketplace (id) values (true) on conflict do nothing`;
  putBack = await keepMarketplaceSettings(sql);
  app = await buildApp(config, db);
}, 120000);
afterAll(async () => {
  try {
    await sql`delete from platform_settings where key = 'payoutScheduler'`;
    // The cases leave the marketplace switched on: put back what this file found (marketplace-kept.ts).
    await putBack?.();
  } finally {
    await app.close();
    await end();
  }
});

async function member(roles: Role[]) {
  const email = `sch${++n}-${Date.now()}@example.test`;
  const origin = config.origin;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    put: (url: string, payload: object = {}) =>
      app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
  };
}

/** The marketplace as the settings of a test want it. */
async function settings(o: {
  release?: "approval" | "automatic";
  providers?: string[];
  interval?: "weekly" | "monthly";
  enabled?: boolean;
}) {
  await sql`update platform_marketplace set enabled = ${o.enabled ?? true}, allow_own = true, allow_marketplace = true, sale_model = 'resale',
    payout_release = ${o.release ?? "approval"}, payout_interval = ${o.interval ?? "monthly"}, payout_minimum_cents = 500,
    providers = ${o.providers ?? ["manual", "mollie"]}::text[], hold_days = 0,
    seller_required = array['legal_name', 'address', 'country', 'tax_number', 'iban']::text[]`;
}
/** No run waits and none counts for this week or month: every provider's next run is due. */
async function makeDue() {
  await sql`update marketplace_payouts set status = 'cancelled' where run_id in (select id from marketplace_payout_runs where status = 'prepared')`;
  await sql`update marketplace_payout_runs set status = 'cancelled', cancelled_at = now() where status = 'prepared'`;
  await sql`update marketplace_payout_runs set prepared_at = prepared_at - interval '3 months'`;
}
/** An organisation owed 50 € at once, paid by the manual way, whose seller data is complete or missing. */
async function owed(complete: boolean) {
  const slug = `sched-${++n}-${Date.now()}`;
  const [t] = await sql<
    { id: string }[]
  >`insert into tenants (slug, name) values (${slug}, ${`Org ${n}`}) returning id`;
  await sql`insert into marketplace_sellers (tenant_id, legal_name, country, address_line1, postal_code, city, tax_number, iban, self_billing_agreed_at)
    values (${t!.id}, 'Sched Ltd', 'EE', 'Tartu mnt 1', '10117', 'UTC', ${complete ? "enc:v1:x" : null}, ${complete ? "enc:v1:x" : null}, now())`;
  await sql`insert into organisation_payments (tenant_id, payout_provider) values (${t!.id}, 'manual')`;
  await sql`insert into marketplace_entries (tenant_id, kind, source_id, share_cents, currency, available_at, occurred_at)
    values (${t!.id}, 'sale', ${`sched:${slug}`}, 5000, 'eur', now() - interval '1 hour', now() - interval '1 hour')`;
  return t!.id;
}
const runsOf = (provider: string) =>
  sql<
    { id: string; status: string; preparedBy: string | null }[]
  >`select id, status, prepared_by from marketplace_payout_runs where provider = ${provider} and status <> 'cancelled' and prepared_at > now() - interval '1 day'`;
const jobsOf = (kind: string, runId: string) =>
  sql<
    { status: string; requestedBy: string }[]
  >`select status, requested_by from platform_jobs where kind = ${kind} and payload->>'runId' = ${runId}`;
const deps = () => ({ sql: db.core, auth: new Auth(db.admin, config), config });

describe("the scheduled payout runs", () => {
  it("says when a provider's run is due: the marketplace on, the provider in use, no run waiting, none this period", async () => {
    await settings({});
    await makeDue();
    expect(await runDue(db.core, "manual")).toBe(true);
    expect(await runDue(db.core, "stripe")).toBe(false);
    await settings({ enabled: false });
    expect(await runDue(db.core, "manual")).toBe(false);
    await settings({});
    const { runId } = await prepareRun(db.core, "manual");
    expect(await runDue(db.core, "manual")).toBe(false);
    // Released this month, or cancelled: a cancelled run doesn't count, a released one does.
    await sql`update marketplace_payout_runs set status = 'cancelled', cancelled_at = now() where id = ${runId}`;
    expect(await runDue(db.core, "manual")).toBe(true);
    await sql`update marketplace_payout_runs set status = 'released', cancelled_at = null where id = ${runId}`;
    expect(await runDue(db.core, "manual")).toBe(false);
    await sql`update marketplace_payout_runs set prepared_at = now() - interval '3 months' where id = ${runId}`;
    expect(await runDue(db.core, "manual")).toBe(true);
  });

  it("does nothing while the switch is portal or missing, and the console's timer takes over when it says console", async () => {
    await settings({});
    await makeDue();
    await sql`delete from platform_settings where key = 'payoutScheduler'`;
    expect(await payoutScheduler(db.core)).toBe("portal");
    await owed(true);
    expect(await sweepPayoutRuns(deps(), log)).toEqual([]);
    await savePayoutScheduler(db.core, "portal");
    expect(await sweepPayoutRuns(deps(), log)).toEqual([]);
    expect(await runsOf("manual")).toEqual([]);

    await savePayoutScheduler(db.core, "console");
    const out = await sweepPayoutRuns(deps(), log);
    expect(errors).toEqual([]);
    // Manual and Mollie were due; the manual run holds what is owed, approval is left to accounting.
    expect(out.map((o) => o.provider)).toEqual(["manual", "mollie"]);
    expect(out.every((o) => o.released === null)).toBe(true);
    const [run] = await runsOf("manual");
    expect(run).toMatchObject({ status: "prepared", preparedBy: null });
    const prepared = await sql<{ status: string }[]>`select status from marketplace_payouts where run_id = ${run!.id}`;
    expect(prepared.some((p) => p.status === "prepared")).toBe(true);
    const [logged] = await sql<
      { detail: Record<string, unknown>; staffId: string | null }[]
    >`select detail, staff_id from admin.audit where action = 'payout_run_prepared' and detail->>'runId' = ${run!.id}`;
    expect(logged).toMatchObject({ staffId: null, detail: { provider: "manual", scheduled: true } });
    // A look again prepares nothing twice: a run waits, and one was made for this period.
    expect(await sweepPayoutRuns(deps(), log)).toEqual([]);
    await savePayoutScheduler(db.core, "portal");
  });

  it("asks the portal to remind the sellers it withheld, once per run", async () => {
    await settings({ providers: ["manual"] });
    await makeDue();
    await owed(false);
    await savePayoutScheduler(db.core, "console");
    const [out] = await sweepPayoutRuns(deps(), log);
    expect(out!.withheld).toBeGreaterThan(0);
    const jobs = await jobsOf("remind_sellers", out!.runId);
    expect(jobs).toEqual([{ status: "queued", requestedBy: "payout-scheduler" }]);
    // A reminder asked for by hand afterwards is refused as asked already (the route's own rule).
    await settings({ providers: ["manual"] });
    expect((await jobsOf("remind_sellers", out!.runId)).length).toBe(1);
    await savePayoutScheduler(db.core, "portal");
  });

  it("releases at once where the setting says automatic: its own runs here, the portal's through a job", async () => {
    await settings({ release: "automatic", providers: ["manual", "mollie"] });
    await makeDue();
    const tenantId = await owed(true);
    await savePayoutScheduler(db.core, "console");
    const out = await sweepPayoutRuns(deps(), log);
    expect(errors).toEqual([]);
    const manual = out.find((o) => o.provider === "manual")!;
    expect(manual.released).toBe("here");
    const [run] = await sql<
      { status: string }[]
    >`select status from marketplace_payout_runs where id = ${manual.runId}`;
    expect(run!.status).toBe("released");
    const [payout] = await sql<
      { status: string; amountCents: number; statementNumber: string }[]
    >`select status, amount_cents, statement_number from marketplace_payouts where run_id = ${manual.runId} and tenant_id = ${tenantId}`;
    expect(payout).toMatchObject({
      status: "released",
      amountCents: 5000,
      statementNumber: expect.stringMatching(/^MP-/),
    });
    const [audited] = await sql<
      { action: string; details: Record<string, unknown> }[]
    >`select action, details from audit_log where tenant_id = ${tenantId} and action = 'operator.payout_released'`;
    expect(audited!.details).toMatchObject({ operator: "payout-scheduler", status: "released", amountCents: 5000 });
    // Mollie's run is the portal's to release: asked as a job, the run stays prepared until it does.
    const mollie = out.find((o) => o.provider === "mollie")!;
    expect(mollie.released).toBe("asked");
    expect(await jobsOf("payout_run_release", mollie.runId)).toEqual([
      { status: "queued", requestedBy: "payout-scheduler" },
    ]);
    const [mollieRun] = await sql<
      { status: string }[]
    >`select status from marketplace_payout_runs where id = ${mollie.runId}`;
    expect(mollieRun!.status).toBe("prepared");
    await savePayoutScheduler(db.core, "portal");
    await makeDue();
  });

  it("is switched by the platform's administrators only, and every switch is in the log", async () => {
    const admin = await member(["admin"]);
    const accounting = await member(["accounting"]);
    const support = await member(["support"]);
    await sql`delete from platform_settings where key = 'payoutScheduler'`;
    expect((await accounting.get("/api/marketplace/scheduler")).json()).toEqual({ scheduler: "portal" });
    expect((await support.get("/api/marketplace/scheduler")).statusCode).toBe(403);
    expect((await accounting.put("/api/marketplace/scheduler", { scheduler: "console" })).statusCode).toBe(403);
    expect((await admin.put("/api/marketplace/scheduler", { scheduler: "nobody" })).statusCode).toBe(400);
    expect((await admin.put("/api/marketplace/scheduler", { scheduler: "console" })).json()).toEqual({
      scheduler: "console",
    });
    expect(await payoutScheduler(db.core)).toBe("console");
    expect((await admin.get("/api/marketplace/scheduler")).json()).toEqual({ scheduler: "console" });
    const [logged] = await sql<
      { n: number }[]
    >`select count(*)::int as n from admin.audit where action = 'payout_scheduler_set' and detail = ${sql.json({ from: "portal", to: "console" })}`;
    expect(logged!.n).toBeGreaterThan(0);
    expect((await admin.put("/api/marketplace/scheduler", { scheduler: "portal" })).json()).toEqual({
      scheduler: "portal",
    });
  });

  it("prepares with every entry booked just before, and releases every entry up to the cutoff, to the microsecond (ADR 0016)", async () => {
    await settings({});
    await makeDue();
    const tenant = await owed(true);
    // Booked a moment before the run: inside, whatever millisecond it fell in.
    await sql`insert into marketplace_entries (tenant_id, kind, source_id, share_cents, currency) values (${tenant}, 'adjustment', ${`just-before:${tenant}`}, 700, 'eur')`;
    const { runId } = await prepareRun(db.core, "manual");
    const [prepared] = await sql<{ amountCents: number }[]>`
      select amount_cents from marketplace_payouts where run_id = ${runId} and tenant_id = ${tenant}`;
    expect(prepared).toEqual({ amountCents: 5700 });
    // The cutoff and an entry in the same millisecond, the entry 56 µs earlier: released with it;
    // read into a JS Date the cutoff would end at .123 and leave it out. One 44 µs later stays out.
    await sql`update marketplace_payout_runs set cutoff = '2026-11-30 10:00:00.123456+00' where id = ${runId}`;
    await sql`update marketplace_entries set available_at = '2026-11-30 10:00:00.123400+00' where source_id = ${`just-before:${tenant}`}`;
    await sql`insert into marketplace_entries (tenant_id, kind, source_id, share_cents, currency, available_at) values
      (${tenant}, 'adjustment', ${`just-after:${tenant}`}, 50, 'eur', '2026-11-30 10:00:00.123500+00')`;
    await releaseRun(db.core, runId);
    const entries = await sql<{ sourceId: string; inRun: boolean }[]>`
      select source_id, payout_id is not null as "inRun" from marketplace_entries
      where tenant_id = ${tenant} and kind = 'adjustment' order by source_id`;
    expect(entries).toEqual([
      { sourceId: `just-after:${tenant}`, inRun: false },
      { sourceId: `just-before:${tenant}`, inRun: true },
    ]);
  });

  it("covers every provider the portal's runs do", () => {
    expect([...RUN_PROVIDERS]).toEqual(["manual", "stripe", "mollie", "mangopay", "adyen", "viva"]);
  });
});
