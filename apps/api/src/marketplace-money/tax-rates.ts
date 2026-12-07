/**
 * The marketplace's tax rates (the portal's marketplace-invoices.ts): the platform's table, the
 * most specific rate for a sale and the tax in a gross price.
 */
import type { Sql } from "../db.js";
import type { TaxKind, TaxRate } from "./contracts.js";

// ── Tax rates and commission invoices (marketplace-invoices.ts) ──

/** The platform's tax rates, the most specific first. */
export async function taxRates(sql: Sql): Promise<TaxRate[]> {
  return sql<
    TaxRate[]
  >`select country, kind, rate_bps, note from marketplace_tax_rates order by country = '*', country, kind = '*', kind`;
}

/** Replaces the platform's tax rates in one transaction. */
export async function saveTaxRates(sql: Sql, rates: TaxRate[]): Promise<void> {
  await sql.begin(async (tx) => {
    await tx`delete from marketplace_tax_rates`;
    for (const r of rates) {
      await tx`insert into marketplace_tax_rates (country, kind, rate_bps, note) values (${r.country}, ${r.kind}, ${r.rateBps}, ${r.note ?? null})
        on conflict (country, kind) do update set rate_bps = excluded.rate_bps, note = excluded.note`;
    }
  });
}

/**
 * The most specific rate: country and kind, the country for any kind, any country for the kind,
 * then any. None: 0. With an organisation as seller its own rates apply where it keeps any, else the host's.
 */
export async function rateFor(
  sql: Sql,
  country: string | null,
  kind: TaxKind,
  sellerTenantId?: string,
): Promise<{ rateBps: number; note: string | null }> {
  const c = (country ?? "*").toUpperCase();
  if (sellerTenantId && kind !== "commission") {
    const [any] = await sql`select 1 from organisation_tax_rates where tenant_id = ${sellerTenantId} limit 1`;
    if (any) {
      const [r] = await sql<{ rateBps: number; note: string | null }[]>`
        select rate_bps, note from organisation_tax_rates
        where tenant_id = ${sellerTenantId} and country in (${c}, '*') and kind in (${kind}, '*')
        order by (country = '*'), (kind = '*') limit 1`;
      return r ?? { rateBps: 0, note: null };
    }
  }
  const [r] = await sql<{ rateBps: number; note: string | null }[]>`
    select rate_bps, note from marketplace_tax_rates
    where country in (${c}, '*') and kind in (${kind}, '*')
    order by (country = '*'), (kind = '*') limit 1`;
  return r ?? { rateBps: 0, note: null };
}

/** The tax in a gross price at a rate. */
export const taxIn = (grossCents: number, rateBps: number) =>
  rateBps <= 0 ? 0 : Math.round((grossCents * rateBps) / (10000 + rateBps));

// The commission invoices themselves: marketplace-commission.ts.
