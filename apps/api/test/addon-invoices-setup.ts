// The set-up of addon-invoices.test.ts: a Stripe stand-in on a local server (its switches owned by the test
// file), the console app on the test database, taking the portal's add-on tables away and back, and helpers
// (an add-on asked for, the log, the invoice lines). Its own file so the test file holds only the cases (under
// the 500-line limit). The bindings are live: the test file calls useAddonInvoicesApp() once at its top, and the
// hooks fill them before the first case runs.
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { connect } from "./db.js";

/** The console key the app seals with; the cases seal rows with it. */
export const consoleKey = Buffer.alloc(32, 9);
/** The one key the Stripe stand-in accepts. */
export const STRIPE_KEY = "sk_test_addons0123456789abcdef";
/** The app's config, made in the beforeAll once the stand-in has its port. */
export let config: ReturnType<typeof loadConfig>;
/** The connection to the test database (set by the beforeAll). */
export let sql: Sql;
/** The app's database handles (set by the beforeAll). */
export let db: Db;
let end: () => Promise<void>;
/** The console app under test (set by the beforeAll). */
export let app: FastifyInstance;

/** The Stripe stand-in on a local server (its switches are the test file's, see StandIn). */
let fake: Server;
/** Every call the stand-in got, in order. */
export const asked: { method: string; path: string; body: URLSearchParams; headers: IncomingHttpHeaders }[] = [];
/** The invoices the stand-in keeps, by id. */
export const invoices = new Map<string, Record<string, unknown>>();
/** The lines on each invoice, as Stripe lists them (it keeps an idempotency key only 24 hours; this stand-in keeps none). */
export const items = new Map<string, Record<string, unknown>[]>();
/**
 * The stand-in's switches, owned by the test file (its cases set them): `failOnce` is a step (the end of a path)
 * it fails once, then clears; `onStep` runs before it answers a call (what the portal does meanwhile).
 */
export interface StandIn {
  failOnce: string | null;
  readonly onStep: ((method: string, path: string) => Promise<void>) | null;
}

async function withoutTables() {
  await sql.unsafe(`drop table if exists organisation_subscription_addons, organisation_run_credit_uses, organisation_run_credits, organisation_addon_orders, organisation_addons cascade;
    alter table organisation_plans drop column if exists addons;
    alter table platform_payments drop constraint if exists platform_payments_kind_check;
    alter table platform_payments add constraint platform_payments_kind_check
      check (kind in ('premium', 'organisation_plan', 'course_order', 'course_feature', 'organisation_sale', 'other'));
    update pricing_plans set quotas = quotas - 'factoryRuns';`);
}

/** Registers the file's hooks: the Stripe stand-in (with the test file's switches), database and app; calls cleared before each case. */
export function useAddonInvoicesApp(standIn: StandIn): void {
  beforeAll(async () => {
    let ids = 0;
    fake = createServer((req, res) => {
      let raw = "";
      req.on("data", (c: Buffer) => (raw += c.toString()));
      req.on("end", async () => {
        const url = new URL(req.url!, "http://local"),
          p = url.pathname,
          body = new URLSearchParams(raw);
        const json = (status: number, value: unknown) =>
          res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
        // A hook that fails answers at once with why: unanswered, the call would only end at the route's
        // 20 s timeout as a "could not be reached".
        if (standIn.onStep)
          try {
            await standIn.onStep(req.method!, p);
          } catch (err) {
            return json(500, { error: { message: `the stand-in's hook failed: ${String(err)}` } });
          }
        asked.push({ method: req.method!, path: p, body, headers: req.headers });
        if (req.headers.authorization !== `Bearer ${STRIPE_KEY}`)
          return json(401, { error: { message: "Invalid API Key provided" } });
        if (standIn.failOnce && p.endsWith(standIn.failOnce)) {
          standIn.failOnce = null;
          return json(500, { error: { message: "Stripe had a hiccup" } });
        }
        const meta = Object.fromEntries(
          [...body].filter(([k]) => k.startsWith("metadata[")).map(([k, v]) => [k.slice(9, -1), v]),
        );
        if (p === "/v1/customers" && req.method === "POST")
          return json(200, { id: `cus_${++ids}`, email: body.get("email"), metadata: meta });
        if (p === "/v1/invoices" && req.method === "POST") {
          const inv = {
            id: `in_${++ids}`,
            status: "draft",
            number: null,
            hosted_invoice_url: null,
            metadata: meta,
            customer: body.get("customer"),
          };
          invoices.set(inv.id, inv);
          return json(200, inv);
        }
        if (p === "/v1/invoiceitems" && req.method === "GET")
          return json(200, { data: items.get(url.searchParams.get("invoice") ?? "") ?? [], has_more: false });
        if (p === "/v1/invoiceitems") {
          const item = {
            id: `ii_${++ids}`,
            invoice: body.get("invoice"),
            description: body.get("description"),
            quantity: Number(body.get("quantity")),
            unit_amount: Number(body.get("unit_amount")),
            metadata: meta,
          };
          items.set(String(item.invoice), [...(items.get(String(item.invoice)) ?? []), item]);
          return json(200, item);
        }
        const m = p.match(/^\/v1\/invoices\/(in_\d+)(\/finalize|\/send)?$/);
        const inv = m ? invoices.get(m[1]!) : undefined;
        if (inv && m![2] === "/finalize")
          Object.assign(inv, {
            status: "open",
            number: `AC-${m![1]}`,
            hosted_invoice_url: `https://invoice.stripe.test/${m![1]}`,
            amount_due: 90000,
          });
        if (inv) return json(200, inv);
        json(404, { error: { message: "No such object" } });
      });
    });
    await new Promise<void>((done) => fake.listen(0, "127.0.0.1", done));
    const base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
    config = {
      ...loadConfig(),
      logLevel: "silent" as const,
      consoleKey,
      payments: { ...loadConfig().payments, stripeUrl: base },
    };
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
    await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
    await sql`delete from platform_stripe`;
    await withoutTables();
    app = await buildApp(config, db);
  });
  afterAll(async () => {
    await sql`delete from platform_stripe`;
    await withoutTables();
    await app.close();
    await end();
    await new Promise((done) => fake.close(done));
  });
  beforeEach(() => {
    asked.length = 0;
  });
}

/** An add-on asked for by that organisation, as the portal records it; its id. */
export const requested = async (org: { id: string; user: string }, addon = "consulting_hour", quantity = 6) =>
  (
    await sql<
      { id: string }[]
    >`insert into organisation_addon_orders (tenant_id, addon, quantity, status, message, created_by)
    values (${org.id}, ${addon}, ${quantity}, 'requested', 'Help with our rollout, please.', ${org.user}) returning id`
  )[0]!.id;
/** The console's log rows with that action. */
export const audit = async (action: string) =>
  (
    await db.admin<
      { detail: Record<string, unknown> }[]
    >`select detail from admin.audit where action = ${action} order by at desc, id desc limit 1`
  )[0]?.detail;
/** The invoice lines of the default add-on asked for (6 consulting hours). */
export const LINES = [{ description: "Consulting, rollout planning", quantity: 6, unitCents: 15000 }];
