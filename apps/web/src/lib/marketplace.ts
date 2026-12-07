/*
 * The marketplace's figures as the console's API sends them (its marketplace.ts, the portal's
 * contracts), and the form helpers the portal's marketplace page uses: euros and percent in the
 * form, cents and basis points in the API.
 */

/** The marketplace page's parts: the switch, then the payout settings in four topics, then the exceptions (the header's search finds them too). */
export const MARKETPLACE_TABS = ["overview", "providers", "money", "refunds", "documents", "exceptions"] as const;

export const SALE_MODELS = ["agency", "resale"] as const;
export type SaleModel = (typeof SALE_MODELS)[number];
export const PROVIDERS = ["stripe", "mollie", "mangopay", "adyen", "viva", "manual"] as const;
export type Provider = (typeof PROVIDERS)[number];
export const KLARNA_PROVIDERS = ["stripe", "mollie", "mangopay", "adyen", "viva"] as const;
export const SELLER_FIELDS = [
  "legal_name",
  "address",
  "country",
  "tax_number",
  "vat_number",
  "registration_number",
  "iban",
] as const;
export type SellerField = (typeof SELLER_FIELDS)[number];
export const TAX_KINDS = ["*", "course", "live", "mentoring", "commission"] as const;
export type TaxKind = (typeof TAX_KINDS)[number];
/** The providers whose runs the console releases itself (the API's RELEASED_HERE). */
export const RELEASED_HERE: readonly Provider[] = ["manual", "stripe"];

export interface Payouts {
  providers: Provider[];
  stripe: {
    dashboard: "express" | "full" | "none";
    losses: "stripe" | "platform";
    agencyCharge: "direct" | "destination";
  };
  commission: { bps: number; fixedCents: number; providerFeesBy: "platform" | "organisation" };
  holdDays: number;
  interval: "weekly" | "monthly";
  minimumCents: number;
  release: "approval" | "automatic";
  refundCommission: "proportional" | "keep";
  refundLimit: { buyer: number; organisation: number; days: number };
  disputeCostsBy: "organisation" | "platform";
  claimDays: number;
  statements: "self_billing" | "organisation_invoices";
  sellerRequired: SellerField[];
  payoutAccount: { name: string; iban: string; bic?: string | null } | null;
  invoicing: "stripe" | "academy";
  klarna: (typeof KLARNA_PROVIDERS)[number][];
  issuer: { name: string; address: string; vatNumber?: string | null; registrationNumber?: string | null } | null;
}
export interface MarketplaceException {
  tenantId: string;
  slug: string;
  name: string;
  allowOwn: boolean | null;
  allowMarketplace: boolean | null;
  saleModel: SaleModel | null;
  providers: Provider[] | null;
  commissionBps: number | null;
  commissionFixedCents: number | null;
  note: string | null;
  updatedAt: string | null;
  current: "own" | "marketplace" | null;
}
export interface MarketplaceView {
  enabled: boolean;
  allowOwn: boolean;
  allowMarketplace: boolean;
  enabledAt: string | null;
  enabledBy: string | null;
  stripeReady: boolean;
  saleModel: SaleModel | null;
  payouts: Payouts;
  exceptions: MarketplaceException[];
  /** Changes of the terms announced to the organisations, open first (the portal's ADR 0331). */
  termChanges: TermChange[];
}
export type TermKey =
  | "saleModel"
  | "commissionBps"
  | "commissionFixedCents"
  | "providerFeesBy"
  | "holdDays"
  | "payoutInterval"
  | "refundCommission"
  | "disputeCostsBy";
export interface TermChange {
  id: string;
  tenantId: string | null;
  organisation: string | null;
  terms: Partial<Record<TermKey, string | number | null>>;
  previous: Partial<Record<TermKey, string | number | null>>;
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
export interface BalanceRow {
  tenantId: string;
  slug: string;
  name: string;
  heldCents: number;
  availableCents: number;
  totalCents: number;
  commissionCents: number;
  currency: string;
  sellerMissing: SellerField[];
  selfBillingNeeded: boolean;
}
export interface Claim {
  tenantId: string;
  slug: string;
  name: string;
  amountCents: number;
  currency: string;
  since: string;
  overdue: boolean;
}
export type PayoutStatus = "prepared" | "withheld" | "released" | "paid" | "failed" | "cancelled";
export interface Payout {
  id: string;
  tenantId: string;
  slug: string;
  name: string;
  amountCents: number;
  currency: string;
  status: PayoutStatus;
  withheld: string[];
  statementNumber: string | null;
  paidAt: string | null;
  failedReason: string | null;
}
export interface PayoutRun {
  id: string;
  number: number;
  provider: Provider;
  status: "prepared" | "released" | "cancelled";
  cutoff: string;
  preparedAt: string;
  preparedBy: string | null;
  releasedAt: string | null;
  releasedBy: string | null;
  releasedHere: boolean;
  payouts: Payout[];
  /** Released by the portal for the console (Mollie, Mangopay, Adyen, Viva): its newest release job, and whether the withheld sellers were reminded. */
  releasedByPortal: boolean;
  /** Released by itself (automatic release), not by a team member's click. */
  releasedAutomatically: boolean;
  releaseJob: { id: string; status: "queued" | "running" | "done" | "failed"; error: string | null } | null;
  reminded: boolean;
}
/** A payout as the portal's release job reports it. */
export interface ReleasedPayout {
  payoutId: string;
  tenantId: string;
  status: string;
  amountCents: number;
  currency: string;
  providerReference: string | null;
  failedReason: string | null;
}
export interface SellerQuarter {
  grossCents: number;
  considerationCents: number;
  feesCents: number;
  taxCents: number;
  activities: number;
}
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
  quarters: SellerQuarter[];
}
export interface TaxRate {
  country: string;
  kind: TaxKind;
  rateBps: number;
  note: string | null;
}

/** Euro amounts in the form, cents in the API. */
export const euros = (cents: number) => (cents / 100).toFixed(2);
export const cents = (v: string) => Math.max(0, Math.round(Number(v.replace(",", ".")) * 100) || 0);
/** Percent in the form, basis points in the API. */
export const percent = (bps: number) => String(bps / 100);
export const bps = (v: string) => Math.min(10000, Math.max(0, Math.round(Number(v.replace(",", ".")) * 100) || 0));

/** A seller's year from its quarters. */
export const sumQuarters = (qs: SellerQuarter[]): SellerQuarter =>
  qs.reduce(
    (a, q) => ({
      grossCents: a.grossCents + q.grossCents,
      considerationCents: a.considerationCents + q.considerationCents,
      feesCents: a.feesCents + q.feesCents,
      taxCents: a.taxCents + q.taxCents,
      activities: a.activities + q.activities,
    }),
    { grossCents: 0, considerationCents: 0, feesCents: 0, taxCents: 0, activities: 0 },
  );

/** What a run pays out: its payouts that aren't withheld or cancelled. */
export const runTotal = (r: Pick<PayoutRun, "payouts">) =>
  r.payouts.filter((p) => p.status !== "withheld" && p.status !== "cancelled").reduce((s, p) => s + p.amountCents, 0);
