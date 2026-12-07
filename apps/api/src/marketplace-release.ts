/** Releasing a marketplace payout run: paid by the console itself, or asked of the portal. */
import { AuthError, type Staff } from "./auth.js";
import type { Config } from "./config.js";
import type { Sql } from "./db.js";
import { openStripe, platformStripeRow } from "./finance.js";
import { orgAudit } from "./org-audit.js";
import { stripeTransfer } from "./payment-providers.js";
import { releaseRun, type MarketplaceProvider } from "./marketplace-money.js";

/** The providers whose runs the console releases itself. */
export const RELEASED_HERE: readonly MarketplaceProvider[] = ["manual", "stripe"];
/** A release in the console's log: released here, or asked of the portal (whose release names nobody). */
export const RELEASES = ["payout_run_released", "payout_run_release_asked"];
/** The providers whose runs the portal releases for the console (the payout_run_release job). */
export const RELEASED_BY_PORTAL: readonly MarketplaceProvider[] = ["mollie", "mangopay", "adyen", "viva"];

/** What a release left of each payout of the run. */
export interface ReleasedPayout {
  id: string;
  tenantId: string;
  amountCents: number;
  currency: string;
  status: string;
  statementNumber: string | null;
}

/**
 * Releases a run the console can pay itself (the manual way and Stripe), exactly as the portal's
 * release() does: statements numbered, entries tied to their payout, each payout booked against the
 * balance, and a Stripe run pays each payout by one idempotent transfer (key `payout-<id>`).
 * Returns the run's provider and what became of its payouts.
 */
export async function releaseHere(
  sql: Sql,
  config: Config,
  runId: string,
): Promise<{ provider: MarketplaceProvider; payouts: ReleasedPayout[] }> {
  const [run] = await sql<
    { provider: MarketplaceProvider; status: string }[]
  >`select provider, status from marketplace_payout_runs where id = ${runId}`;
  if (!run) throw new AuthError(404, "not_found", "no such payout run");
  if (!RELEASED_HERE.includes(run.provider))
    throw new AuthError(409, "wrong_provider", "the portal releases this provider's runs");
  if (run.provider === "stripe") {
    const row = await platformStripeRow(sql);
    if (!row) throw new AuthError(409, "stripe_not_configured", "the platform has no Stripe account");
    if (!config.consoleKey)
      throw new AuthError(409, "no_console_key", "the console can't open the platform's Stripe key (CONSOLE_KMS_KEY)");
    const stripe = openStripe(config, row);
    if (!stripe)
      throw new AuthError(
        409,
        "sealed_elsewhere",
        "the stored key isn't sealed with the console's key (the portal's console-keys rekey moves it)",
      );
    await releaseRun(sql, runId, async (p) => {
      const [org] = await sql<
        { account: string | null }[]
      >`select stripe_connected_account as account from organisation_payments where tenant_id = ${p.tenantId}`;
      if (!org?.account) throw new Error("no connected Stripe account");
      return stripeTransfer(stripe, { ...p, accountId: org.account });
    });
  } else {
    await releaseRun(sql, runId);
  }
  const payouts = await sql<ReleasedPayout[]>`
    select id, tenant_id, amount_cents, currency, status, statement_number from marketplace_payouts
    where run_id = ${runId} and status in ('released', 'paid', 'failed')`;
  return { provider: run.provider, payouts: [...payouts] };
}

/** Every released payout goes into its organisation's audit trail, with what became of it. */
export async function auditReleased(sql: Sql, staff: Staff, payouts: ReleasedPayout[]): Promise<void> {
  for (const p of payouts) {
    await orgAudit(sql, { tenantId: p.tenantId, staff }, "payout_released", `payout:${p.id}`, {
      amountCents: p.amountCents,
      currency: p.currency,
      status: p.status,
      statement: p.statementNumber,
    });
  }
}
