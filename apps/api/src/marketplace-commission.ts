import type postgres from "postgres";
import type { Sql } from "./db.js";
import { invoicePdf, organisationParty, platformParty } from "./marketplace-documents.js";
import { balances, rateFor, taxIn } from "./marketplace-money.js";
import { addDaysLocal } from "./time/calendar.js";
import { now } from "./time/clock.js";
import {
  addMonthKeys,
  companyMonth,
  companyPeriod,
  documentDay,
  issueStamp,
  isMonthKey,
  type MonthKey,
} from "./time/company.js";
import { zoneOf } from "./time/zones.js";

type Fragment = postgres.PendingQuery<postgres.Row[]>;

/**
 * The commission invoices to organisations selling as agency, as the portal issues them (its
 * payments/commission-period.ts and commission-invoices.ts, keep them equal; the portal's ADR 0535 Z5, ADR 0552). A
 * month is the company's month (UTC). Each invoice stores the period it sums, and an open month starts
 * where the invoice of the month before ends and ends where the invoice of the month after starts, so the invoices
 * from before (summed in the platform zone) and the new ones sum every sale exactly once.
 */

/**
 * How long after its end a month can be invoiced: not at all, a month ends at its end (24:00 in UTC on its last
 * day; the user's decision F2 of 03.12.2026, the portal's ADR 0535 Z5). The portal has the same value. A payment whose
 * notice comes after the month's invoice gets a corrective invoice for that month (the portal's ADR 0552).
 */
export const COMMISSION_GRACE_DAYS = 0;

/** The instant from which a month's commission invoice can be issued. */
export const commissionIssuableFrom = (month: MonthKey): Date =>
  addDaysLocal(zoneOf("company"), companyMonth(month).next, COMMISSION_GRACE_DAYS);

/** Whether a month's commission invoice can be issued at `at` (now by default). */
export const commissionIssuable = (month: MonthKey, at: Date = now()): boolean =>
  at.getTime() >= commissionIssuableFrom(month).getTime();

/** The period an invoice sums: [start, next). */
export interface CommissionPeriod {
  start: Date;
  next: Date;
}

/** The periods of an organisation's commission invoices issued so far, by month (a correction has its month's). */
async function issuedPeriods(sql: Sql, tenantId: string): Promise<Map<MonthKey, CommissionPeriod>> {
  const rows = await sql<{ month: string; periodStart: Date; periodEnd: Date }[]>`
    select to_char(month, 'YYYY-MM') as month, period_start, period_end
    from marketplace_commission_invoices where tenant_id = ${tenantId} and corrects_id is null`;
  return new Map(rows.map((r) => [r.month, { start: r.periodStart, next: r.periodEnd }]));
}

/** The period an open month sums: its company month, bounded by the invoices of the months before and after. */
export function openPeriod(month: MonthKey, issued: Map<MonthKey, CommissionPeriod>): CommissionPeriod {
  const own = companyMonth(month);
  const before = issued.get(addMonthKeys(month, -1));
  const after = issued.get(addMonthKeys(month, 1));
  return { start: before?.next ?? own.start, next: after?.start ?? own.next };
}

/**
 * SQL: the late bookings a corrective invoice of an issued month would hold (`marketplace_entries e join orders o`):
 * the organisation's sales as agency with a commission, booked in the period, on no invoice yet, and booked since the
 * platform setting commissionCorrectionsFrom (none: every one). Writing an invoice puts its entries on it by the
 * database's trigger (the portal's migration 0546): that is the rule; this only says whether there are any. The
 * portal's lateEntriesSql says the same.
 */
const periodEntriesSql = (sql: Sql, tenantId: string, period: CommissionPeriod): Fragment =>
  sql`e.tenant_id = ${tenantId} and o.sale_model = 'agency' and e.commission_cents <> 0 and e.commission_invoice_id is null
    and e.occurred_at >= ${period.start} and e.occurred_at < ${period.next}`;

const lateEntriesSql = (sql: Sql, tenantId: string, period: CommissionPeriod): Fragment =>
  sql`${periodEntriesSql(sql, tenantId, period)}
    and e.created_at >= coalesce(
      (select case when jsonb_typeof(value) = 'string' then (value #>> '{}')::timestamptz end
       from platform_settings where key = 'commissionCorrectionsFrom'), '-infinity'::timestamptz)`;

/** The next number of a seller's invoices in a year (shared with the portal's numbering): the year of the date. */
async function nextNumber(sql: Sql, scope: string, prefix: string, year: number): Promise<string> {
  const [r] = await sql<{ last: number }[]>`
    insert into marketplace_invoice_numbers (scope, year, last) values (${scope}, ${year}, 1)
    on conflict (scope, year) do update set last = marketplace_invoice_numbers.last + 1 returning last`;
  return `${prefix}-${year}-${String(r!.last).padStart(5, "0")}`;
}

/** The month's own invoice (not a correction) of an organisation. */
const invoiceOf = async (sql: Sql, tenantId: string, month: MonthKey) =>
  (
    await sql<{ id: string }[]>`select id from marketplace_commission_invoices
      where tenant_id = ${tenantId} and month = ${`${month}-01`}::date and corrects_id is null`
  )[0] ?? null;

/** Rolls an invoice's transaction back: nothing to invoice, its number given back. */
class NothingToInvoice extends Error {}

type Rate = { rateBps: number; note: string | null };
type InvoiceOf = { tenantId: string; month: MonthKey; period: CommissionPeriod; rate: Rate; correctsId: string | null };
/** An entry of a credit note's month, with the rate and the invoice of the sale it refunds (none for a sale). */
type CreditEntry = { id: string; commission: number; rateBps: number; note: string | null; originalId: string | null };

/** Draws an invoice's number and inserts it, as the portal does; the trigger puts the period's entries on it. */
async function insertInvoice(t: Sql, invoice: InvoiceOf): Promise<{ id: string }> {
  // zone: company – the invoice's date and the year of its number from one instant in the company's zone
  const stamp = issueStamp();
  const number = await nextNumber(t, "platform-commission", "COM", stamp.year);
  const { tenantId, month, period, rate, correctsId } = invoice;
  const [row] = await t<{ id: string }[]>`
    insert into marketplace_commission_invoices (tenant_id, month, number, gross_cents, tax_cents, rate_bps, currency, note, issued_at, time_zone, period_start, period_end, corrects_id)
    values (${tenantId}, ${`${month}-01`}::date, ${number}, 0, 0, ${rate.rateBps}, 'eur', ${rate.note},
            ${stamp.at}, ${stamp.zone}, ${period.start}, ${period.next}, ${correctsId})
    returning id`;
  if (!row) throw new Error("the commission invoice was not written");
  return row;
}

/** Takes an invoice's amount, tax and currency from the entries on it; NothingToInvoice where `keep` refuses it. */
async function settle(t: Sql, id: string, rateBps: number, keep: (commission: number) => boolean): Promise<void> {
  const [sum = { commission: 0, currency: null }] = await t<{ commission: number; currency: string | null }[]>`
    select coalesce(sum(commission_cents), 0)::int as commission, min(currency) as currency
    from marketplace_entries where commission_invoice_id = ${id}`;
  if (!keep(sum.commission)) throw new NothingToInvoice();
  await t`update marketplace_commission_invoices set gross_cents = ${sum.commission},
    tax_cents = ${taxIn(sum.commission, rateBps)}, currency = ${sum.currency ?? "eur"} where id = ${id}`;
}

/**
 * Writes an invoice of a period, as the portal does: draws its number, inserts it (the trigger puts the entries on
 * it), and takes its amount, tax and currency from those entries. Throws NothingToInvoice where `keep` refuses it.
 */
async function writeInvoice(
  t: Sql,
  invoice: InvoiceOf,
  keep: (commission: number) => boolean,
): Promise<{ id: string }> {
  const row = await insertInvoice(t, invoice);
  await settle(t, row.id, invoice.rate.rateBps, keep);
  return row;
}

/** The commission of a period's entries on no invoice yet (the portal's commissionIn). */
async function commissionIn(t: Sql, tenantId: string, period: CommissionPeriod): Promise<number> {
  const [sum] = await t<{ commission: number }[]>`
    select coalesce(sum(e.commission_cents), 0)::int as commission
    from marketplace_entries e join orders o on o.id = e.order_id where ${periodEntriesSql(t, tenantId, period)}`;
  return sum?.commission ?? 0;
}

/**
 * Whether a month below nothing gets a credit note (the portal's ADR 0552 addendum, QF3): months that end after the
 * rollout, the moment of commissionCorrectionsFrom; none set, every month.
 */
async function creditable(t: Sql, month: MonthKey): Promise<boolean> {
  const [row] = await t<{ at: Date | null }[]>`
    select case when jsonb_typeof(value) = 'string' then (value #>> '{}')::timestamptz end as at
    from platform_settings where key = 'commissionCorrectionsFrom'`;
  return !row?.at || companyMonth(month).next.getTime() > row.at.getTime();
}

/**
 * The credit note(s) of a month below nothing, as the portal writes them (its writeCredits): the same series, dated
 * in UTC, naming the invoices they correct, at their rate; one document per rate.
 */
async function writeCredits(
  t: Sql,
  invoice: Omit<InvoiceOf, "rate" | "correctsId">,
  orgRate: Rate,
): Promise<{ id: string }> {
  const rows = await t<CreditEntry[]>`
    select e.id, e.commission_cents as commission, coalesce(oi.rate_bps, ${orgRate.rateBps}) as rate_bps,
      case when oi.id is null then ${orgRate.note} else oi.note end as note, oi.id as original_id
    from marketplace_entries e join orders o on o.id = e.order_id
    left join lateral (
      select i.id, i.rate_bps, i.note from marketplace_entries s join marketplace_commission_invoices i on i.id = s.commission_invoice_id
      where s.order_id = e.order_id and s.kind = 'sale' order by i.issued_at limit 1
    ) oi on e.kind <> 'sale'
    where ${periodEntriesSql(t, invoice.tenantId, invoice.period)} order by e.id`;
  const groups = new Map<number, CreditEntry[]>();
  for (const r of rows) groups.set(r.rateBps, [...(groups.get(r.rateBps) ?? []), r]);
  const byRate = [...groups.entries()].sort(([a], [b]) => a - b).filter(([, g]) => g.some((r) => r.commission !== 0));
  let head: { id: string } | null = null;
  for (const [rateBps, group] of byRate) {
    if (group.reduce((n, r) => n + r.commission, 0) === 0) continue;
    const row = await insertInvoice(t, {
      ...invoice,
      rate: { rateBps, note: group[0]?.note ?? null },
      correctsId: null,
    });
    head ??= row;
    if (row.id !== head.id)
      await t`update marketplace_entries set commission_invoice_id = ${row.id} where id = any(${group.map((r) => r.id)}::uuid[])`;
    const originals = [...new Set(group.map((r) => r.originalId).filter((x): x is string => x !== null))];
    if (originals.length)
      await t`insert into marketplace_commission_credit_refs (credit_id, invoice_id)
        select ${row.id}, unnest(${originals}::uuid[]) on conflict do nothing`;
  }
  if (!head) throw new NothingToInvoice();
  for (const [rateBps] of byRate) {
    const [own] = await t<{ id: string }[]>`select id from marketplace_commission_invoices
      where tenant_id = ${invoice.tenantId} and month = ${`${invoice.month}-01`}::date and rate_bps = ${rateBps} and corrects_id is null`;
    if (own) await settle(t, own.id, rateBps, () => true);
  }
  return head;
}

/** Runs `write` in a transaction under the organisation's lock (the portal's too); NothingToInvoice gives null. */
async function underLock(
  sql: Sql,
  tenantId: string,
  write: (t: Sql) => Promise<{ id: string } | null>,
): Promise<{ id: string } | null> {
  try {
    return (await sql.begin(async (tx) => {
      const t = tx as unknown as Sql;
      await t`select pg_advisory_xact_lock(hashtext(${`commission-invoice:${tenantId}`}))`;
      return write(t);
    })) as { id: string } | null;
  } catch (err) {
    if (err instanceof NothingToInvoice) return null;
    throw err;
  }
}

/**
 * Issues (once) the commission invoice of a finished month: the commission is gross, its tax by the host's rate for
 * the organisation's country. It holds the entries of the month's period on no invoice yet and stores the period,
 * with its date and the year of its number from one instant in the company's zone. None where they come to nothing.
 */
export async function issueCommissionInvoice(
  sql: Sql,
  tenantId: string,
  month: string,
): Promise<{ id: string } | null> {
  if (!isMonthKey(month) || !commissionIssuable(month)) return null;
  const done = await invoiceOf(sql, tenantId, month);
  if (done) return done;
  const [seller] = await sql<
    { country: string | null }[]
  >`select country from marketplace_sellers where tenant_id = ${tenantId}`;
  const rate = await rateFor(sql, seller?.country ?? null, "commission");
  return underLock(sql, tenantId, async (t) => {
    const again = await invoiceOf(t, tenantId, month);
    if (again) return again;
    const period = openPeriod(month, await issuedPeriods(t, tenantId));
    if (period.start.getTime() >= period.next.getTime()) return null;
    // Below nothing a credit note, where the month is creditable; exactly nothing, no document at all.
    const commission = await commissionIn(t, tenantId, period);
    if (commission < 0) return (await creditable(t, month)) ? writeCredits(t, { tenantId, month, period }, rate) : null;
    return writeInvoice(t, { tenantId, month, period, rate, correctsId: null }, (c) => c > 0);
  });
}

/**
 * Issues the corrective invoice of an issued month for its late bookings (the portal's ADR 0552): its own number from
 * the same series, its date in UTC, the month, period, rate and note of the invoice it corrects. None without
 * late bookings. The portal's run issues these every six hours; a writer here can issue one at once.
 */
export async function issueCommissionCorrection(
  sql: Sql,
  tenantId: string,
  month: string,
): Promise<{ id: string } | null> {
  if (!isMonthKey(month)) return null;
  return underLock(sql, tenantId, async (t) => {
    const [original] = await t<
      { id: string; rateBps: number; note: string | null; periodStart: Date; periodEnd: Date }[]
    >`select id, rate_bps, note, period_start, period_end from marketplace_commission_invoices
      where tenant_id = ${tenantId} and month = ${`${month}-01`}::date and corrects_id is null`;
    if (!original) return null;
    const period = { start: original.periodStart, next: original.periodEnd };
    const [late] = await t<{ entries: number }[]>`
      select count(*)::int as entries from marketplace_entries e join orders o on o.id = e.order_id
      where ${lateEntriesSql(t, tenantId, period)}`;
    if (!late?.entries) return null;
    const rate = { rateBps: original.rateBps, note: original.note };
    return writeInvoice(t, { tenantId, month, period, rate, correctsId: original.id }, (c) => c !== 0);
  });
}

/** An organisation's commission invoices of a month: its own, then its corrections, in the order issued. */
export async function monthDocuments(sql: Sql, tenantId: string, month: string) {
  if (!isMonthKey(month)) return [];
  return sql<
    {
      number: string;
      corrects: string | null;
      grossCents: number;
      taxCents: number;
      currency: string;
      issuedAt: Date;
    }[]
  >`
    select i.number, c.number as corrects, i.gross_cents, i.tax_cents, i.currency, i.issued_at
    from marketplace_commission_invoices i left join marketplace_commission_invoices c on c.id = i.corrects_id
    where i.tenant_id = ${tenantId} and i.month = ${`${month}-01`}::date
    order by i.corrects_id is not null, i.issued_at, i.number`;
}

/** The company's month before this one, "YYYY-MM": the one a commission invoice is usually for. */
export const lastCompanyMonth = (): MonthKey => addMonthKeys(companyPeriod("month").key.slice(0, 7), -1);

/** What organisations are owed, with the company's month before this one for the commission invoice to open. */
export const balancesView = async (sql: Sql) => ({ organisations: await balances(sql), lastMonth: lastCompanyMonth() });

/**
 * A commission invoice of a month as PDF, once it is issued (issueCommissionInvoice, a writer's step or the
 * organisation's own download in the portal; a correction by the portal's run or a writer): the month's own, or with
 * `number` that invoice of the month (its own or a correction); null before. Reading never issues one (the operator's
 * copy, in English as in the portal).
 */
export async function commissionInvoicePdf(
  sql: Sql,
  siteName: string,
  tenantId: string,
  month: string,
  number?: string,
): Promise<{ number: string; bytes: Uint8Array } | null> {
  if (!isMonthKey(month)) return null;
  const [inv] = await sql<
    {
      number: string;
      grossCents: number;
      taxCents: number;
      rateBps: number;
      currency: string;
      note: string | null;
      issuedAt: Date;
      timeZone: string;
      correctsNumber: string | null;
      correctsIssuedAt: Date | null;
      correctsTimeZone: string | null;
    }[]
  >`
    select i.number, i.gross_cents, i.tax_cents, i.rate_bps, i.currency, i.note, i.issued_at, i.time_zone,
      c.number as corrects_number, c.issued_at as corrects_issued_at, c.time_zone as corrects_time_zone
    from marketplace_commission_invoices i left join marketplace_commission_invoices c on c.id = i.corrects_id
    where i.tenant_id = ${tenantId} and i.month = ${`${month}-01`}::date
      and ${number ? sql`i.number = ${number}` : sql`i.corrects_id is null`}`;
  if (!inv) return null;
  // A month's own document below nothing is a credit note: the invoices it corrects, as stored with it.
  const credits =
    inv.grossCents < 0 && !inv.correctsNumber
      ? (
          await sql<{ number: string; issuedAt: Date; timeZone: string }[]>`
            select c.number, c.issued_at, c.time_zone from marketplace_commission_invoices i
            join marketplace_commission_credit_refs r on r.credit_id = i.id join marketplace_commission_invoices c on c.id = r.invoice_id
            where i.tenant_id = ${tenantId} and i.number = ${inv.number} order by c.issued_at, c.number`
        ).map((c) => ({ number: c.number, day: documentDay(c.timeZone, c.issuedAt) }))
      : null;
  const corrects =
    inv.correctsNumber && inv.correctsIssuedAt && inv.correctsTimeZone
      ? { number: inv.correctsNumber, day: documentDay(inv.correctsTimeZone, inv.correctsIssuedAt) }
      : null;
  const bytes = await invoicePdf({
    commission: true,
    corrects,
    credits,
    number: inv.number,
    issuedAt: inv.issuedAt,
    timeZone: inv.timeZone,
    from: await platformParty(sql, siteName),
    to: await organisationParty(sql, tenantId),
    item: credits
      ? `Credit note on commission ${month}, refunded sales`
      : corrects
        ? `Commission ${month}, sales booked later`
        : `Commission ${month}`,
    grossCents: inv.grossCents,
    taxCents: inv.taxCents,
    rateBps: inv.rateBps,
    currency: inv.currency,
    notes: [
      inv.note ?? "",
      ...(corrects
        ? [
            `Period of supply: the month ${month}, as invoice ${corrects.number}.`,
            "Adds the sales whose payment was reported only after that invoice was issued.",
          ]
        : []),
      "Set off against the sales of the month; nothing to pay.",
    ],
  });
  return { number: inv.number, bytes };
}
