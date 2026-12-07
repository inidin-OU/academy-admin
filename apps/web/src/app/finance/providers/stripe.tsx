"use client";

import { button, field, quiet, when } from "@/components/shell";
import { Copyable } from "@/components/finance";
import { FormDialog, useDialog } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { Fact, Facts } from "@/components/parts";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { Events, KeyLine, KeysDialog, ProviderFold, Remove } from "./parts";
import { get, opt, secret, type Frame, type KeysProps, type Stripe } from "./types";
import { WebhookWarning, webhookText } from "./webhook-warning";

/** The platform's Stripe account, connected: its facts, its webhook, Connect, and the keys behind "Change keys". */
export function StripeSection({ s, frame }: { s: Stripe; frame: Frame }) {
  const keys = useDialog();
  const { busy, act } = frame;
  return (
    <ProviderFold
      id="stripe"
      title="Stripe"
      about={t("providers.stripe.about")}
      mode={s.live ? null : t("providers.testMode")}
      dashboardUrl={s.dashboardUrl}
      frame={frame}
      summary={[
        s.account?.name ?? s.account?.id,
        webhookText(s.webhook),
        s.lastEventAt ? t("providers.lastEventShort", { at: when(s.lastEventAt) }) : null,
      ]}
      warn={!s.webhook?.found || !!s.webhook.missing.length}
      actions={
        <>
          <button type="button" className={button} onClick={() => keys.show()}>
            {t("providers.changeKeys")}
          </button>
          <button
            type="button"
            className={quiet}
            disabled={busy}
            onClick={() =>
              void act(() =>
                api<{ invoices: number; sessions: number; recorded: number }>("/finance/backfill", {}),
              ).then((r) => r && frame.onNotice(t("providers.stripe.backfillDone", r)))
            }
          >
            {t("providers.stripe.backfill")}
          </button>
          <Remove
            busy={busy}
            name="Stripe"
            onRemove={() => void act(() => api("/finance/stripe", undefined, "DELETE"))}
          />
        </>
      }
    >
      <WebhookWarning webhook={s.webhook} url={s.webhookUrl} />
      <StripeFacts s={s} />
      <Copyable label={t("providers.webhookUrl")} value={s.webhookUrl} />
      <Events events={s.webhookEvents} />
      <StripeConnect s={s} frame={frame} />
      <StripeKeys
        s={s}
        open={keys.open}
        adding={false}
        onClose={keys.close}
        reload={frame.reload}
        onSaved={(notice) => frame.onNotice(notice ?? null)}
      />
    </ProviderFold>
  );
}

function StripeFacts({ s }: { s: Stripe }) {
  if (!s.account) return null;
  const blocks = s.automaticTax && s.tax && !s.tax.active;
  return (
    <Facts>
      <Fact label={t("providers.account")}>
        {s.account.name ?? s.account.id ?? "–"} <KeyLine hint={s.account.keyHint} at={s.account.updatedAt} />
      </Fact>
      <Fact label={t("providers.webhook")}>{webhookText(s.webhook)}</Fact>
      <Fact label={t("providers.stripe.lastEvent")}>
        {s.lastEventAt ? `${when(s.lastEventAt)} · ${s.lastEventType}` : t("providers.never")}
      </Fact>
      <Fact label={t("providers.stripe.automaticTax")}>{s.automaticTax ? t("providers.yes") : t("providers.no")}</Fact>
      {/* Automatic tax without Stripe Tax set up makes Stripe refuse every Checkout (the portal's ADR 0419). */}
      <Fact label={t("providers.stripe.tax")} testId="stripe-tax">
        <span className={blocks ? "font-medium text-red-700 dark:text-red-400" : undefined}>
          {taxText(s.tax)}
          {blocks && <span className="block">{t("providers.stripe.taxBlocks")}</span>}
        </span>
      </Fact>
      <Fact label={t("providers.stripe.invoices")}>{s.invoices ? t("providers.yes") : t("providers.no")}</Fact>
      <Fact label={t("providers.stripe.backfilled")}>
        {s.backfilledAt ? when(s.backfilledAt) : t("providers.never")}
      </Fact>
    </Facts>
  );
}

function taxText(tax: Stripe["tax"]) {
  if (!tax) return t("providers.stripe.taxUnknown");
  if (tax.active) return t("providers.stripe.taxActive");
  return t("providers.stripe.taxPending", { missing: tax.missing.map((m) => m.replace(/_/g, " ")).join(", ") || "–" });
}

/** Stripe Connect's own webhook, folded with on/off; its signing secret is set in a dialog. */
function StripeConnect({ s, frame }: { s: Stripe; frame: Frame }) {
  const secretDialog = useDialog();
  const { write, busy, act, reload } = frame;
  return (
    <Fold
      id="stripe-connect"
      title={t("providers.stripe.connectTitle")}
      meta={s.connect.configured ? t("providers.stripe.connectOn") : t("providers.stripe.connectOff")}
    >
      <p className="text-slate-600">{t("providers.stripe.connectAbout")}</p>
      <Copyable label={t("providers.webhookUrl")} value={s.connect.webhookUrl} />
      <Events events={s.connect.webhookEvents} />
      {write && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} onClick={() => secretDialog.show()}>
            {t("providers.stripe.connectSetSecret")}
          </button>
          {s.connect.configured && (
            <button
              type="button"
              className={quiet}
              disabled={busy}
              onClick={() =>
                void act(() => api("/finance/stripe/connect", undefined, "PUT", { connectWebhookSecret: null }))
              }
            >
              {t("providers.stripe.connectRemove")}
            </button>
          )}
        </div>
      )}
      <FormDialog
        {...secretDialog.props}
        title={t("providers.stripe.connectTitle")}
        description={t("providers.stripe.connectAbout")}
        onSubmit={async (f) => {
          await api("/finance/stripe/connect", undefined, "PUT", { connectWebhookSecret: get(f, "connect") });
          await reload();
        }}
      >
        <label className="grid gap-1">
          {t("providers.stripe.connectSecret")}
          <input className={field} name="connect" {...secret} placeholder="whsec_…" required />
        </label>
      </FormDialog>
    </Fold>
  );
}

/** Stripe's keys and options: connecting it (with the webhook to set up first) or changing them. */
export function StripeKeys({ s, ...p }: KeysProps & { s: Stripe }) {
  return (
    <KeysDialog
      name="Stripe"
      open={p.open}
      adding={p.adding}
      configured={s.configured}
      about={t("providers.stripe.about")}
      onClose={p.onClose}
      addresses={
        <div className="space-y-2">
          <Copyable label={t("providers.webhookUrl")} value={s.webhookUrl} />
          <Events events={s.webhookEvents} />
        </div>
      }
      onSubmit={async (f) => {
        const keys =
          get(f, "secretKey") || get(f, "webhookSecret")
            ? { secretKey: opt(f, "secretKey"), webhookSecret: opt(f, "webhookSecret") }
            : {};
        await api("/finance/stripe", undefined, "PUT", {
          ...keys,
          automaticTax: f.get("automaticTax") === "on",
          invoices: f.get("invoices") === "on",
        });
        await p.reload();
        p.onSaved(t(Object.keys(keys).length ? "providers.stripe.saved" : "providers.stripe.savedOptions"));
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1">
          {t("providers.stripe.secretKey")}
          <input className={field} name="secretKey" {...secret} placeholder="sk_live_…" required={!s.configured} />
        </label>
        <label className="grid gap-1">
          {t("providers.stripe.webhookSecret")}
          <input className={field} name="webhookSecret" {...secret} placeholder="whsec_…" required={!s.configured} />
        </label>
      </div>
      {s.configured && <p className="text-xs text-slate-500">{t("providers.stripe.keep")}</p>}
      <label className="flex items-start gap-2">
        <input type="checkbox" name="automaticTax" defaultChecked={s.automaticTax} className="mt-1" />
        <span>{t("providers.stripe.automaticTaxOption")}</span>
      </label>
      <label className="flex items-start gap-2">
        <input type="checkbox" name="invoices" defaultChecked={s.invoices} className="mt-1" />
        <span>{t("providers.stripe.invoicesOption")}</span>
      </label>
    </KeysDialog>
  );
}
