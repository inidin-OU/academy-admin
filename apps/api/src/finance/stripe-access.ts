/** The platform's Stripe account as the console reads it: its row, the access its sealed key opens, its webhook's state. */
import type { Config } from "../config.js";
import type { Sql } from "../db.js";
import { openSecret } from "../org-audit.js";
import { type StripeAccess, webhookStatus } from "../payment-providers.js";

export type StripeRow = {
  secretKey: Buffer;
  webhookSecret: Buffer;
  connectWebhookSecret: Buffer | null;
  keyHint: string;
  accountId: string | null;
  accountName: string | null;
  livemode: boolean;
  automaticTax: boolean;
  invoices: boolean;
  updatedAt: Date;
};
/** The platform's Stripe account as the portal keeps it (`platform_stripe`), or null. */
export const platformStripeRow = async (sql: Sql) => (await sql<StripeRow[]>`select * from platform_stripe`)[0] ?? null;
/** The platform's Stripe key, opened, for the calls the console makes itself; null without it. */
export function openStripe(config: Config, row: StripeRow | null): StripeAccess | null {
  if (!row || !config.consoleKey) return null;
  try {
    return { apiUrl: config.payments.stripeUrl, secretKey: openSecret(config.consoleKey, row.secretKey) };
  } catch {
    return null;
  }
}
/** For the Stripe and Premium pages: is the portal's webhook there, and what does it lack? (null without an account) */
export async function platformStripeWebhook(config: Config, row: StripeRow | null) {
  if (!row) return null;
  const s = openStripe(config, row),
    url = config.portalApiUrl ? `${config.portalApiUrl}/v1/payments/stripe/webhook` : null;
  if (!s || !url) return { found: false, missing: [] as string[], error: true };
  return webhookStatus(s, url);
}
