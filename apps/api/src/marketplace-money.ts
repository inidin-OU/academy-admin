/*
 * The marketplace's money (the portal's payments/marketplace.ts, marketplace-balances.ts,
 * marketplace-runs.ts, marketplace-sellers.ts, marketplace-invoices.ts and seller-report.ts, its
 * ADR 0200 and 0205): the platform's marketplace settings and exceptions, what organisations are
 * owed, claims, payout runs, tax rates, commission invoices and the yearly sellers' report. The
 * rounding, commission, tax and payout logic is copied as it is, so the portal and the console
 * book the same cents; change it only together with the portal. The console's people are no
 * portal accounts: every actor column it writes is null. The console's role sees every organisation's
 * rows (its policies, portal ADR 0442), so every query on an organisation's rows names its tenant itself.
 *
 * The parts are in marketplace-money/: the contracts and forms (contracts.ts), the settings, the
 * sellers' data, the balances and claims, the runs after preparing, the tax rates and the sellers'
 * report. Preparing a run is in this file, with the providers' readiness check it shares with
 * payoutProviderOf.
 */
import { AuthError } from "./auth.js";
import type { Sql } from "./db.js";
import type { MarketplaceProvider, PayoutWithheld, RunProvider } from "./marketplace-money/contracts.js";
import {
  marketplaceSettings,
  termsFor,
  type MarketplaceSettings,
  type OrganisationPaymentsRow,
} from "./marketplace-money/settings.js";
import { agreedTenants, missingByTenant } from "./marketplace-money/sellers.js";

export {
  DEFAULT_SELLER_REQUIRED,
  KLARNA_PROVIDERS,
  MARKETPLACE_PROVIDERS,
  MarkPayoutRequest,
  MarketplacePayouts,
  PreparePayoutRunRequest,
  RUN_PROVIDERS,
  SALE_MODELS,
  SELLER_FIELDS,
  SaveMarketplace,
  SaveMarketplaceException,
  SaveTaxRates,
  SettleClaimRequest,
  TAX_KINDS,
  TaxRate,
  validIban,
} from "./marketplace-money/contracts.js";
export type {
  MarketplaceProvider,
  PayoutWithheld,
  RunProvider,
  SaleModel,
  SellerField,
  TaxKind,
} from "./marketplace-money/contracts.js";
export {
  commissionOf,
  hasException,
  marketplaceSettings,
  resolveRoute,
  savePayouts,
  termsFor,
} from "./marketplace-money/settings.js";
export type {
  MarketplaceSettings,
  MarketplaceTerms,
  OrganisationPaymentsRow,
  PaymentRoute,
  ResolvedRoute,
} from "./marketplace-money/settings.js";
export { agreedTenants, missingByTenant, missingOf } from "./marketplace-money/sellers.js";
export type { SellerRow } from "./marketplace-money/sellers.js";
export { balances, claims, settleClaim } from "./marketplace-money/balances.js";
export type { ClaimRow, MarketplaceBalance, MarketplaceBalanceRow } from "./marketplace-money/balances.js";
export { cancelRun, markPayout, releaseRun, runs } from "./marketplace-money/runs.js";
export type { Pay, PayoutRunView, PayoutStatus, PayoutView } from "./marketplace-money/runs.js";
export { rateFor, saveTaxRates, taxIn, taxRates } from "./marketplace-money/tax-rates.js";
export { defaultReportYear, sellerReport } from "./marketplace-money/seller-report.js";
export type { SellerQuarter, SellerReportRow, SellerReportView } from "./marketplace-money/seller-report.js";

// ── Preparing a payout run (marketplace-runs.ts) ──

/** What each organisation has available and not yet paid out, as of the cutoff. */
const unpaid = (sql: Sql, cutoff: string) => sql<{ tenantId: string; amountCents: number; currency: string }[]>`
  select tenant_id, sum(share_cents)::int as amount_cents, min(currency) as currency from marketplace_entries
  where payout_id is null and kind <> 'payout' and not settled and available_at <= ${cutoff}::text::timestamptz
  group by tenant_id having sum(share_cents) > 0`;

interface PayoutRoute {
  payoutProvider: MarketplaceProvider | null;
  stripeConnectedAccount: string | null;
  stripeConnectedStatus: { transfers?: boolean } | null;
  mollieOrganization: string | null;
  mollieStatus: { settlements?: boolean } | null;
  mangopayUserId: string | null;
  mangopayStatus: { userStatus?: string; kycLevel?: string; recipient?: string | null } | null;
  adyenAccountHolderId: string | null;
  adyenStatus: { payouts?: boolean } | null;
  vivaAccountId: string | null;
  vivaAccountKind: string | null;
  vivaStatus: { verified?: boolean } | null;
}
type RouteRow = PayoutRoute | undefined | null;
/** A Mangopay user that is active, fully verified and may receive money. */
const mangopayReady = (row: RouteRow) => {
  const s = row?.mangopayStatus;
  return !!row?.mangopayUserId && s?.userStatus === "ACTIVE" && s.kycLevel === "REGULAR" && s.recipient === "ACTIVE";
};
/** A verified Viva marketplace account. */
const vivaReady = (row: RouteRow) =>
  !!row?.vivaAccountId && row.vivaAccountKind === "marketplace" && !!row.vivaStatus?.verified;
/** Whether the organisation's account at a provider can be paid now. */
const readyAt = (provider: MarketplaceProvider, row: RouteRow) => {
  if (provider === "stripe") return !!row?.stripeConnectedStatus?.transfers;
  if (provider === "mollie") return !!row?.mollieOrganization && !!row.mollieStatus?.settlements;
  if (provider === "mangopay") return mangopayReady(row);
  if (provider === "adyen") return !!row?.adyenAccountHolderId && !!row.adyenStatus?.payouts;
  if (provider === "viva") return vivaReady(row);
  return true;
};
const accountReason = {
  stripe: "stripe_account",
  mollie: "mollie_account",
  mangopay: "mangopay_account",
  adyen: "adyen_account",
  viva: "viva_account",
} as const;

/** The provider an organisation is paid through (the portal's payoutProviderOf). */
export function payoutProviderOf(
  m: Pick<MarketplaceSettings, "saleModel" | "payouts">,
  row:
    | (Pick<OrganisationPaymentsRow, "saleModel" | "providers" | "commissionBps" | "commissionFixedCents"> &
        PayoutRoute)
    | null,
): MarketplaceProvider | null {
  const allowed = termsFor(m, row).providers;
  if (row?.payoutProvider && allowed.includes(row.payoutProvider)) return row.payoutProvider;
  if (allowed.includes("stripe") && readyAt("stripe", row)) return "stripe";
  if (allowed.includes("mollie") && readyAt("mollie", row)) return "mollie";
  if (allowed.includes("mangopay") && readyAt("mangopay", row)) return "mangopay";
  if (allowed.includes("adyen") && readyAt("adyen", row)) return "adyen";
  if (allowed.includes("viva") && readyAt("viva", row)) return "viva";
  if (allowed.includes("manual")) return "manual";
  return allowed[0] ?? null;
}

const routes = async (sql: Sql, ids: string[]) => {
  const rows = ids.length
    ? await sql<(OrganisationPaymentsRow & PayoutRoute)[]>`
        select tenant_id, sale_model, providers, commission_bps, commission_fixed_cents, payout_provider, stripe_connected_account, stripe_connected_status,
          mollie_organization, mollie_status, mangopay_user_id, mangopay_status, adyen_account_holder_id, adyen_status,
          viva_account_id, viva_account_kind, viva_status
        from organisation_payments where tenant_id = any(${ids}::uuid[])`
    : [];
  return new Map(rows.map((r) => [r.tenantId, r]));
};

/** Prepares a run of one provider; `prepared_by` stays null (no portal account). */
export async function prepareRun(
  sql: Sql,
  provider: RunProvider = "manual",
): Promise<{ runId: string; withheld: { tenantId: string; reasons: PayoutWithheld[] }[] }> {
  const m = await marketplaceSettings(sql);
  // The database's clock to the microsecond, as text (ADR 0016, portal ADR 0520): available_at keeps
  // microseconds, a JS Date only milliseconds, and an entry of the cut-off millisecond would stay out.
  // Text, cast in SQL: a parameter the server types timestamptz goes through a Date in postgres.js.
  const cutoff = String((await sql<{ cutoff: string }[]>`select now()::text as cutoff`)[0]?.cutoff);
  const all = (await unpaid(sql, cutoff)).filter((o) => o.amountCents >= m.payouts.minimumCents);
  const byTenant = await routes(
    sql,
    all.map((o) => o.tenantId),
  );
  const owed = all.filter((o) => payoutProviderOf(m, byTenant.get(o.tenantId) ?? null) === provider);
  const ids = owed.map((o) => o.tenantId);
  const [missing, agreed] = await Promise.all([
    missingByTenant(sql, ids, m.payouts.sellerRequired),
    agreedTenants(sql, ids),
  ]);
  const needSelfBilling = m.payouts.statements === "self_billing";
  const withheld: { tenantId: string; reasons: PayoutWithheld[] }[] = [];
  const runId = await sql.begin(async (tx) => {
    const [run] = await tx<{ id: string }[]>`
      insert into marketplace_payout_runs (provider, cutoff, prepared_by) values (${provider}, ${cutoff}::text::timestamptz, null)
      on conflict do nothing returning id`;
    if (!run)
      throw new AuthError(409, "payout_run_open", "a payout run is waiting for release; release or cancel it first");
    for (const o of owed) {
      const notReady = !readyAt(provider, byTenant.get(o.tenantId));
      const reasons: PayoutWithheld[] = [
        ...(missing.get(o.tenantId) ?? []),
        ...(needSelfBilling && !agreed.has(o.tenantId) ? (["self_billing"] as const) : []),
        ...(notReady && provider !== "manual" ? [accountReason[provider]] : []),
      ];
      if (reasons.length) withheld.push({ tenantId: o.tenantId, reasons });
      await tx`insert into marketplace_payouts (run_id, tenant_id, amount_cents, currency, status, withheld)
        values (${run.id}, ${o.tenantId}, ${o.amountCents}, ${o.currency}, ${reasons.length ? "withheld" : "prepared"}, ${reasons}::text[])`;
    }
    return run.id;
  });
  return { runId: runId as string, withheld };
}
