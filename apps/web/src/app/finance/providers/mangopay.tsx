"use client";

import { button, field, quiet } from "@/components/shell";
import { Copyable } from "@/components/finance";
import { useDialog } from "@/components/dialog";
import { Fact, Facts } from "@/components/parts";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { invoicingNote, KeyLine, KeysDialog, ProviderFold, Remove } from "./parts";
import { get, opt, secret, type Frame, type KeysProps, type Mangopay } from "./types";

const hooksText = (m: Mangopay) =>
  m.hooks.missing.length
    ? t("providers.mangopay.hooksMissing", { count: m.hooks.missing.length, needed: m.hooks.needed })
    : t("providers.mangopay.hooksOk");

/** The platform's Mangopay account, connected: its facts and webhook address, the keys behind "Change keys". */
export function MangopaySection({ m, frame }: { m: Mangopay; frame: Frame }) {
  const keys = useDialog();
  const { busy, act } = frame;
  return (
    <ProviderFold
      id="mangopay"
      title="Mangopay"
      about={t("providers.mangopay.about")}
      mode={m.sandbox ? t("providers.sandbox") : null}
      dashboardUrl={m.dashboardUrl}
      frame={frame}
      summary={[m.account?.clientId, hooksText(m)]}
      warn={m.hooks.missing.length > 0 || !m.academyInvoicing}
      actions={
        <>
          <button type="button" className={button} onClick={() => keys.show()}>
            {t("providers.changeKeys")}
          </button>
          <button
            type="button"
            className={quiet}
            disabled={busy}
            onClick={() => void act(() => api("/finance/mangopay/hooks", {}))}
          >
            {t("providers.mangopay.hooks")}
          </button>
          <Remove
            busy={busy}
            name="Mangopay"
            onRemove={() => void act(() => api("/finance/mangopay", undefined, "DELETE"))}
          />
        </>
      }
    >
      {invoicingNote(m.academyInvoicing)}
      <Facts>
        {m.account && (
          <Fact label={t("providers.account")}>
            {m.account.clientId} <KeyLine hint={m.account.keyHint} at={m.account.updatedAt} />
          </Fact>
        )}
        <Fact label={t("providers.facts.hooks")}>
          <span className={m.hooks.missing.length ? "text-amber-800" : ""}>{hooksText(m)}</span>
        </Fact>
      </Facts>
      <Copyable label={t("providers.webhookUrl")} value={m.webhookUrl} />
      <MangopayKeys
        m={m}
        open={keys.open}
        adding={false}
        onClose={keys.close}
        reload={frame.reload}
        onSaved={() => {}}
      />
    </ProviderFold>
  );
}

/** Mangopay's client id and API key: connecting it (the webhook address first) or changing them. */
export function MangopayKeys({ m, ...p }: KeysProps & { m: Mangopay }) {
  return (
    <KeysDialog
      name="Mangopay"
      open={p.open}
      adding={p.adding}
      configured={m.configured}
      about={t("providers.mangopay.about")}
      onClose={p.onClose}
      addresses={<Copyable label={t("providers.webhookUrl")} value={m.webhookUrl} />}
      onSubmit={async (f) => {
        await api("/finance/mangopay", undefined, "PUT", {
          clientId: get(f, "clientId"),
          apiKey: get(f, "apiKey"),
          sandbox: f.get("sandbox") === "on",
          hookEmail: opt(f, "hookEmail") ?? null,
        });
        await p.reload();
        p.onSaved();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="grid gap-1">
          {t("providers.mangopay.clientId")}
          <input className={field} name="clientId" required defaultValue={m.account?.clientId ?? ""} />
        </label>
        <label className="grid gap-1">
          {t("providers.mangopay.apiKey")}
          <input className={field} name="apiKey" {...secret} required />
        </label>
        <label className="grid gap-1">
          {t("providers.mangopay.hookEmail")}
          <input className={field} name="hookEmail" type="email" defaultValue={m.account?.hookEmail ?? ""} />
        </label>
      </div>
      <label className="flex items-center gap-2">
        <input type="checkbox" name="sandbox" defaultChecked={m.sandbox ?? true} />
        {t("providers.sandbox")}
      </label>
    </KeysDialog>
  );
}
