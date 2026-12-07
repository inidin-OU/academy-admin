"use client";

/** The payout settings: four tabs of one form, saved together. */
import { useState } from "react";
import { button, card } from "@/components/shell";
import { Panel } from "@/components/tabs";
import { t, type MessageKey } from "@/lib/i18n";
import type { MarketplaceView, Payouts } from "@/lib/marketplace";
import { PAYOUT_TABS, type Tab } from "./common";
import { usePayoutForm } from "./payout-form";
import { DocumentsTab } from "./payout-documents";
import { MoneyTab, RefundsTab } from "./payout-money";
import { ProvidersTab } from "./payout-providers";

/** Save, and whether anything is unsaved: stays in sight below the form. */
function PayoutSaveBar({
  admin,
  busy,
  dirty,
  notice,
  onSave,
}: {
  admin: boolean;
  busy: boolean;
  dirty: boolean;
  notice: string | null;
  onSave: () => void;
}) {
  return (
    <div className={`${card} sticky bottom-3 z-10 flex flex-wrap items-center gap-3 px-4 py-3 text-sm shadow-md`}>
      {admin ? (
        <>
          <button type="button" className={button} disabled={busy || !dirty} onClick={onSave}>
            {t("marketplace.payouts.save")}
          </button>
          <span className={dirty ? "text-amber-800" : "text-slate-500"}>
            {t(dirty ? "marketplace.payouts.unsaved" : "marketplace.payouts.allSaved")}
          </span>
        </>
      ) : (
        <span className="text-xs text-slate-500">{t("marketplace.adminsOnly")}</span>
      )}
      {notice && !dirty && (
        <span role="status" className="text-emerald-800">
          {notice}
        </span>
      )}
    </div>
  );
}

/** How marketplace money reaches organisations: every choice with its notice, none restricted. */
export function PayoutSettings({
  tab,
  view,
  admin,
  busy,
  save,
}: {
  tab: Tab;
  view: MarketplaceView;
  admin: boolean;
  busy: boolean;
  save: (body: Payouts) => Promise<unknown>;
}) {
  const f = usePayoutForm(view);
  const [notice, setNotice] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  async function submit() {
    setNotice(null);
    const done = await save(f.draft);
    if (done) setNotice(t("marketplace.payouts.saved"));
  }
  if (!PAYOUT_TABS.includes(tab)) return null;

  return (
    <Panel id={tab}>
      <fieldset className="space-y-4" disabled={!admin || busy}>
        <legend className="sr-only">{t(`marketplace.tabs.${tab}` as MessageKey)}</legend>
        {tab === "providers" && <ProvidersTab f={f} admin={admin} picking={picking} setPicking={setPicking} />}
        {tab === "money" && <MoneyTab f={f} />}
        {tab === "refunds" && <RefundsTab f={f} />}
        {tab === "documents" && <DocumentsTab f={f} />}
      </fieldset>
      <PayoutSaveBar admin={admin} busy={busy} dirty={f.dirty} notice={notice} onSave={() => void submit()} />
    </Panel>
  );
}
