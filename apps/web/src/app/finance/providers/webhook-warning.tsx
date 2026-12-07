import { t } from "@/lib/i18n";

/** What the console knows of the platform's Stripe webhook (GET /api/finance/stripe): null without an account. */
export type Webhook = { found: boolean; missing: string[]; error: boolean } | null;

/** One line for the webhook's state, for summaries and facts. */
export const webhookText = (w: Webhook) =>
  !w
    ? "—"
    : w.error
      ? t("providers.webhookError")
      : w.found
        ? w.missing.length
          ? t("providers.webhookMissing", { events: w.missing.join(", ") })
          : t("providers.webhookOk")
        : t("providers.webhookNone");

/**
 * The portal no longer completes the webhook's events when it starts (it writes no operator setting),
 * so what is missing is said here, loudly: orders and subscriptions that depend on those events don't
 * reach the portal. Saving the keys again adds the events; so does Stripe's dashboard.
 */
export function WebhookWarning({ webhook, url }: { webhook: Webhook; url: string | null }) {
  if (!webhook || (!webhook.error && webhook.found && !webhook.missing.length)) return null;
  const why = webhook.error
    ? t("providers.stripe.webhookWarnError")
    : !webhook.found
      ? t("providers.stripe.webhookWarnNone", { url: url ?? "–" })
      : t("providers.stripe.webhookWarnMissing", { events: webhook.missing.join(", ") });
  return (
    <div
      role="alert"
      data-testid="stripe-webhook-warning"
      className="space-y-1 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100"
    >
      <p className="font-medium">{t("providers.stripe.webhookWarnTitle")}</p>
      <p>{why}</p>
    </div>
  );
}
