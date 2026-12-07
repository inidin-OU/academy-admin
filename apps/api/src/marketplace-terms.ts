import type { Sql } from "./db.js";
import { AuthError } from "./auth.js";
import type { MarketplaceSettings, OrganisationPaymentsRow } from "./marketplace-money.js";
import type { MarketplacePayouts } from "./marketplace-money.js";

/*
 * Changes of the marketplace's terms with 15 days' notice (the portal's ADR 0331; P2B Art. 3(2),
 * Terms for Organisations Annex C and § 14). While the marketplace is on, the console doesn't write
 * the sale model, the commission and the other terms Annex C names: it records the change in
 * marketplace_term_changes, and the portal mails the organisations it affects, applies it 15 days
 * after that mail and mails a withdrawal. While the marketplace is off nobody sells through it, and
 * the console saves at once. The keys are the portal's (src/payments/marketplace-term-changes.ts).
 */

export const TERM_KEYS = [
  "saleModel",
  "commissionBps",
  "commissionFixedCents",
  "providerFeesBy",
  "holdDays",
  "payoutInterval",
  "refundCommission",
  "disputeCostsBy",
] as const;
export type TermKey = (typeof TERM_KEYS)[number];
/** What an organisation's exception may set. */
export const EXCEPTION_TERM_KEYS = [
  "saleModel",
  "commissionBps",
  "commissionFixedCents",
] as const satisfies readonly TermKey[];
export type Terms = Partial<Record<TermKey, string | number | null>>;
export const NOTICE_DAYS = 15;

/** The platform's terms now, by the portal's keys. */
export function platformTerms(m: MarketplaceSettings): Required<Terms> {
  return {
    saleModel: m.saleModel,
    commissionBps: m.payouts.commission.bps,
    commissionFixedCents: m.payouts.commission.fixedCents,
    providerFeesBy: m.payouts.commission.providerFeesBy,
    holdDays: m.payouts.holdDays,
    payoutInterval: m.payouts.interval,
    refundCommission: m.payouts.refundCommission,
    disputeCostsBy: m.payouts.disputeCostsBy,
  };
}

/** The same terms of new payout settings. */
export function payoutTerms(p: MarketplacePayouts): Omit<Required<Terms>, "saleModel"> {
  return {
    commissionBps: p.commission.bps,
    commissionFixedCents: p.commission.fixedCents,
    providerFeesBy: p.commission.providerFeesBy,
    holdDays: p.holdDays,
    payoutInterval: p.interval,
    refundCommission: p.refundCommission,
    disputeCostsBy: p.disputeCostsBy,
  };
}

/** An exception's terms (null keeps the platform's default). */
export const exceptionTerms = (
  r: Pick<OrganisationPaymentsRow, "saleModel" | "commissionBps" | "commissionFixedCents"> | null,
): Required<Pick<Terms, (typeof EXCEPTION_TERM_KEYS)[number]>> => ({
  saleModel: r?.saleModel ?? null,
  commissionBps: r?.commissionBps ?? null,
  commissionFixedCents: r?.commissionFixedCents ?? null,
});

/** What differs between the terms now and the new ones: the new values and the old. */
export function diff(before: Terms, after: Terms): { terms: Terms; previous: Terms } | null {
  const terms: Terms = {},
    previous: Terms = {};
  for (const k of TERM_KEYS) {
    if (!(k in after)) continue;
    if ((before[k] ?? null) !== (after[k] ?? null)) {
      terms[k] = after[k] ?? null;
      previous[k] = before[k] ?? null;
    }
  }
  return Object.keys(terms).length ? { terms, previous } : null;
}

/** The open change of a scope (the platform's defaults, or one organisation's exception), if any. */
export async function openChange(sql: Sql, tenantId: string | null): Promise<{ id: string; terms: Terms } | null> {
  const [row] = await sql<{ id: string; terms: Terms }[]>`
    select id, terms from marketplace_term_changes where applied_at is null and cancelled_at is null
      and ${tenantId ? sql`tenant_id = ${tenantId}` : sql`tenant_id is null`}`;
  return row ?? null;
}

const same = (a: Terms, b: Terms) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<TermKey>;
  return [...keys].every((k) => (a[k] ?? null) === (b[k] ?? null) && k in a && k in b);
};

/** Records a change for the portal to announce and apply; one open change per scope. */
export async function recordChange(
  sql: Sql,
  tenantId: string | null,
  change: { terms: Terms; previous: Terms },
  by: string,
  note: string | null,
): Promise<string> {
  const open = await openChange(sql, tenantId);
  // The same change sent again (a form saved with it still in): nothing new.
  if (open && same(open.terms, change.terms)) return open.id;
  if (open) {
    throw new AuthError(
      409,
      "terms_change_pending",
      "a change of these terms is announced already: withdraw it first, or wait until it takes effect",
    );
  }
  const [row] = await sql<{ id: string }[]>`
    insert into marketplace_term_changes (tenant_id, terms, previous, note, requested_by)
    values (${tenantId}, ${sql.json(change.terms as never)}, ${sql.json(change.previous as never)}, ${note}, ${by}) returning id`;
  return row!.id;
}

export interface TermChangeView {
  id: string;
  tenantId: string | null;
  organisation: string | null;
  terms: Terms;
  previous: Terms;
  note: string | null;
  requestedBy: string;
  requestedAt: string;
  notifiedAt: string | null;
  notified: number | null;
  effectiveAt: string | null;
  appliedAt: string | null;
  cancelledAt: string | null;
  cancelledBy: string | null;
  status: "announcing" | "announced" | "applied" | "withdrawn";
}

/** The open changes and the last twenty applied or withdrawn ones, newest first. */
export async function termChanges(sql: Sql): Promise<TermChangeView[]> {
  const rows = await sql<
    {
      id: string;
      tenantId: string | null;
      organisation: string | null;
      terms: Terms;
      previous: Terms;
      note: string | null;
      requestedBy: string;
      requestedAt: Date;
      notifiedAt: Date | null;
      notified: number | null;
      effectiveAt: Date | null;
      appliedAt: Date | null;
      cancelledAt: Date | null;
      cancelledBy: string | null;
    }[]
  >`
    (select c.id, c.tenant_id, t.name as organisation, c.terms, c.previous, c.note, c.requested_by, c.requested_at, c.notified_at, c.notified, c.effective_at,
       c.applied_at, c.cancelled_at, c.cancelled_by
     from marketplace_term_changes c left join tenants t on t.id = c.tenant_id where c.applied_at is null and c.cancelled_at is null)
    union all
    (select c.id, c.tenant_id, t.name, c.terms, c.previous, c.note, c.requested_by, c.requested_at, c.notified_at, c.notified, c.effective_at,
       c.applied_at, c.cancelled_at, c.cancelled_by
     from marketplace_term_changes c left join tenants t on t.id = c.tenant_id where c.applied_at is not null or c.cancelled_at is not null
     order by coalesce(c.applied_at, c.cancelled_at) desc limit 20)
    order by requested_at desc`;
  const iso = (d: Date | null) => d?.toISOString() ?? null;
  return rows.map((r) => ({
    id: r.id,
    tenantId: r.tenantId,
    organisation: r.organisation,
    terms: r.terms,
    previous: r.previous,
    note: r.note,
    requestedBy: r.requestedBy,
    requestedAt: r.requestedAt.toISOString(),
    notifiedAt: iso(r.notifiedAt),
    notified: r.notified,
    effectiveAt: iso(r.effectiveAt),
    appliedAt: iso(r.appliedAt),
    cancelledAt: iso(r.cancelledAt),
    cancelledBy: r.cancelledBy,
    status: r.appliedAt ? "applied" : r.cancelledAt ? "withdrawn" : r.notifiedAt ? "announced" : "announcing",
  }));
}
