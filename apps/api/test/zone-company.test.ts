// Covers the company's calendar in the console and a commission invoice the console issues.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import type { Sql } from "../src/db.js";
import { lastSixMonths } from "../src/dsa.js";
import {
  commissionIssuable,
  issueCommissionCorrection,
  issueCommissionInvoice,
  openPeriod,
} from "../src/marketplace-commission.js";
import { defaultReportYear } from "../src/marketplace-money.js";
import { companyDay, companyMonth, documentDay, issueStamp } from "../src/time/company.js";
import { connect } from "./db.js";
import { atInstant } from "./time.js";

// What the company behind the platform issues counts in its zone, Europe/Helsinki (the portal's ADR 0535, stage 3,
// bundle Z5), in the console as in the portal. Every instant is written out in UTC. Helsinki is +02:00 in winter, one
// hour ahead of Paris: its year begins at 22:00Z on 31 December, Paris's at 23:00Z.

const config = loadConfig();
let sql: Sql;
let core: Sql;
let end: () => Promise<void>;
const tenants: string[] = [];
let n = 0;
const iso = (d: Date) => d.toISOString();

beforeAll(() => {
  const c = connect(config);
  ({ sql, end } = c);
  core = c.db.core;
});
afterAll(async () => {
  if (tenants.length) await sql`delete from tenants where id = any(${tenants}::uuid[])`;
  await end();
});

/** An organisation selling as agency, with one paid order its entries belong to. */
async function agency(): Promise<{ tenantId: string; orderId: string }> {
  const slug = `z5-${++n}-${Date.now()}`;
  const [t] = await sql<{ id: string }[]>`insert into tenants (slug, name) values (${slug}, 'Z5 seller') returning id`;
  tenants.push(t!.id);
  const [u] = await sql<{ id: string }[]>`
    insert into users (tenant_id, email, name, roles) values (${t!.id}, ${`admin@${slug}.test`}, 'Ada', '{org_admin}') returning id`;
  const [c] = await sql<{ id: string }[]>`
    insert into courses (tenant_id, slug, title, created_by) values (${t!.id}, 'z5', 'Z5 course', ${u!.id}) returning id`;
  const [o] = await sql<{ id: string }[]>`
    insert into orders (tenant_id, course_id, amount_cents, currency, status, stripe_account, sale_model)
    values (${t!.id}, ${c!.id}, 10000, 'eur', 'paid', 'platform', 'agency') returning id`;
  return { tenantId: t!.id, orderId: o!.id };
}

const sale = (s: { tenantId: string; orderId: string }, at: string, commission: number) =>
  sql`insert into marketplace_entries (tenant_id, order_id, kind, source_id, gross_cents, commission_cents, share_cents, currency, occurred_at)
    values (${s.tenantId}, ${s.orderId}, 'sale', ${`z5:${s.orderId}:${at}`}, ${commission * 10}, ${commission}, ${commission * 9}, 'eur', ${new Date(at)})`;

describe("the company's calendar in the console", () => {
  it("dates and numbers a document from one instant in Helsinki", async () => {
    await atInstant("2026-12-31T22:30:00Z", () => {
      expect(companyDay()).toBe("2027-01-01");
      expect(issueStamp().year).toBe(2027);
      expect(defaultReportYear()).toBe(2026);
    });
    expect(issueStamp("Europe/Helsinki", new Date("2026-12-31T21:59:59Z")).year).toBe(2026);
    expect(documentDay("UTC", new Date("2026-12-31T23:30:00Z"))).toBe("2026-12-31");
    expect(documentDay("Europe/Helsinki", new Date("2026-12-31T23:30:00Z"))).toBe("2027-01-01 (Europe/Helsinki)");
  });

  it("counts the DSA's six months in Helsinki", () => {
    // 22:30Z on 31 January is 1 February in Helsinki: August to January count.
    expect(lastSixMonths(new Date("2027-01-31T22:30:00Z"))).toEqual([
      "2026-08-01",
      "2026-09-01",
      "2026-10-01",
      "2026-11-01",
      "2026-12-01",
      "2027-01-01",
    ]);
  });

  it("opens a month at its end in Helsinki (F2), bounded by the invoices of its neighbours", () => {
    expect(commissionIssuable("2026-12", new Date("2026-12-31T21:59:59.999Z"))).toBe(false);
    expect(commissionIssuable("2026-12", new Date("2026-12-31T22:00:00Z"))).toBe(true);
    const parisNovember = { start: new Date("2026-10-31T23:00:00Z"), next: new Date("2026-11-30T23:00:00Z") };
    const december = openPeriod("2026-12", new Map([["2026-11", parisNovember]]));
    expect([iso(december.start), iso(december.next)]).toEqual(["2026-11-30T23:00:00.000Z", "2026-12-31T22:00:00.000Z"]);
    const own = companyMonth("2026-12");
    expect([iso(own.start), iso(own.next)]).toEqual(["2026-11-30T22:00:00.000Z", "2026-12-31T22:00:00.000Z"]);
  });
});

describe("a commission invoice the console issues", () => {
  it("sums the hour after a Paris month once and keeps its period, zone and year", async () => {
    const s = await agency();
    await sale(s, "2026-11-30T22:30:00Z", 10); // 23:30 Paris (November), 00:30 Helsinki (December)
    await sale(s, "2026-12-10T10:00:00Z", 1000);
    // November as the portal issued it before Z5, in a Paris session: the migration's trigger keeps that period.
    await sql.begin(async (tx) => {
      await tx`select set_config('TimeZone', 'Europe/Paris', true)`;
      await tx`insert into marketplace_commission_invoices (tenant_id, month, number, gross_cents, tax_cents, rate_bps, currency)
        values (${s.tenantId}, '2026-11-01'::date, ${`COM-Z5-${s.orderId.slice(0, 8)}`}, 10, 0, 0, 'eur')`;
    });
    expect(await atInstant("2026-12-31T21:59:59Z", () => issueCommissionInvoice(sql, s.tenantId, "2026-12"))).toBe(
      null,
    );
    const issued = await atInstant("2027-01-05T12:00:00Z", () => issueCommissionInvoice(sql, s.tenantId, "2026-12"));
    expect(issued).not.toBe(null);
    const [row] = await sql<
      { grossCents: number; number: string; timeZone: string; periodStart: Date; periodEnd: Date }[]
    >`
      select gross_cents, number, time_zone, period_start, period_end from marketplace_commission_invoices where id = ${issued!.id}`;
    expect(row).toMatchObject({ grossCents: 1000, timeZone: "Europe/Helsinki" });
    expect(row!.number).toMatch(/^COM-2027-\d{5}$/);
    expect([iso(row!.periodStart), iso(row!.periodEnd)]).toEqual([
      "2026-11-30T23:00:00.000Z",
      "2026-12-31T22:00:00.000Z",
    ]);
    // Issued once.
    expect(await atInstant("2027-01-06T12:00:00Z", () => issueCommissionInvoice(sql, s.tenantId, "2026-12"))).toEqual(
      issued,
    );
  });
});

describe("a sale reported after its month's invoice (the portal's ADR 0552)", () => {
  it("gets a corrective invoice for that month: its own number in the year of its date, the month's period and rate", async () => {
    const s = await agency();
    await sale(s, "2026-12-10T10:00:00Z", 100);
    const december = await atInstant("2026-12-31T22:10:00Z", () => issueCommissionInvoice(sql, s.tenantId, "2026-12"));
    await sql`update marketplace_commission_invoices set rate_bps = 2200 where id = ${december!.id}`;
    // Nothing late yet: no correction.
    expect(await atInstant("2026-12-31T22:20:00Z", () => issueCommissionCorrection(sql, s.tenantId, "2026-12"))).toBe(
      null,
    );
    await sale(s, "2026-12-31T21:00:00Z", 30); // 23:00 on New Year's Eve in Helsinki, reported at 00:30
    const [a, b] = await atInstant("2026-12-31T22:30:00Z", () =>
      Promise.all([
        issueCommissionCorrection(sql, s.tenantId, "2026-12"),
        issueCommissionCorrection(sql, s.tenantId, "2026-12"),
      ]),
    );
    expect([a, b].filter(Boolean)).toHaveLength(1);
    const rows = await sql<
      { number: string; grossCents: number; rateBps: number; corrects: boolean; periodEnd: Date }[]
    >`select number, gross_cents, rate_bps, corrects_id is not null as corrects, period_end
      from marketplace_commission_invoices where tenant_id = ${s.tenantId} order by issued_at`;
    expect(rows.map((r) => [r.grossCents, r.rateBps, r.corrects, iso(r.periodEnd)])).toEqual([
      [100, 2200, false, "2026-12-31T22:00:00.000Z"],
      [30, 2200, true, "2026-12-31T22:00:00.000Z"],
    ]);
    expect(rows[1]!.number).toMatch(/^COM-2027-\d{5}$/);
  });
});

describe("the trigger with the console's own role (the portal's migration 0546)", () => {
  it("puts the entries on an invoice the core role inserts as a console from before, and lets it set the amount", async () => {
    const s = await agency();
    await sale(s, "2026-11-10T10:00:00Z", 40);
    // As the console from before the migration wrote it: a plain insert, as academy_admin_core, not the owner.
    const [row] = await core<{ id: string }[]>`
      insert into marketplace_commission_invoices (tenant_id, month, number, gross_cents, tax_cents, rate_bps, currency, period_start, period_end)
      values (${s.tenantId}, '2026-11-01', ${`COM-OLD-${s.orderId.slice(0, 8)}`}, 40, 0, 0, 'eur', '2026-10-31T22:00:00Z', '2026-11-30T22:00:00Z')
      returning id`;
    const [on] = await sql<{ n: number }[]>`
      select count(*)::int as n from marketplace_entries where commission_invoice_id = ${row!.id}`;
    expect(on!.n).toBe(1);
    // The console of now writes the amount after the insert: its role may.
    await core`update marketplace_commission_invoices set gross_cents = 40 where id = ${row!.id}`;
    expect(await atInstant("2026-12-03T08:00:00Z", () => issueCommissionCorrection(core, s.tenantId, "2026-11"))).toBe(
      null,
    );
  });
});

/** The refund of the organisation's order, booked at `at` (its commission comes back). */
const refund = (s: { tenantId: string; orderId: string }, at: string, commission: number) =>
  sql`insert into marketplace_entries (tenant_id, order_id, kind, source_id, gross_cents, commission_cents, share_cents, currency, occurred_at)
    values (${s.tenantId}, ${s.orderId}, 'refund', ${`refund:${s.orderId}:${at}`}, ${-commission * 10}, ${-commission}, ${-commission * 9}, 'eur', ${new Date(at)})`;

describe("a month below nothing gets a credit note (the portal's ADR 0552 addendum)", () => {
  it("names the invoice of the refunded sale, at its rate; a month of exactly nothing gets none", async () => {
    const s = await agency();
    await sale(s, "2026-10-10T10:00:00Z", 100);
    const october = await atInstant("2026-11-02T08:00:00Z", () => issueCommissionInvoice(sql, s.tenantId, "2026-10"));
    await sql`update marketplace_commission_invoices set rate_bps = 2200, note = 'Rate of October' where id = ${october!.id}`;
    await refund(s, "2026-11-12T10:00:00Z", 100);
    const credit = await atInstant("2026-12-02T08:00:00Z", () => issueCommissionInvoice(sql, s.tenantId, "2026-11"));
    const [row] = await sql<{ grossCents: number; taxCents: number; rateBps: number; note: string; refs: string[] }[]>`
      select i.gross_cents, i.tax_cents, i.rate_bps, i.note,
        array(select c.number from marketplace_commission_credit_refs r join marketplace_commission_invoices c on c.id = r.invoice_id
              where r.credit_id = i.id) as refs
      from marketplace_commission_invoices i where i.id = ${credit!.id}`;
    const [o] = await sql<
      { number: string }[]
    >`select number from marketplace_commission_invoices where id = ${october!.id}`;
    expect(row).toEqual({
      grossCents: -100,
      taxCents: Math.round((-100 * 2200) / 12200),
      rateBps: 2200,
      note: "Rate of October",
      refs: [o!.number],
    });
    // December: a sale and its refund, exactly nothing.
    const z = await agency();
    await sale(z, "2026-12-05T10:00:00Z", 50);
    await refund(z, "2026-12-20T10:00:00Z", 50);
    expect(await atInstant("2027-01-02T08:00:00Z", () => issueCommissionInvoice(sql, z.tenantId, "2026-12"))).toBe(
      null,
    );
  });
});
