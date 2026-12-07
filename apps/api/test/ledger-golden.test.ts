/**
 * The console's side of the payments ledger's golden fixture (ADR 0024): the portal makes a row of
 * platform_payments from each of the fixture's events as its webhook gets them; the console's
 * backfill reads the same Stripe objects back from Stripe's lists and must make exactly the
 * fixture's rows. The cases are the ones the console had drifted on: a subscription's owner found
 * through its metadata before its Checkout stored the subscription, ids that are no UUID (no cast
 * error, no row or no owner), and add-ons named `addon × quantity`.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { backfillPlatformPayments } from "../src/finance-ledger.js";
import { connect, regrant } from "./db.js";

type Obj = Record<string, any>;
interface Row {
  kind: string;
  account: string | null;
  tenant: string | null;
  paymentIntent: string | null;
  email: string | null;
  name: string | null;
  description: string;
  amountCents: number;
  taxCents: number;
  refundedCents: number;
  currency: string;
  status: string;
  invoiceUrl: string | null;
  invoicePdf: string | null;
  live: boolean;
  occurredAt: string;
}
const golden = JSON.parse(readFileSync(new URL("./fixtures/ledger-golden.json", import.meta.url), "utf8")) as {
  seed: {
    accounts: { key: string; id: string; email: string }[];
    tenants: { key: string; id: string; slug: string }[];
    premium: { id: string; account: string; subscriptionId: string | null }[];
    plans: { id: string; tenant: string; plan: string; subscriptionId: string | null }[];
    addonOrders: { id: string; tenant: string; addon: string; quantity: number }[];
  };
  events: { case: string; type: string; object: Obj }[];
  expected: Record<string, Row | null>;
};

/** Where the backfill finds each event's object: the Stripe list it reads (finance-ledger.ts). */
const LIST: Record<string, string> = {
  "invoice.paid": "/v1/invoices?status=paid",
  "invoice.voided": "/v1/invoices?status=void",
  "invoice.marked_uncollectible": "/v1/invoices?status=uncollectible",
  "checkout.session.completed": "/v1/checkout/sessions?status=complete",
  "charge.refunded": "/v1/charges",
};
const KEY = "sk_test_ledgergolden0123456789";

let db: Db;
let sql: Sql;
let end: () => Promise<void>;
let fake: Server;
let base: string;
let laid = false;
const ids = new Map<string, string>();

beforeAll(async () => {
  fake = createServer((req, res) => {
    const url = new URL(req.url!, "http://local");
    url.searchParams.delete("limit");
    const list = `${url.pathname}${url.search}`;
    const data =
      req.headers.authorization === `Bearer ${KEY}`
        ? golden.events.filter((e) => LIST[e.type] === list).map((e) => e.object)
        : null;
    res
      .writeHead(data ? 200 : 401, { "content-type": "application/json" })
      .end(JSON.stringify(data ? { object: "list", data, has_more: false } : { error: { message: "no" } }));
  });
  await new Promise<void>((done) => fake.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;

  const config = { ...loadConfig(), logLevel: "silent" as const };
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  // The add-ons' tables come with a newer portal; an earlier test file may have taken them away.
  const [t] = await sql<{ table: string | null }[]>`select to_regclass('organisation_addon_orders')::text as table`;
  if (!t!.table) {
    await sql.unsafe(await readFile(new URL("./portal-addons-schema.sql", import.meta.url), "utf8"));
    await regrant(sql);
    laid = true;
  }
  // The core schema comes without the portal's seed rows; these are the ones the test needs.
  await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
  await sql`insert into pricing_plans (key, position, monthly_cents, learners) values ('business', 3, 0, 0) on conflict do nothing`;
  await sql`insert into organisation_addons (key, kind, position, once_cents, max_quantity) values ('consulting_hour', 'on_request', 7, 15000, 200)
    on conflict do nothing`;

  const s = golden.seed;
  await sql`delete from platform_payments where stripe_id = any(${Object.keys(golden.expected)})`;
  await sql`delete from organisation_addon_orders where id = any(${s.addonOrders.map((o) => o.id)})`;
  await sql`delete from organisation_subscriptions where id = any(${s.plans.map((p) => p.id)})`;
  await sql`delete from premium_subscriptions where id = any(${s.premium.map((p) => p.id)})`;
  for (const a of s.accounts) {
    await sql`insert into accounts (id, email, name) values (${a.id}, ${a.email}, 'Golden Learner') on conflict (id) do nothing`;
    ids.set(a.key, a.id);
  }
  for (const o of s.tenants) {
    await sql`insert into tenants (id, slug, name) values (${o.id}, ${o.slug}, 'Ledger Golden Ltd') on conflict (id) do nothing`;
    ids.set(o.key, o.id);
  }
  for (const p of s.premium)
    await sql`insert into premium_subscriptions (id, account_id, interval, amount_cents, currency, subscription_id, status, terms_url, terms_accepted_at)
      values (${p.id}, ${ids.get(p.account)!}, 'month', 2490, 'eur', ${p.subscriptionId}, 'active', 'https://academy.test/terms', '2025-11-30T12:00:00Z')`;
  for (const p of s.plans)
    await sql`insert into organisation_subscriptions (id, tenant_id, plan, interval, amount_cents, currency, subscription_id, status)
      values (${p.id}, ${ids.get(p.tenant)!}, ${p.plan}, 'month', 49000, 'eur', ${p.subscriptionId}, 'pending')`;
  for (const o of s.addonOrders)
    await sql`insert into organisation_addon_orders (id, tenant_id, addon, quantity, status) values (${o.id}, ${ids.get(o.tenant)!}, ${o.addon}, ${o.quantity}, 'requested')`;
}, 120000);

afterAll(async () => {
  await sql`delete from platform_payments where stripe_id = any(${Object.keys(golden.expected)})`;
  if (laid)
    await sql.unsafe(`drop table if exists organisation_subscription_addons, organisation_run_credit_uses, organisation_run_credits, organisation_addon_orders, organisation_addons cascade;
      alter table organisation_plans drop column if exists addons;
      alter table platform_payments drop constraint if exists platform_payments_kind_check;
      alter table platform_payments add constraint platform_payments_kind_check
        check (kind in ('premium', 'organisation_plan', 'course_order', 'course_feature', 'organisation_sale', 'other'));
      update pricing_plans set quotas = quotas - 'factoryRuns';`);
  await end();
  await new Promise((done) => fake.close(done));
});

describe("the payments ledger's golden fixture", () => {
  it("every event the backfill can read is one of its lists", () => {
    for (const e of golden.events) expect(LIST[e.type], e.case).toBeDefined();
  });

  it("the backfill makes exactly the fixture's rows from the same Stripe objects, as the portal's webhook does", async () => {
    const invoices = golden.events.filter((e) => e.type.startsWith("invoice.")).length;
    const sessions = golden.events.filter((e) => e.type.startsWith("checkout.session.")).length;
    const made = Object.values(golden.expected).filter(Boolean).length;
    // Through the console's own connection, with the rights it has on a server.
    expect(await backfillPlatformPayments(db.core, { apiUrl: base, secretKey: KEY })).toEqual({
      invoices,
      sessions,
      recorded: made,
    });

    const rows = await sql<(Omit<Row, "account" | "tenant" | "occurredAt"> & Obj)[]>`
      select stripe_id, kind, account_id, tenant_id, payment_intent, customer_email, customer_name, description, amount_cents,
        tax_cents, refunded_cents, currency, status, invoice_url, invoice_pdf, live, occurred_at
      from platform_payments where stripe_id = any(${Object.keys(golden.expected)})`;
    const names = new Map([...ids].map(([key, id]) => [id, key]));
    const got = Object.fromEntries(
      rows.map((r) => [
        r.stripeId,
        {
          kind: r.kind,
          account: r.accountId ? (names.get(r.accountId) ?? r.accountId) : null,
          tenant: r.tenantId ? (names.get(r.tenantId) ?? r.tenantId) : null,
          paymentIntent: r.paymentIntent,
          email: r.customerEmail,
          name: r.customerName,
          description: r.description,
          amountCents: r.amountCents,
          taxCents: r.taxCents,
          refundedCents: r.refundedCents,
          currency: r.currency,
          status: r.status,
          invoiceUrl: r.invoiceUrl,
          invoicePdf: r.invoicePdf,
          live: r.live,
          occurredAt: (r.occurredAt as Date).toISOString(),
        },
      ]),
    );
    for (const [id, row] of Object.entries(golden.expected)) expect(got[id] ?? null, id).toEqual(row);

    // Read again, nothing changes.
    await backfillPlatformPayments(db.core, { apiUrl: base, secretKey: KEY });
    const again = await sql<{ n: number }[]>`
      select count(*)::int as n from platform_payments where stripe_id = any(${Object.keys(golden.expected)})`;
    expect(again[0]!.n).toBe(made);
  });
});
