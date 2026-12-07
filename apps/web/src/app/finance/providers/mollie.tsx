"use client";

import { button, field, quiet } from "@/components/shell";
import { Copyable } from "@/components/finance";
import { useDialog } from "@/components/dialog";
import { Fact, Facts } from "@/components/parts";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { invoicingNote, KeyLine, KeysDialog, ProviderFold, Remove } from "./parts";
import { get, opt, secret, type Frame, type KeysProps, type Mollie } from "./types";

const appText = (m: Mollie) =>
  m.app ? t("providers.mollie.app", { clientId: m.app.clientId }) : t("providers.mollie.noApp");

/** The platform's Mollie account, connected: its facts and redirect address, the keys behind "Change keys". */
export function MollieSection({ m, frame }: { m: Mollie; frame: Frame }) {
  const keys = useDialog();
  const { busy, act } = frame;
  return (
    <ProviderFold
      id="mollie"
      title="Mollie"
      about={t("providers.mollie.about")}
      mode={m.testmode ? t("providers.testMode") : null}
      dashboardUrl={m.dashboardUrl}
      frame={frame}
      summary={[m.account?.name ?? m.account?.organizationId, appText(m)]}
      warn={!m.academyInvoicing}
      actions={
        <>
          <button type="button" className={button} onClick={() => keys.show()}>
            {t("providers.changeKeys")}
          </button>
          {m.app && (
            <button
              type="button"
              className={quiet}
              disabled={busy}
              onClick={() => void act(() => api("/finance/mollie", undefined, "PUT", { app: null }))}
            >
              {t("providers.mollie.removeApp")}
            </button>
          )}
          <Remove
            busy={busy}
            name="Mollie"
            onRemove={() => void act(() => api("/finance/mollie", undefined, "DELETE"))}
          />
        </>
      }
    >
      {invoicingNote(m.academyInvoicing)}
      <Facts>
        {m.account && (
          <Fact label={t("providers.account")}>
            {m.account.name ?? m.account.organizationId} <KeyLine hint={m.account.keyHint} at={m.account.updatedAt} />
          </Fact>
        )}
        <Fact label={t("providers.facts.app")}>{appText(m)}</Fact>
      </Facts>
      <Copyable label={t("providers.mollie.redirectUri")} value={m.redirectUri} />
      <MollieKeys m={m} open={keys.open} adding={false} onClose={keys.close} reload={frame.reload} onSaved={() => {}} />
    </ProviderFold>
  );
}

/** Mollie's API key and OAuth app: connecting it (with the redirect address first) or changing them. */
export function MollieKeys({ m, ...p }: KeysProps & { m: Mollie }) {
  return (
    <KeysDialog
      name="Mollie"
      open={p.open}
      adding={p.adding}
      configured={m.configured}
      about={t("providers.mollie.about")}
      onClose={p.onClose}
      addresses={<Copyable label={t("providers.mollie.redirectUri")} value={m.redirectUri} />}
      onSubmit={async (f) => {
        const app = get(f, "clientId")
          ? { clientId: get(f, "clientId"), clientSecret: get(f, "clientSecret") }
          : undefined;
        await api("/finance/mollie", undefined, "PUT", { apiKey: opt(f, "apiKey"), ...(app ? { app } : {}) });
        await p.reload();
        p.onSaved();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="grid gap-1">
          {t("providers.mollie.apiKey")}
          <input className={field} name="apiKey" {...secret} placeholder="live_…" required={!m.configured} />
        </label>
        <label className="grid gap-1">
          {t("providers.mollie.clientId")}
          <input className={field} name="clientId" placeholder="app_…" />
        </label>
        <label className="grid gap-1">
          {t("providers.mollie.clientSecret")}
          <input className={field} name="clientSecret" {...secret} />
        </label>
      </div>
      {m.configured && <p className="text-xs text-slate-500">{t("providers.mollie.keep")}</p>}
    </KeysDialog>
  );
}
