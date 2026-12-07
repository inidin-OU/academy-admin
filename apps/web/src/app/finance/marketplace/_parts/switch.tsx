"use client";

/** The overview tab: the switch with its notice, who sells, and what organisations may use. */
import Link from "next/link";
import { useEffect, useState } from "react";
import { button, card, quiet, when } from "@/components/shell";
import { useConfirm } from "@/components/dialog";
import { t } from "@/lib/i18n";
import { SALE_MODELS, type MarketplaceView, type SaleModel } from "@/lib/marketplace";
import { presetOf, PRESETS, Radios, Section, type Preset } from "./common";

export function Switch({
  view,
  admin,
  busy,
  save,
}: {
  view: MarketplaceView;
  admin: boolean;
  busy: boolean;
  save: (body: object) => Promise<unknown>;
}) {
  const [preset, setPreset] = useState<Preset>(presetOf(view));
  const [saleModel, setSaleModel] = useState<SaleModel | null>(view.saleModel);
  const [acknowledged, setAcknowledged] = useState(false);
  const [noticeText, setNotice] = useState<string | null>(null);
  const ask = useConfirm();
  useEffect(() => {
    setPreset(presetOf(view));
    setSaleModel(view.saleModel);
  }, [view]);

  async function send(enabled: boolean) {
    if (
      !enabled &&
      !(await ask.confirm({ title: t("marketplace.off"), body: t("marketplace.offConfirm"), danger: true }))
    )
      return;
    setNotice(null);
    const done = await save({
      enabled,
      ...PRESETS[preset],
      ...(saleModel ? { saleModel } : {}),
      ...(enabled && !view.enabled ? { acknowledged } : {}),
    });
    if (done) {
      setAcknowledged(false);
      setNotice(t(enabled ? "marketplace.saved" : "marketplace.switchedOff"));
    }
  }

  const notice = (
    <ul className="list-disc space-y-1 pl-5">
      <li>{t("marketplace.noticeSeller")}</li>
      <li>{t("marketplace.noticeTax")}</li>
      <li>{t("marketplace.noticePayouts")}</li>
      <li>{t("marketplace.noticeFree")}</li>
    </ul>
  );
  return (
    <>
      {ask.element}
      <Section title={t("marketplace.statusTitle")}>
        {view.enabled && view.enabledAt && (
          <p className="text-slate-600">
            {view.enabledBy
              ? t("marketplace.enabledByName", { name: view.enabledBy, date: when(view.enabledAt) })
              : t("marketplace.enabledBy", { date: when(view.enabledAt) })}
          </p>
        )}
        {!view.enabled && <p className="text-slate-600">{t("marketplace.offNow")}</p>}
        {!view.stripeReady && (
          <p className="text-amber-800">
            {t("marketplace.noStripe")}{" "}
            <Link className="underline" href="/finance/providers">
              {t("marketplace.toStripe")}
            </Link>
          </p>
        )}
        {view.enabled ? (
          <details className="rounded-lg border border-amber-200 bg-amber-50/60 p-3 text-amber-900">
            <summary className="cursor-pointer font-medium">{t("marketplace.noticeTitle")}</summary>
            <div className="mt-2">{notice}</div>
          </details>
        ) : (
          <div role="note" className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900">
            <p className="font-medium">{t("marketplace.noticeTitle")}</p>
            {notice}
          </div>
        )}
      </Section>
      <div className="grid gap-4 lg:grid-cols-2">
        <Section title={t("marketplace.saleModel")} about={t("marketplace.saleModelHint")}>
          <fieldset className="space-y-2" disabled={!admin || busy}>
            <legend className="sr-only">{t("marketplace.saleModel")}</legend>
            {view.enabled && !view.saleModel && (
              <p role="note" className="text-amber-800">
                {t("marketplace.saleModelMissing")}
              </p>
            )}
            <Radios
              name="sale-model"
              value={saleModel}
              options={SALE_MODELS}
              label={(s) => t(`marketplace.models.${s}`)}
              hint={(s) => t(`marketplace.modelHints.${s}`)}
              onPick={setSaleModel}
            />
          </fieldset>
        </Section>
        <Section title={t("marketplace.defaults")}>
          <fieldset className="space-y-2" disabled={!admin || busy}>
            <legend className="sr-only">{t("marketplace.defaults")}</legend>
            <Radios
              name="preset"
              value={preset}
              options={Object.keys(PRESETS) as Preset[]}
              label={(p) => t(`marketplace.presets.${p}`)}
              hint={(p) => t(`marketplace.presetHints.${p}`)}
              onPick={setPreset}
            />
          </fieldset>
        </Section>
      </div>
      <div className={`${card} space-y-3 px-4 py-3 text-sm`}>
        {admin ? (
          <>
            {!view.enabled && (
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={acknowledged}
                  onChange={(e) => setAcknowledged(e.target.checked)}
                />
                <span>{t("marketplace.acknowledge")}</span>
              </label>
            )}
            <div className="flex flex-wrap gap-2">
              {view.enabled ? (
                <>
                  <button type="button" className={button} disabled={busy} onClick={() => void send(true)}>
                    {t("marketplace.save")}
                  </button>
                  <button type="button" className={quiet} disabled={busy} onClick={() => void send(false)}>
                    {t("marketplace.switchOff")}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className={button}
                  disabled={busy || !acknowledged || !saleModel}
                  onClick={() => void send(true)}
                >
                  {t("marketplace.switchOn")}
                </button>
              )}
            </div>
          </>
        ) : (
          <p className="text-xs text-slate-500">{t("marketplace.adminsOnly")}</p>
        )}
        {noticeText && (
          <p role="status" className="text-emerald-800">
            {noticeText}
          </p>
        )}
      </div>
    </>
  );
}
