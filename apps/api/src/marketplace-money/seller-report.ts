/**
 * The yearly sellers' report (the portal's seller-report.ts): each seller's quarters in the
 * company's year, read from the marketplace's entries.
 */
import type { Sql } from "../db.js";
import { companyYear, companyYearPeriod } from "../time/company.js";
import { inPeriodSql } from "../time/sql.js";
import { zoneOf } from "../time/zones.js";
import type { SellerField } from "./contracts.js";
import { marketplaceSettings } from "./settings.js";
import { missingOf, type SellerRow } from "./sellers.js";

// ── The yearly sellers' report (seller-report.ts) ──

/** One quarter of a seller's year: gross, consideration, fees, tax and activities. */
export interface SellerQuarter {
  grossCents: number;
  considerationCents: number;
  feesCents: number;
  taxCents: number;
  activities: number;
}
/** One seller in the yearly report, with its data and its four quarters. */
export interface SellerReportRow {
  tenantId: string;
  slug: string;
  name: string;
  legalName: string | null;
  country: string | null;
  vatNumber: string | null;
  registrationNumber: string | null;
  taxNumberHint: string | null;
  ibanHint: string | null;
  missing: SellerField[];
  currency: string;
  quarters: [SellerQuarter, SellerQuarter, SellerQuarter, SellerQuarter];
}
/** The yearly sellers' report as the console shows it. */
export interface SellerReportView {
  year: number;
  /** The company's year now (UTC): the newest a report can be asked for. */
  currentYear: number;
  sellers: SellerReportRow[];
}

const emptyQuarter = (): SellerQuarter => ({
  grossCents: 0,
  considerationCents: 0,
  feesCents: 0,
  taxCents: 0,
  activities: 0,
});

/** The year a sellers' report is for unless one is asked for: the company's year before this one. */
export const defaultReportYear = (): number => companyYear() - 1;

/** The sellers' report for a year: its year and quarters are the company's (the portal's ADR 0535, stage 3). */
export async function sellerReport(sql: Sql, year: number): Promise<SellerReportView> {
  const zone = zoneOf("company");
  const rows = await sql<
    {
      tenantId: string;
      quarter: number;
      gross: number;
      tax: number;
      fees: number;
      consideration: number;
      activities: number;
      currency: string;
    }[]
  >`
    select e.tenant_id, extract(quarter from e.occurred_at at time zone ${zone})::int as quarter,
      sum(e.gross_cents)::int as gross, sum(e.tax_cents)::int as tax, sum(e.commission_cents)::int as fees,
      sum(e.share_cents)::int as consideration,
      count(distinct e.order_id) filter (where e.kind in ('sale', 'opening') and o.status is distinct from 'refunded')::int as activities,
      min(e.currency) as currency
    from marketplace_entries e left join orders o on o.id = e.order_id
    where e.kind in ('sale', 'opening', 'refund', 'dispute', 'dispute_won')
      and ${inPeriodSql(sql, "e.occurred_at", companyYearPeriod(year))}
    group by e.tenant_id, 2`;
  const ids = [...new Set(rows.map((r) => r.tenantId))];
  if (!ids.length) return { year, currentYear: companyYear(), sellers: [] };
  const m = await marketplaceSettings(sql);
  const tenants = await sql<
    { id: string; slug: string; name: string }[]
  >`select id, slug, name from tenants where id = any(${ids}::uuid[])`;
  const sellers = await sql<SellerRow[]>`select * from marketplace_sellers where tenant_id = any(${ids}::uuid[])`;
  const bySeller = new Map(sellers.map((s) => [s.tenantId, s]));
  const report: SellerReportRow[] = tenants.map((t) => {
    const s = bySeller.get(t.id) ?? null;
    const quarters = [emptyQuarter(), emptyQuarter(), emptyQuarter(), emptyQuarter()] as SellerReportRow["quarters"];
    let currency = "eur";
    for (const r of rows.filter((x) => x.tenantId === t.id)) {
      quarters[r.quarter - 1] = {
        grossCents: r.gross,
        considerationCents: r.consideration,
        feesCents: r.fees,
        taxCents: r.tax,
        activities: r.activities,
      };
      currency = r.currency;
    }
    return {
      tenantId: t.id,
      slug: t.slug,
      name: t.name,
      legalName: s?.legalName ?? null,
      country: s?.country ?? null,
      vatNumber: s?.vatNumber ?? null,
      registrationNumber: s?.registrationNumber ?? null,
      taxNumberHint: s?.taxNumberHint ?? null,
      ibanHint: s?.ibanHint ?? null,
      missing: missingOf(s, m.payouts.sellerRequired),
      currency,
      quarters,
    };
  });
  report.sort((a, b) => a.name.localeCompare(b.name));
  return { year, currentYear: companyYear(), sellers: report };
}
