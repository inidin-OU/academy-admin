/**
 * The marketplace's settings (the portal's payments/marketplace.ts): the platform's row, the payout
 * settings, an organisation's exception from them and the route and terms that follow.
 */
import { AuthError } from "../auth.js";
import type { Sql } from "../db.js";
import type { MarketplacePayouts, MarketplaceProvider, SaleModel } from "./contracts.js";

// ── The settings (payments/marketplace.ts) ──

/** How an organisation is paid for its sales: its own provider account or the marketplace. */
export type PaymentRoute = "own" | "marketplace";

/** The platform's marketplace settings as the routes and the payout logic read them. */
export interface MarketplaceSettings {
  enabled: boolean;
  allowOwn: boolean;
  allowMarketplace: boolean;
  enabledBy: string | null;
  enabledAt: Date | null;
  updatedAt: Date;
  saleModel: SaleModel | null;
  payouts: MarketplacePayouts;
}

/** An organisation's payment row: its exception from the defaults (null keeps the default) and its chosen route. */
export interface OrganisationPaymentsRow {
  tenantId: string;
  allowOwn: boolean | null;
  allowMarketplace: boolean | null;
  saleModel: SaleModel | null;
  providers: MarketplaceProvider[] | null;
  commissionBps: number | null;
  commissionFixedCents: number | null;
  exceptionNote: string | null;
  exceptionAt: Date | null;
  route: PaymentRoute | null;
}

/** Whether a row holds an exception from the platform's defaults. */
export const hasException = (
  r: Pick<
    OrganisationPaymentsRow,
    "allowOwn" | "allowMarketplace" | "saleModel" | "providers" | "commissionBps" | "commissionFixedCents"
  >,
) =>
  r.allowOwn !== null ||
  r.allowMarketplace !== null ||
  r.saleModel !== null ||
  r.providers !== null ||
  r.commissionBps !== null ||
  r.commissionFixedCents !== null;

/** The terms an organisation sells under: sale model, providers and commission. */
export interface MarketplaceTerms {
  saleModel: SaleModel;
  providers: MarketplaceProvider[];
  commissionBps: number;
  commissionFixedCents: number;
}
/** An organisation's terms: its exception where it has one, else the platform's defaults. */
export function termsFor(
  m: Pick<MarketplaceSettings, "saleModel" | "payouts">,
  row: Pick<OrganisationPaymentsRow, "saleModel" | "providers" | "commissionBps" | "commissionFixedCents"> | null,
): MarketplaceTerms {
  return {
    saleModel: row?.saleModel ?? m.saleModel ?? "resale",
    providers: row?.providers ?? m.payouts.providers,
    commissionBps: row?.commissionBps ?? m.payouts.commission.bps,
    commissionFixedCents: row?.commissionFixedCents ?? m.payouts.commission.fixedCents,
  };
}

/** The commission on a sale's net price, never more than the price. */
export const commissionOf = (netCents: number, t: Pick<MarketplaceTerms, "commissionBps" | "commissionFixedCents">) =>
  Math.max(0, Math.min(netCents, Math.round((netCents * t.commissionBps) / 10000) + t.commissionFixedCents));

/** The ways an organisation may sell, the one it chose and the one that applies. */
export interface ResolvedRoute {
  marketplace: boolean;
  allowed: { own: boolean; marketplace: boolean };
  exception: boolean;
  choice: PaymentRoute | null;
  route: PaymentRoute | null;
}

/** The route that applies to an organisation: its choice where allowed, else its own account, else the marketplace. */
export function resolveRoute(
  m: Pick<MarketplaceSettings, "enabled" | "allowOwn" | "allowMarketplace">,
  row: Pick<OrganisationPaymentsRow, "allowOwn" | "allowMarketplace" | "route"> | null,
): ResolvedRoute {
  const exception = m.enabled && !!row && (row.allowOwn !== null || row.allowMarketplace !== null);
  const allowed = m.enabled
    ? { own: row?.allowOwn ?? m.allowOwn, marketplace: row?.allowMarketplace ?? m.allowMarketplace }
    : { own: true, marketplace: false };
  const choice = row?.route ?? null;
  const route = choice && allowed[choice] ? choice : allowed.own ? "own" : allowed.marketplace ? "marketplace" : null;
  return { marketplace: m.enabled, allowed, exception, choice, route };
}

type P = MarketplacePayouts;
interface MarketplaceRow {
  enabled: boolean;
  allowOwn: boolean;
  allowMarketplace: boolean;
  enabledBy: string | null;
  enabledAt: Date | null;
  updatedAt: Date;
  saleModel: SaleModel | null;
  providers: MarketplaceProvider[];
  stripeDashboard: P["stripe"]["dashboard"];
  stripeLosses: P["stripe"]["losses"];
  stripeAgencyCharge: P["stripe"]["agencyCharge"];
  commissionBps: number;
  commissionFixedCents: number;
  stripeFeesBy: P["commission"]["providerFeesBy"];
  holdDays: number;
  payoutInterval: P["interval"];
  payoutMinimumCents: number;
  payoutRelease: P["release"];
  refundCommission: P["refundCommission"];
  disputeCostsBy: P["disputeCostsBy"];
  claimDays: number;
  refundLimitBuyer: number;
  refundLimitOrganisation: number;
  refundLimitDays: number;
  statements: P["statements"];
  sellerRequired: P["sellerRequired"];
  payoutDebtorName: string | null;
  payoutDebtorIban: string | null;
  payoutDebtorBic: string | null;
  invoicing: P["invoicing"];
  klarna: P["klarna"];
  issuerName: string | null;
  issuerAddress: string | null;
  issuerVatNumber: string | null;
  issuerRegistration: string | null;
}

/** Reads the platform's marketplace row; a database without it is a conflict, not an empty default. */
export async function marketplaceSettings(sql: Sql): Promise<MarketplaceSettings> {
  const [m] = await sql<MarketplaceRow[]>`select * from platform_marketplace`;
  if (!m)
    throw new AuthError(409, "marketplace_not_set_up", "the portal's marketplace settings aren't in the database yet");
  return {
    enabled: m.enabled,
    allowOwn: m.allowOwn,
    allowMarketplace: m.allowMarketplace,
    enabledBy: m.enabledBy,
    enabledAt: m.enabledAt,
    updatedAt: m.updatedAt,
    saleModel: m.saleModel,
    payouts: {
      providers: m.providers,
      stripe: { dashboard: m.stripeDashboard, losses: m.stripeLosses, agencyCharge: m.stripeAgencyCharge },
      commission: { bps: m.commissionBps, fixedCents: m.commissionFixedCents, providerFeesBy: m.stripeFeesBy },
      holdDays: m.holdDays,
      interval: m.payoutInterval,
      minimumCents: m.payoutMinimumCents,
      release: m.payoutRelease,
      refundCommission: m.refundCommission,
      disputeCostsBy: m.disputeCostsBy,
      claimDays: m.claimDays,
      statements: m.statements,
      refundLimit: { buyer: m.refundLimitBuyer, organisation: m.refundLimitOrganisation, days: m.refundLimitDays },
      sellerRequired: m.sellerRequired,
      payoutAccount:
        m.payoutDebtorName && m.payoutDebtorIban
          ? { name: m.payoutDebtorName, iban: m.payoutDebtorIban, bic: m.payoutDebtorBic }
          : null,
      invoicing: m.invoicing,
      klarna: m.klarna,
      issuer: m.issuerName
        ? {
            name: m.issuerName,
            address: m.issuerAddress ?? "",
            vatNumber: m.issuerVatNumber,
            registrationNumber: m.issuerRegistration,
          }
        : null,
    },
  };
}

/** Stores the payout settings; `updated_by` stays null (no portal account). */
export async function savePayouts(sql: Sql, p: MarketplacePayouts): Promise<void> {
  await sql`update platform_marketplace set providers = ${p.providers}::text[],
    stripe_dashboard = ${p.stripe.dashboard}, stripe_losses = ${p.stripe.losses}, stripe_agency_charge = ${p.stripe.agencyCharge},
    commission_bps = ${p.commission.bps}, commission_fixed_cents = ${p.commission.fixedCents}, stripe_fees_by = ${p.commission.providerFeesBy},
    hold_days = ${p.holdDays}, payout_interval = ${p.interval}, payout_minimum_cents = ${p.minimumCents}, payout_release = ${p.release},
    refund_commission = ${p.refundCommission}, dispute_costs_by = ${p.disputeCostsBy}, claim_days = ${p.claimDays}, statements = ${p.statements},
    refund_limit_buyer = ${p.refundLimit.buyer}, refund_limit_organisation = ${p.refundLimit.organisation}, refund_limit_days = ${p.refundLimit.days},
    seller_required = ${p.sellerRequired}::text[],
    payout_debtor_name = ${p.payoutAccount?.name ?? null}, payout_debtor_iban = ${p.payoutAccount?.iban ?? null}, payout_debtor_bic = ${p.payoutAccount?.bic ?? null},
    invoicing = ${p.invoicing}, klarna = ${p.klarna}::text[], issuer_name = ${p.issuer?.name ?? null}, issuer_address = ${p.issuer?.address ?? null},
    issuer_vat_number = ${p.issuer?.vatNumber ?? null}, issuer_registration = ${p.issuer?.registrationNumber ?? null},
    updated_by = null, updated_at = now()`;
}
