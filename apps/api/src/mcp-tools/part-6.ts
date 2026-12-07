/** The console's MCP tools, part 6 of 7, in the catalogue's order. */
import { z } from "zod";
import * as billing from "../billing.js";
import * as finance from "../finance.js";
import { COMMISSION_TOOLS } from "../mcp-tools-commission.js";
import * as money from "../marketplace-money.js";
import { confirm, empty, from, id, NO_SECRETS, type ToolSpec } from "../mcp-tool-kit.js";
import { withId, SEARCH_ONLY } from "./fields.js";

export const consoleTools6: ToolSpec[] = [
  {
    name: "platform_finance_overview",
    title: "Platform finances",
    method: "GET",
    path: "/api/finance/overview",
    input: empty,
    description:
      "Monthly recurring revenue, revenue this and last month by kind, Pro and organisation subscriptions, overdue, failed and refunded amounts, and the latest payments.",
  },
  {
    name: "platform_finance_languages",
    title: "What the languages cost",
    method: "GET",
    path: "/api/finance/languages",
    input: empty,
    description:
      "The languages' figures for the prices: characters per learning hour of the topics' blocks, course orders by language, in how many languages topics are there and ordered, and the translation jobs' characters and costs (DeepL, or a model for language courses) against the DeepL price.",
  },
  {
    name: "platform_payments",
    title: "Platform payments",
    method: "GET",
    path: "/api/finance/payments",
    input: from(finance.PaymentFilter, {
      offset: z.number().int().min(0).max(100000).optional().describe("Rows to skip (a page at a time)"),
    }),
    query: ["kind", "status", "accountId", "tenantId", "from", "to", "q", "offset"],
    description:
      "The platform's payments ledger, filtered by kind, status, account, organisation, dates (YYYY-MM-DD) or text, a page at a time (offset). platform_payments_csv gives the same rows as CSV.",
  },
  {
    name: "platform_payments_csv",
    title: "Platform payments as CSV",
    method: "GET",
    path: "/api/finance/payments.csv",
    input: from(finance.PaymentFilter, {}, ["offset"]),
    query: ["kind", "status", "accountId", "tenantId", "from", "to", "q"],
    description:
      "The platform's payments ledger for the books as CSV (at most 20,000 rows), with the same filters as platform_payments.",
  },
  {
    name: "platform_customers",
    title: "Platform customers",
    method: "GET",
    path: "/api/finance/customers",
    input: z.object({
      q: z.string().trim().max(200).optional().describe("Email or name"),
      open: z.enum(["1", ""]).optional().describe("1: only those with open amounts"),
    }),
    query: ["open"],
    headers: SEARCH_ONLY,
    description:
      "Platform accounts that paid or owe something (at most 200): paid and open amounts, purchases, Pro status.",
  },
  {
    name: "platform_customer",
    title: "A platform customer",
    method: "GET",
    path: "/api/finance/customers/{id}",
    input: withId("Customer's account"),
    description:
      "One customer with their Pro subscriptions, course orders and course features bought with money, and payments.",
  },
  {
    name: "platform_vouchers",
    title: "The platform's vouchers",
    method: "GET",
    path: "/api/vouchers",
    input: empty,
    description:
      "The platform's vouchers (ADR 0222): discount, what for (Pro, plans, courses on request), vouchers of course points (points and the days they last, handed out free), for whom, once or for months, validity and redemptions.",
  },
  {
    name: "create_platform_voucher",
    title: "Make a platform voucher",
    method: "POST",
    path: "/api/vouchers",
    input: from(billing.CreateVoucher),
    description:
      "Make a voucher: percentOff or amountOffCents with currency; appliesTo; for anyone, one learner (learnerEmail) or one organisation (organisationSlug); on subscriptions once or durationMonths; validUntil, maxRedemptions. A voucher of points (appliesTo points) gives points (1-200) that last pointsDays (1-365) after it is redeemed, with no discount and never for an organisation. Say what it gives before making it.",
  },
  {
    name: "revoke_platform_voucher",
    title: "Revoke a platform voucher",
    method: "POST",
    path: "/api/vouchers/{id}/revoke",
    input: z.object({ id: id("Voucher"), confirm }),
    dangerous: true,
    description:
      "Nobody can redeem it any more; where it runs on a subscription already, it runs out as agreed. Ask first.",
  },
  {
    name: "platform_stripe_status",
    title: "The platform's Stripe",
    method: "GET",
    path: "/api/finance/stripe",
    input: empty,
    description: `Whether the platform's Stripe account is set up (live or test), automatic tax and invoices, the webhook's state and the last event. ${NO_SECRETS}`,
  },
  {
    name: "save_platform_stripe_options",
    title: "The platform's Stripe options",
    method: "PUT",
    path: "/api/finance/stripe",
    input: from(finance.SaveStripe, {}, ["secretKey", "webhookSecret"]),
    description: `Change automatic tax and invoice emails of the platform's connected Stripe account. Connecting the account and its keys happen in the console's pages; ${NO_SECRETS}`,
  },
  {
    name: "remove_platform_stripe",
    title: "Disconnect the platform's Stripe",
    method: "DELETE",
    path: "/api/finance/stripe",
    input: z.object({ confirm }),
    dangerous: true,
    description:
      "Disconnect the platform's Stripe account and forget its keys: Pro, organisation plans, the companion's orders and marketplace sales can't be bought, and the platform's webhook accepts nothing, until one is connected again. Ask first.",
  },
  {
    name: "platform_mollie_status",
    title: "The platform's Mollie",
    method: "GET",
    path: "/api/finance/mollie",
    input: empty,
    description: `Whether the platform's Mollie account for the marketplace is set up (test or live), its OAuth app for connecting organisations, the redirect address to register with Mollie, and whether Academy invoices (which Mollie needs). ${NO_SECRETS}`,
  },
  {
    name: "remove_platform_mollie",
    title: "Disconnect the platform's Mollie",
    method: "DELETE",
    path: "/api/finance/mollie",
    input: z.object({ confirm }),
    dangerous: true,
    description:
      "Disconnect the platform's Mollie account and forget its key and OAuth app: marketplace sales and payouts through Mollie stop until it is connected again. Ask first.",
  },
  {
    name: "platform_mangopay_status",
    title: "The platform's Mangopay",
    method: "GET",
    path: "/api/finance/mangopay",
    input: empty,
    description: `Whether the platform's Mangopay account for the marketplace is set up (sandbox or production), its client id, the webhooks Academy needs and those not pointed at it yet, and whether Academy invoices (which Mangopay needs). ${NO_SECRETS}`,
  },
  {
    name: "repair_platform_mangopay_hooks",
    title: "Point Mangopay's webhooks at Academy",
    method: "POST",
    path: "/api/finance/mangopay/hooks",
    input: empty,
    description:
      "Point Mangopay's webhooks at this platform again: missing ones are created, others moved here and switched on (also those Mangopay switched off after failures).",
  },
  {
    name: "remove_platform_mangopay",
    title: "Disconnect the platform's Mangopay",
    method: "DELETE",
    path: "/api/finance/mangopay",
    input: z.object({ confirm }),
    dangerous: true,
    description:
      "Disconnect the platform's Mangopay account and forget its key: marketplace sales and payouts through Mangopay stop until it is connected again. The wallets and their money stay at Mangopay. Ask first.",
  },
  {
    name: "platform_adyen_status",
    title: "The platform's Adyen",
    method: "GET",
    path: "/api/finance/adyen",
    input: empty,
    description: `Whether the platform's Adyen for Platforms account for the marketplace is set up (test or live): merchant account, balance platform, the platform's own balance account, whether the webhooks' HMAC keys are stored, the two webhook addresses to set up in Adyen's Customer Area, and whether Academy invoices (which Adyen needs here). ${NO_SECRETS}`,
  },
  {
    name: "remove_platform_adyen",
    title: "Disconnect the platform's Adyen",
    method: "DELETE",
    path: "/api/finance/adyen",
    input: z.object({ confirm }),
    dangerous: true,
    description:
      "Disconnect the platform's Adyen account and forget its keys: marketplace sales and payouts through Adyen stop, and Academy accepts no Adyen webhook, until it is connected again. The balances stay at Adyen. Ask first.",
  },
  {
    name: "platform_viva_status",
    title: "The platform's Viva",
    method: "GET",
    path: "/api/finance/viva",
    input: empty,
    description: `Whether the platform's Viva.com accounts for the marketplace are set up (demo or live): the marketplace account (resale) with its merchant id and payment source, the ISV account (agency), whether the ISV webhooks are registered, the addresses to set up in Viva's Self Care (webhook, success and failure address), and whether Academy invoices (which Viva needs here). ${NO_SECRETS}`,
  },
  {
    name: "repair_platform_viva_hooks",
    title: "Register Viva's ISV webhooks",
    method: "POST",
    path: "/api/finance/viva/hooks",
    input: empty,
    description:
      "Register the ISV account's webhooks at Viva again for this platform's address (payments, refunds, accounts connected and verified).",
  },
  {
    name: "remove_platform_viva",
    title: "Disconnect the platform's Viva",
    method: "DELETE",
    path: "/api/finance/viva",
    input: z.object({ confirm }),
    dangerous: true,
    description:
      "Disconnect the platform's Viva accounts and forget their credentials: marketplace sales and payouts through Viva stop, and Academy answers no Viva webhook, until they are connected again. The balances stay at Viva. Ask first.",
  },
  {
    name: "platform_marketplace",
    title: "The marketplace",
    method: "GET",
    path: "/api/marketplace",
    input: empty,
    description:
      "Whether the platform runs as a marketplace (organisations selling through the platform's account), what organisations may use by default, the payout settings, the exceptions per organisation (ADR 0200, 0205), and the announced changes of its terms, which take effect 15 days after the organisations were told (termChanges, ADR 0331).",
  },
  {
    name: "save_platform_marketplace",
    title: "Marketplace defaults",
    method: "PUT",
    path: "/api/marketplace",
    input: z.object({
      enabled: money.SaveMarketplace.shape.enabled.describe(
        "Keep it as it is, or false to switch it off; switching it on takes confirming the legal and tax notice in the console's pages",
      ),
      allowOwn: money.SaveMarketplace.shape.allowOwn.describe("Organisations may sell with their own payment account"),
      allowMarketplace: money.SaveMarketplace.shape.allowMarketplace.describe(
        "Organisations may sell through the platform's account",
      ),
      saleModel: money.SaveMarketplace.shape.saleModel.describe(
        "Who sells (ADR 0205): agency = the organisation sells and the platform takes a commission; resale = the platform sells in its own name. Left out, it stays",
      ),
      confirm,
    }),
    dangerous: true,
    description:
      "Change what organisations may use while the marketplace is on, or switch it off. Switching it on is a decision with legal and tax weight: a platform administrator does that in the console's pages after reading the notice. Ask first.",
  },
  {
    name: "withdraw_marketplace_term_change",
    title: "Withdraw an announced change of the marketplace's terms",
    method: "DELETE",
    path: "/api/marketplace/term-changes/{id}",
    input: z.object({ id: id("Change (termChanges in platform_marketplace)"), confirm }),
    dangerous: true,
    description:
      "Withdraw a change of the marketplace's terms before it takes effect (ADR 0331): the organisations that were told hear that it doesn't come. Ask first.",
  },
  {
    name: "dsa_user_numbers",
    title: "User numbers under the DSA",
    method: "GET",
    path: "/api/dsa/recipients",
    input: empty,
    description:
      "The average monthly active recipients in the EU over the last six full months (Art. 24(3) DSA, ADR 0331), each month's numbers (in the EU, country unknown, outside the EU, left out) and the method.",
  },
  {
    name: "marketplace_organisations",
    title: "Organisations for a marketplace exception",
    method: "GET",
    path: "/api/marketplace/organisations",
    input: empty,
    description: "The organisations (id, slug, name) an exception to the marketplace's defaults can be made for.",
  },
  {
    name: "platform_marketplace_balances",
    title: "Marketplace balances",
    method: "GET",
    path: "/api/marketplace/balances",
    input: empty,
    description:
      "What every organisation is owed from marketplace sales (ADR 0205): held, available and total share, and the platform's commission on them.",
  },
  {
    name: "marketplace_tax_rates",
    title: "Marketplace tax rates",
    method: "GET",
    path: "/api/marketplace/tax-rates",
    input: empty,
    description:
      "The tax rates the host keeps for Academy's own marketplace invoices (ADR 0205): per country (or * for any other) and kind of sale (course, live, mentoring, commission, or *), in basis points, with the note for the invoice. No country's rules are built in.",
  },
  {
    name: "save_marketplace_tax_rates",
    title: "Set the marketplace tax rates",
    method: "PUT",
    path: "/api/marketplace/tax-rates",
    input: from(money.SaveTaxRates, { confirm }),
    dangerous: true,
    description:
      "Replace the whole list of tax rates (read marketplace_tax_rates first). Prices are gross; the rate's share of the price is the tax. Ask first.",
  },
  ...COMMISSION_TOOLS,
  {
    name: "platform_seller_report",
    title: "Yearly sellers' report of all organisations",
    method: "GET",
    path: "/api/marketplace/seller-report",
    input: z.object({
      year: z.number().int().min(2000).max(2100).optional().describe("Calendar year; default the last one"),
    }),
    query: ["year"],
    description:
      "The yearly sellers' report of the marketplace (ADR 0205): per organisation and quarter its sales, what was paid or credited to it, the commission, the tax and the number of sales, with its seller identity (tax number and IBAN only as hints) and missing fields. The files with full tax numbers and IBANs are downloaded in the console's pages.",
  },
  {
    name: "marketplace_claims",
    title: "Marketplace claims",
    method: "GET",
    path: "/api/marketplace/claims",
    input: empty,
    description:
      "Organisations whose marketplace balance is negative (refunds or disputes after a payout), what they owe the platform, since when, and whether it is older than the claim days (ADR 0205).",
  },
  {
    name: "settle_marketplace_claim",
    title: "Settle a marketplace claim",
    method: "POST",
    path: "/api/marketplace/claims/{tenantId}/settle",
    input: from(money.SettleClaimRequest, { tenantId: id("Organisation"), confirm }),
    dangerous: true,
    description:
      "Record that an organisation paid (part of) what it owes outside Academy, with a note: its balance goes up by the amount. Ask first.",
  },
  {
    name: "payout_runs",
    title: "Payout runs",
    method: "GET",
    path: "/api/marketplace/runs",
    input: empty,
    description:
      "The marketplace's payout runs (ADR 0205): per run its status and per organisation the amount, whether it is withheld (seller data missing, self-billing not agreed), its statement number and whether it was paid.",
  },
  {
    name: "prepare_payout_run",
    title: "Prepare a payout run",
    method: "POST",
    path: "/api/marketplace/runs",
    input: from(money.PreparePayoutRunRequest, { confirm }),
    dangerous: true,
    description:
      "Prepare a payout run of the available, unpaid shares; organisations with incomplete seller data are listed as withheld. Releasing it happens in the console's pages, by a person. Ask first.",
  },
  {
    name: "cancel_payout_run",
    title: "Cancel a payout run",
    method: "POST",
    path: "/api/marketplace/runs/{id}/cancel",
    input: z.object({ id: id("Payout run"), confirm }),
    dangerous: true,
    description:
      "Cancel a prepared payout run; the shares stay unpaid for the next run. Not while the portal is releasing it. Ask first.",
  },
  {
    name: "remind_payout_run_sellers",
    title: "Remind the sellers a run withheld",
    method: "POST",
    path: "/api/marketplace/runs/{id}/remind",
    input: z.object({ id: id("Payout run"), confirm }),
    dangerous: true,
    description:
      "Email the administrators of every organisation the payout run withheld for missing seller data, asking them to complete it (the portal's reminder). Once per run. Ask first.",
  },
  {
    name: "mark_payout",
    title: "Mark a payout paid or failed",
    method: "POST",
    path: "/api/marketplace/payouts/{id}/mark",
    input: from(money.MarkPayoutRequest, { id: id("Payout"), confirm }),
    dangerous: true,
    description:
      "A released payout reached the organisation (paid: true), or its transfer failed (paid: false, with the reason): a failed one is booked back and paid with the next run. Ask first.",
  },
  {
    name: "payout_run_csv",
    title: "A payout run as CSV",
    method: "GET",
    path: "/api/marketplace/runs/{id}/payouts.csv",
    input: withId("Payout run"),
    description:
      "A payout run as CSV: organisation, amount, currency, status, why withheld, statement number. No bank details.",
  },
  {
    name: "payout_statement_pdf",
    title: "A payout's statement",
    method: "GET",
    path: "/api/marketplace/payouts/{id}/statement.pdf",
    input: withId("Payout"),
    description:
      "The statement of a released payout as PDF: the sales and refunds it pays, the commission kept and the amount paid out.",
  },
];
