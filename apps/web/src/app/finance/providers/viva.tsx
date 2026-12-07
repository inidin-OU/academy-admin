"use client";

import { useState } from "react";
import { button, field, quiet } from "@/components/shell";
import { Copyable } from "@/components/finance";
import { useDialog } from "@/components/dialog";
import { Fact, Facts } from "@/components/parts";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { invoicingNote, KeyLine, KeysDialog, ProviderFold, Remove } from "./parts";
import { get, secret, type Frame, type KeysProps, type Viva } from "./types";

const yesNo = (on: boolean) => (on ? t("providers.yes") : t("providers.no"));
const isvHooksText = (v: Viva) =>
  v.isvWebhooks ? t("providers.viva.isvHooksOk") : t("providers.viva.isvHooksMissing");

/** The platform's Viva.com accounts, connected: their facts and four addresses, the keys behind "Change keys". */
export function VivaSection({ v, frame }: { v: Viva; frame: Frame }) {
  const keys = useDialog();
  const { busy, act } = frame;
  return (
    <ProviderFold
      id="viva"
      title="Viva.com"
      about={t("providers.viva.about")}
      mode={v.live ? null : t("providers.testMode")}
      dashboardUrl={v.dashboardUrl}
      frame={frame}
      summary={[v.account?.partnerName, v.isv ? isvHooksText(v) : null]}
      warn={(v.isv && !v.isvWebhooks) || !v.academyInvoicing}
      actions={
        <>
          <button type="button" className={button} onClick={() => keys.show()}>
            {t("providers.changeKeys")}
          </button>
          {v.isv && (
            <button
              type="button"
              className={quiet}
              disabled={busy}
              onClick={() => void act(() => api("/finance/viva/hooks", {}))}
            >
              {t("providers.viva.registerHooks")}
            </button>
          )}
          <Remove busy={busy} name="Viva" onRemove={() => void act(() => api("/finance/viva", undefined, "DELETE"))} />
        </>
      }
    >
      {invoicingNote(v.academyInvoicing)}
      <Facts>
        {v.account && (
          <Fact label={t("providers.account")}>
            {v.account.partnerName} ·{" "}
            {t("providers.viva.accounts", { marketplace: yesNo(v.marketplace), isv: yesNo(v.isv) })}{" "}
            <KeyLine hint={v.account.keyHint} at={v.account.updatedAt} />
          </Fact>
        )}
        {v.isv && (
          <Fact label={t("providers.facts.isvHooks")}>
            <span className={v.isvWebhooks ? "" : "text-amber-800"}>{isvHooksText(v)}</span>
          </Fact>
        )}
      </Facts>
      <VivaAddresses v={v} />
      <VivaKeys
        v={v}
        key={keys.open ? "open" : "closed"}
        open={keys.open}
        adding={false}
        onClose={keys.close}
        reload={frame.reload}
        onSaved={() => {}}
      />
    </ProviderFold>
  );
}

function VivaAddresses({ v }: { v: Viva }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <Copyable label={t("providers.viva.webhookUrl")} value={v.webhookUrl} />
      <Copyable label={t("providers.viva.isvWebhookUrl")} value={v.isvWebhookUrl} />
      <Copyable label={t("providers.viva.returnUrl")} value={v.returnUrl} />
      <Copyable label={t("providers.viva.failureUrl")} value={v.failureUrl} />
    </div>
  );
}

/** Viva's marketplace and ISV accounts, all entered again: connecting it (the addresses first) or changing them. */
export function VivaKeys({ v, ...p }: KeysProps & { v: Viva }) {
  // Starts as the account is (the dialog mounts anew on each opening, see its key), so changing keys
  // never switches a live account to test mode unnoticed.
  const [live, setLive] = useState(!!v.live);
  const [market, setMarket] = useState(true);
  const [isv, setIsv] = useState(true);
  const check = (label: string, on: boolean, set: (on: boolean) => void) => (
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
      {label}
    </label>
  );
  return (
    <KeysDialog
      name="Viva.com"
      open={p.open}
      adding={p.adding}
      configured={v.configured}
      about={t("providers.viva.about")}
      onClose={p.onClose}
      addresses={<VivaAddresses v={v} />}
      disabled={!market && !isv}
      onSubmit={async (f) => {
        await api("/finance/viva", undefined, "PUT", {
          live,
          partnerName: get(f, "partnerName"),
          logoUrl: get(f, "logoUrl"),
          marketplace: market
            ? {
                merchantId: get(f, "merchantId"),
                apiKey: get(f, "apiKey"),
                clientId: get(f, "clientId"),
                clientSecret: get(f, "clientSecret"),
                sourceCode: get(f, "sourceCode"),
              }
            : null,
          isv: isv
            ? {
                clientId: get(f, "isvClientId"),
                clientSecret: get(f, "isvClientSecret"),
                resellerId: get(f, "resellerId"),
                resellerKey: get(f, "resellerKey"),
              }
            : null,
        });
        await p.reload();
        p.onSaved();
      }}
    >
      <p className="text-xs text-slate-500">{t("providers.allAgain")}</p>
      <div className="flex flex-wrap gap-4">
        {check(t("providers.live"), live, setLive)}
        {check(t("providers.viva.marketplace"), market, setMarket)}
        {check(t("providers.viva.isv"), isv, setIsv)}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1">
          {t("providers.viva.partnerName")}
          <input className={field} name="partnerName" required defaultValue={v.account?.partnerName ?? ""} />
        </label>
        <label className="grid gap-1">
          {t("providers.viva.logoUrl")}
          <input
            className={field}
            name="logoUrl"
            type="url"
            required
            placeholder="https://"
            defaultValue={v.account?.logoUrl ?? ""}
          />
        </label>
      </div>
      {market && <MarketFields v={v} />}
      {isv && <IsvFields v={v} />}
    </KeysDialog>
  );
}

function MarketFields({ v }: { v: Viva }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="grid gap-1">
        {t("providers.viva.merchantId")}
        <input className={field} name="merchantId" required defaultValue={v.account?.merchantId ?? ""} />
      </label>
      <label className="grid gap-1">
        {t("providers.viva.apiKey")}
        <input className={field} name="apiKey" {...secret} required />
      </label>
      <label className="grid gap-1">
        {t("providers.viva.sourceCode")}
        <input className={field} name="sourceCode" required defaultValue={v.account?.sourceCode ?? ""} />
      </label>
      <label className="grid gap-1">
        {t("providers.viva.clientId")}
        <input className={field} name="clientId" required defaultValue={v.account?.clientId ?? ""} />
      </label>
      <label className="grid gap-1">
        {t("providers.viva.clientSecret")}
        <input className={field} name="clientSecret" {...secret} required />
      </label>
    </div>
  );
}

function IsvFields({ v }: { v: Viva }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="grid gap-1">
        {t("providers.viva.isvClientId")}
        <input className={field} name="isvClientId" required defaultValue={v.account?.isvClientId ?? ""} />
      </label>
      <label className="grid gap-1">
        {t("providers.viva.isvClientSecret")}
        <input className={field} name="isvClientSecret" {...secret} required />
      </label>
      <label className="grid gap-1">
        {t("providers.viva.resellerId")}
        <input className={field} name="resellerId" required defaultValue={v.account?.resellerId ?? ""} />
      </label>
      <label className="grid gap-1">
        {t("providers.viva.resellerKey")}
        <input className={field} name="resellerKey" {...secret} required />
      </label>
    </div>
  );
}
