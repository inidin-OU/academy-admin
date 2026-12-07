/** The platform's Stripe account (the portal's ADR 0200): status, connecting, the Connect webhook, removing it, and reading past payments once. */
import type { FastifyInstance } from "fastify";
import { AuthError } from "../auth.js";
import { backfillPlatformPayments } from "../finance-ledger.js";
import { sealSecret } from "../org-audit.js";
import {
  CONNECT_WEBHOOK_EVENTS,
  ensurePlatformWebhook,
  forgetWebhookStatus,
  isLiveKey,
  PaymentError,
  PLATFORM_WEBHOOK_EVENTS,
  type StripeAccess,
  stripeAccount,
  stripeKeyHint,
  stripeTaxStatus,
} from "../payment-providers.js";
import { iso } from "./payments.js";
import { SaveConnectWebhook, SaveStripe } from "./schemas.js";
import { openStripe, platformStripeRow, platformStripeWebhook, type StripeRow } from "./stripe-access.js";
import type { FinanceContext } from "./context.js";

type Tools = ReturnType<typeof stripeTools>;

/** What the Stripe routes share. */
function stripeTools(c: FinanceContext) {
  const { sql, config, portal } = c;
  const stripeRow = () => platformStripeRow(sql);
  const stripeAccess = (row: StripeRow | null) => openStripe(config, row);
  const stripeHook = () => portal("/v1/payments/stripe/webhook");
  const taxOf = async (s: StripeAccess | null) => (s ? stripeTaxStatus(s) : null);
  /** Automatic tax needs Stripe Tax ready, or Stripe refuses every Checkout (the portal's ADR 0419). */
  const requireTax = async (s: StripeAccess | null) => {
    const tax = await taxOf(s);
    if (!tax)
      throw new AuthError(502, "payment_provider", "Stripe could not be reached to check its tax settings; try again");
    if (!tax.active)
      throw new AuthError(
        409,
        "stripe_tax_not_ready",
        `Stripe Tax isn't set up in this Stripe account${tax.missing.length ? ` (missing: ${tax.missing.join(", ").replace(/_/g, " ")})` : ""}. Finish it in Stripe under Settings → Tax, or leave automatic tax off.`,
      );
  };
  const stripeWebhook = (row: StripeRow | null) => platformStripeWebhook(config, row);
  return { stripeRow, stripeAccess, stripeHook, taxOf, requireTax, stripeWebhook };
}

function getStripeRoute(app: FastifyInstance, c: FinanceContext, t: Tools) {
  const { sql, read, portal } = c;
  const { stripeRow, stripeAccess, stripeHook, taxOf, stripeWebhook } = t;
  app.get("/api/finance/stripe", read, async () => {
    const [state] = await sql<
      { lastEventAt: Date | null; lastEventType: string | null; backfilledAt: Date | null }[]
    >`select last_event_at, last_event_type, backfilled_at from platform_stripe_state`;
    const row = await stripeRow();
    return {
      configured: !!row,
      live: row ? row.livemode : null,
      account: row
        ? { id: row.accountId, name: row.accountName, keyHint: row.keyHint, updatedAt: row.updatedAt.toISOString() }
        : null,
      webhookUrl: stripeHook(),
      webhookEvents: [...PLATFORM_WEBHOOK_EVENTS],
      automaticTax: !!row?.automaticTax,
      // Stripe Tax in the account (null without one, or when Stripe couldn't be asked).
      tax: row ? await taxOf(stripeAccess(row)) : null,
      invoices: !!row?.invoices,
      webhook: await stripeWebhook(row),
      lastEventAt: iso(state?.lastEventAt),
      lastEventType: state?.lastEventType ?? null,
      backfilledAt: iso(state?.backfilledAt),
      dashboardUrl: row
        ? row.livemode
          ? "https://dashboard.stripe.com/payments"
          : "https://dashboard.stripe.com/test/payments"
        : null,
      connect: {
        webhookUrl: portal("/v1/payments/stripe/connect-webhook"),
        webhookEvents: [...CONNECT_WEBHOOK_EVENTS],
        configured: !!row?.connectWebhookSecret,
      },
    };
  });
}

function putStripeRoute(app: FastifyInstance, c: FinanceContext, t: Tools) {
  const { sql, auth, write, urls, config, master, logged } = c;
  const { stripeRow, stripeAccess, stripeHook, requireTax } = t;
  /** Connects the platform's Stripe account: the key is checked with Stripe before it is stored, sealed as the portal opens it. */
  app.put("/api/finance/stripe", write, async (req) => {
    const body = SaveStripe.parse(req.body);
    if (!body.secretKey && !body.webhookSecret) {
      // Options only: the stored keys stay. Automatic tax only with Stripe Tax set up in the account.
      if (body.automaticTax) {
        // No account, no key here, or a key not sealed with the console's key: each said as such, not as Stripe unreachable.
        const row = await stripeRow();
        if (!row) throw new AuthError(409, "stripe_not_configured", "the platform has no Stripe account");
        if (!config.consoleKey)
          throw new AuthError(
            409,
            "no_console_key",
            "the console has no CONSOLE_KMS_KEY to open the platform's Stripe key",
          );
        const s = stripeAccess(row);
        if (!s)
          throw new AuthError(
            409,
            "sealed_elsewhere",
            "the stored key isn't sealed with the console's key (the portal's console-keys rekey moves it)",
          );
        await requireTax(s);
      }
      const rows =
        await sql`update platform_stripe set automatic_tax = ${body.automaticTax}, invoices = ${body.invoices}, updated_by = null, updated_at = now()`;
      if (!rows.count)
        throw new AuthError(400, "stripe_keys_required", "enter the Stripe secret key and webhook signing secret");
      await auth.audit(
        req.staff!.id,
        "platform_stripe_options_changed",
        { automaticTax: body.automaticTax, invoices: body.invoices },
        req.ip,
      );
      return { ok: true };
    }
    if (!body.secretKey || !body.webhookSecret)
      throw new AuthError(400, "stripe_keys_required", "enter the Stripe secret key and webhook signing secret");
    const key = master();
    let account: { id: string | null; name: string | null };
    try {
      account = await stripeAccount(urls.stripeUrl, body.secretKey);
    } catch (err) {
      if (err instanceof PaymentError && err.status === 401)
        throw new AuthError(400, "stripe_key_invalid", "Stripe did not accept this secret key");
      logged(err, "stripe account check failed");
      throw new AuthError(502, "payment_provider", "Stripe could not be reached to check the key; try again");
    }
    if (body.automaticTax) await requireTax({ apiUrl: urls.stripeUrl, secretKey: body.secretKey });
    await sql`
      insert into platform_stripe (id, secret_key, webhook_secret, key_hint, account_id, account_name, livemode, automatic_tax, invoices, updated_by)
      values (true, ${sealSecret(key, body.secretKey)}, ${sealSecret(key, body.webhookSecret)}, ${stripeKeyHint(body.secretKey)}, ${account.id}, ${account.name},
              ${isLiveKey(body.secretKey)}, ${body.automaticTax}, ${body.invoices}, null)
      on conflict (id) do update set secret_key = excluded.secret_key, webhook_secret = excluded.webhook_secret, key_hint = excluded.key_hint,
        account_id = excluded.account_id, account_name = excluded.account_name, livemode = excluded.livemode, automatic_tax = excluded.automatic_tax,
        invoices = excluded.invoices, updated_by = null, updated_at = now()`;
    forgetWebhookStatus();
    // The endpoint that points at the portal gets the events it lacks, as the portal does on start (its ADR 0092).
    const hook = stripeHook();
    if (hook)
      await ensurePlatformWebhook({ apiUrl: urls.stripeUrl, secretKey: body.secretKey }, hook).catch((err: unknown) =>
        logged(err, "stripe webhook check failed"),
      );
    // Ids only: no keys in the log.
    await auth.audit(
      req.staff!.id,
      "platform_stripe_connected",
      { accountId: account.id, livemode: isLiveKey(body.secretKey) },
      req.ip,
    );
    return { ok: true, account };
  });
}

function putStripeConnectRoute(app: FastifyInstance, c: FinanceContext) {
  const { sql, auth, write, seal } = c;
  /** The Connect webhook's signing secret (the portal's ADR 0205, M5b); null forgets it. */
  app.put("/api/finance/stripe/connect", write, async (req) => {
    const body = SaveConnectWebhook.parse(req.body);
    const rows =
      await sql`update platform_stripe set connect_webhook_secret = ${seal(body.connectWebhookSecret)}, updated_by = null, updated_at = now()`;
    if (!rows.count) throw new AuthError(409, "stripe_not_configured", "connect the platform's Stripe account first");
    await auth.audit(
      req.staff!.id,
      body.connectWebhookSecret ? "platform_stripe_connect_webhook_saved" : "platform_stripe_connect_webhook_removed",
      {},
      req.ip,
    );
    return { ok: true };
  });
}

function deleteStripeRoute(app: FastifyInstance, c: FinanceContext) {
  const { sql, auth, write } = c;
  app.delete("/api/finance/stripe", write, async (req) => {
    const rows = await sql`delete from platform_stripe`;
    if (!rows.count) throw new AuthError(404, "not_found", "no platform Stripe account");
    forgetWebhookStatus();
    await auth.audit(req.staff!.id, "platform_stripe_removed", {}, req.ip);
    return { ok: true };
  });
}

function postBackfillRoute(app: FastifyInstance, c: FinanceContext, t: Tools) {
  const { sql, auth, write, master, logged } = c;
  const { stripeRow, stripeAccess } = t;
  /** Reads the past payments from Stripe once; again changes nothing already there. */
  app.post("/api/finance/backfill", write, async (req) => {
    const row = await stripeRow();
    if (!row) throw new AuthError(409, "stripe_not_configured", "the platform has no Stripe account");
    master();
    const s = stripeAccess(row);
    if (!s)
      throw new AuthError(
        409,
        "sealed_elsewhere",
        "the stored key isn't sealed with the console's key (the portal's console-keys rekey moves it)",
      );
    let result: { invoices: number; sessions: number; recorded: number };
    try {
      result = await backfillPlatformPayments(sql, s);
    } catch (err) {
      if (!(err instanceof PaymentError)) throw err;
      logged(err, "stripe backfill failed");
      throw new AuthError(502, "stripe_failed", err.message);
    }
    await auth.audit(req.staff!.id, "finance_backfilled", { target: "platform_payments", ...result }, req.ip);
    return result;
  });
}

/** The platform's Stripe account (the portal's ADR 0200): status, connecting, the Connect webhook, removing it, and reading past payments once. In the order the routes always had. */
export function stripeRoutes(app: FastifyInstance, c: FinanceContext) {
  const t = stripeTools(c);
  getStripeRoute(app, c, t);
  putStripeRoute(app, c, t);
  putStripeConnectRoute(app, c);
  deleteStripeRoute(app, c);
  postBackfillRoute(app, c, t);
}
