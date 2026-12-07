/**
 * What organisations are owed and owe (the portal's marketplace-balances.ts): the balances, the
 * platform's claims on a negative balance and settling one outside Academy.
 */
import type { Sql } from "../db.js";
import type { SellerField } from "./contracts.js";
import { marketplaceSettings } from "./settings.js";
import { agreedTenants, missingByTenant } from "./sellers.js";

// ── Balances and claims (marketplace-balances.ts) ──

/** An organisation's balance: held, available, in total, and the commission so far. */
export interface MarketplaceBalance {
  heldCents: number;
  availableCents: number;
  totalCents: number;
  commissionCents: number;
  currency: string;
}
/** A balance with its organisation and what still stands in the way of paying it out. */
export interface MarketplaceBalanceRow extends MarketplaceBalance {
  tenantId: string;
  slug: string;
  name: string;
  sellerMissing: SellerField[];
  selfBillingNeeded: boolean;
}

/** Every organisation with marketplace entries and its balance. */
export async function balances(sql: Sql): Promise<MarketplaceBalanceRow[]> {
  const rows = await sql<(MarketplaceBalance & { tenantId: string; slug: string; name: string })[]>`
    select e.tenant_id, t.slug, t.name,
      coalesce(sum(e.share_cents) filter (where e.available_at > now()), 0)::int as held_cents,
      coalesce(sum(e.share_cents) filter (where e.available_at <= now()), 0)::int as available_cents,
      coalesce(sum(e.share_cents), 0)::int as total_cents,
      coalesce(sum(e.commission_cents), 0)::int as commission_cents,
      min(e.currency) as currency
    from marketplace_entries e join tenants t on t.id = e.tenant_id
    group by e.tenant_id, t.slug, t.name order by t.name`;
  const m = await marketplaceSettings(sql);
  const ids = rows.map((r) => r.tenantId);
  const [missing, agreed] = await Promise.all([
    missingByTenant(sql, ids, m.payouts.sellerRequired),
    agreedTenants(sql, ids),
  ]);
  const needed = m.payouts.statements === "self_billing";
  return rows.map((r) => ({
    ...r,
    sellerMissing: missing.get(r.tenantId) ?? [],
    selfBillingNeeded: needed && !agreed.has(r.tenantId),
  }));
}

/** A claim of the platform on an organisation, and whether it is overdue. */
export interface ClaimRow {
  tenantId: string;
  slug: string;
  name: string;
  amountCents: number;
  currency: string;
  since: Date;
  overdue: boolean;
}

/** Organisations whose available balance is negative, as claims of the platform. */
export async function claims(sql: Sql): Promise<ClaimRow[]> {
  const m = await marketplaceSettings(sql);
  const rows = await sql<
    { tenantId: string; slug: string; name: string; available: number; currency: string; since: Date | null }[]
  >`
    select e.tenant_id, t.slug, t.name, sum(e.share_cents) filter (where e.available_at <= now())::int as available, min(e.currency) as currency,
      min(e.occurred_at) filter (where e.share_cents < 0 and not e.settled and e.payout_id is null) as since
    from marketplace_entries e join tenants t on t.id = e.tenant_id
    group by e.tenant_id, t.slug, t.name
    having coalesce(sum(e.share_cents) filter (where e.available_at <= now()), 0) < 0
    order by t.name`;
  const limit = Date.now() - m.payouts.claimDays * 86_400_000;
  return rows.map((r) => {
    const since = r.since ?? new Date();
    return {
      tenantId: r.tenantId,
      slug: r.slug,
      name: r.name,
      amountCents: -r.available,
      currency: r.currency,
      since,
      overdue: since.getTime() < limit,
    };
  });
}

/** A claim settled outside Academy, with a note; `created_by` stays null (no portal account). */
export async function settleClaim(sql: Sql, tenantId: string, amountCents: number, note: string): Promise<void> {
  const [cur] = await sql<
    { currency: string }[]
  >`select min(currency) as currency from marketplace_entries where tenant_id = ${tenantId}`;
  await sql`
    insert into marketplace_entries (tenant_id, kind, source_id, share_cents, currency, note, created_by)
    values (${tenantId}, 'adjustment', ${`claim:${tenantId}:${Date.now()}`}, ${amountCents}, ${cur?.currency ?? "eur"}, ${note}, null)`;
}
