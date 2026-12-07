"use client";

import { useState } from "react";
import { button, field } from "@/components/shell";
import { Copyable } from "@/components/finance";
import { useDialog } from "@/components/dialog";
import { Fact, Facts } from "@/components/parts";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { invoicingNote, KeyLine, KeysDialog, ProviderFold, Remove } from "./parts";
import { get, opt, secret, type Adyen, type Frame, type KeysProps } from "./types";

const yesNo = (on: boolean) => (on ? t("providers.yes") : t("providers.no"));
const hmacText = (a: Adyen) =>
  t("providers.adyen.hmac", { standard: yesNo(a.hmac.standard), platform: yesNo(a.hmac.platform) });

/** The platform's Adyen for Platforms account, connected: its facts and two webhook addresses, the keys behind "Change keys". */
export function AdyenSection({ a, frame }: { a: Adyen; frame: Frame }) {
  const keys = useDialog();
  const { busy, act } = frame;
  const hmacOk = a.hmac.standard && a.hmac.platform;
  return (
    <ProviderFold
      id="adyen"
      title="Adyen for Platforms"
      about={t("providers.adyen.about")}
      mode={a.live ? null : t("providers.testMode")}
      dashboardUrl={a.dashboardUrl}
      frame={frame}
      summary={[a.account?.merchantAccount, hmacText(a)]}
      warn={!hmacOk || !a.academyInvoicing}
      actions={
        <>
          <button type="button" className={button} onClick={() => keys.show()}>
            {t("providers.changeKeys")}
          </button>
          <Remove
            busy={busy}
            name="Adyen"
            onRemove={() => void act(() => api("/finance/adyen", undefined, "DELETE"))}
          />
        </>
      }
    >
      {invoicingNote(a.academyInvoicing)}
      <Facts>
        {a.account && (
          <Fact label={t("providers.account")}>
            {a.account.merchantAccount} · {a.account.balancePlatform} · {a.account.liableBalanceAccount}{" "}
            <KeyLine hint={a.account.keyHint} at={a.account.updatedAt} />
          </Fact>
        )}
        <Fact label={t("providers.facts.hmac")}>
          <span className={hmacOk ? "" : "text-amber-800"}>{hmacText(a)}</span>
        </Fact>
      </Facts>
      <AdyenAddresses a={a} />
      <AdyenKeys
        a={a}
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

function AdyenAddresses({ a }: { a: Adyen }) {
  return (
    <div className="space-y-2">
      <Copyable label={t("providers.adyen.webhookUrl")} value={a.webhookUrl} />
      <Copyable label={t("providers.adyen.platformWebhookUrl")} value={a.platformWebhookUrl} />
    </div>
  );
}

/** Adyen's accounts, three API keys and two HMAC keys, all entered again: connecting it or changing them. */
export function AdyenKeys({ a, ...p }: KeysProps & { a: Adyen }) {
  // Starts as the account is (the dialog mounts anew on each opening, see its key), so changing keys
  // never switches a live account to test mode unnoticed.
  const [live, setLive] = useState(!!a.live);
  return (
    <KeysDialog
      name="Adyen for Platforms"
      open={p.open}
      adding={p.adding}
      configured={a.configured}
      about={t("providers.adyen.about")}
      onClose={p.onClose}
      addresses={<AdyenAddresses a={a} />}
      onSubmit={async (f) => {
        await api("/finance/adyen", undefined, "PUT", {
          live,
          livePrefix: live ? get(f, "livePrefix") : null,
          merchantAccount: get(f, "merchantAccount"),
          balancePlatform: get(f, "balancePlatform"),
          liableBalanceAccount: get(f, "liableBalanceAccount"),
          checkoutKey: get(f, "checkoutKey"),
          platformKey: get(f, "platformKey"),
          lemKey: get(f, "lemKey"),
          hmacKey: opt(f, "hmacKey") ?? null,
          platformHmacKey: opt(f, "platformHmacKey") ?? null,
        });
        await p.reload();
        p.onSaved();
      }}
    >
      <p className="text-xs text-slate-500">{t("providers.allAgain")}</p>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} />
        {t("providers.live")}
      </label>
      <div className="grid gap-3 sm:grid-cols-3">
        {live && (
          <label className="grid gap-1">
            {t("providers.adyen.livePrefix")}
            <input className={field} name="livePrefix" required />
          </label>
        )}
        <label className="grid gap-1">
          {t("providers.adyen.merchantAccount")}
          <input className={field} name="merchantAccount" required defaultValue={a.account?.merchantAccount ?? ""} />
        </label>
        <label className="grid gap-1">
          {t("providers.adyen.balancePlatform")}
          <input className={field} name="balancePlatform" required defaultValue={a.account?.balancePlatform ?? ""} />
        </label>
        <label className="grid gap-1">
          {t("providers.adyen.liableBalanceAccount")}
          <input
            className={field}
            name="liableBalanceAccount"
            required
            placeholder="BA…"
            defaultValue={a.account?.liableBalanceAccount ?? ""}
          />
        </label>
        <label className="grid gap-1">
          {t("providers.adyen.checkoutKey")}
          <input className={field} name="checkoutKey" {...secret} required />
        </label>
        <label className="grid gap-1">
          {t("providers.adyen.platformKey")}
          <input className={field} name="platformKey" {...secret} required />
        </label>
        <label className="grid gap-1">
          {t("providers.adyen.lemKey")}
          <input className={field} name="lemKey" {...secret} required />
        </label>
        <label className="grid gap-1">
          {t("providers.adyen.hmacKey")}
          <input className={field} name="hmacKey" {...secret} />
        </label>
        <label className="grid gap-1">
          {t("providers.adyen.platformHmacKey")}
          <input className={field} name="platformHmacKey" {...secret} />
        </label>
      </div>
    </KeysDialog>
  );
}
