"use client";

/** The dialog for an exception per organisation. */
import { FormDialog } from "@/components/dialog";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import {
  bps,
  cents,
  euros,
  percent,
  PROVIDERS,
  SALE_MODELS,
  type MarketplaceView,
  type SaleModel,
} from "@/lib/marketplace";
import { valueOf, wide, type Override } from "./common";
import { providerName, type ExceptionForm } from "./exception-form";

/** The dialog for an exception: the organisation, a note, the overrides, the commission and the providers. */
export function ExceptionDialog({
  f,
  view,
  act,
}: {
  f: ExceptionForm;
  view: MarketplaceView;
  act: <R>(fn: () => Promise<R>) => Promise<R | undefined>;
}) {
  const {
    orgs,
    tenantId,
    setTenantId,
    own,
    setOwn,
    marketplace,
    setMarketplace,
    model,
    setModel,
    commission,
    setCommission,
    fixed,
    setFixed,
    providers,
    setProviders,
    note,
    setNote,
    formOpen,
    reset,
  } = f;
  const options = (["default", "yes", "no"] as const).map((o) => (
    <option key={o} value={o}>
      {t(`marketplace.exceptions.override.${o}`)}
    </option>
  ));
  return (
    <FormDialog
      open={formOpen}
      onClose={reset}
      size="lg"
      title={t("marketplace.exceptions.add")}
      submitLabel={t("marketplace.exceptions.save")}
      disabled={!tenantId}
      onSubmit={async () => {
        if (!tenantId) return false;
        await api(`/marketplace/exceptions/${tenantId}`, undefined, "PUT", {
          allowOwn: valueOf(own),
          allowMarketplace: valueOf(marketplace),
          saleModel: model === "default" ? null : model,
          commissionBps: commission.trim() ? bps(commission) : null,
          commissionFixedCents: fixed.trim() ? cents(fixed) : null,
          providers,
          note: note.trim() || null,
        });
        reset();
        await act(async () => undefined);
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid min-w-0 gap-1">
          {t("marketplace.exceptions.organisation")}
          <select className={wide} value={tenantId} onChange={(e) => setTenantId(e.target.value)} required>
            <option value="">{t("marketplace.exceptions.pick")}</option>
            {orgs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name} ({o.slug})
              </option>
            ))}
          </select>
        </label>
        <label className="grid min-w-0 gap-1">
          {t("marketplace.exceptions.note")}
          <input
            className={wide}
            value={note}
            maxLength={500}
            placeholder={t("marketplace.exceptions.notePlaceholder")}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <label className="grid min-w-0 gap-1">
          {t("marketplace.exceptions.ownAccount")}
          <select className={wide} value={own} onChange={(e) => setOwn(e.target.value as Override)}>
            {options}
          </select>
        </label>
        <label className="grid min-w-0 gap-1">
          {t("marketplace.exceptions.viaMarketplace")}
          <select className={wide} value={marketplace} onChange={(e) => setMarketplace(e.target.value as Override)}>
            {options}
          </select>
        </label>
        <label className="grid min-w-0 gap-1">
          {t("marketplace.saleModel")}
          <select className={wide} value={model} onChange={(e) => setModel(e.target.value as SaleModel | "default")}>
            <option value="default">{t("marketplace.exceptions.override.default")}</option>
            {SALE_MODELS.map((s) => (
              <option key={s} value={s}>
                {t(`marketplace.models.${s}`)}
              </option>
            ))}
          </select>
        </label>
        <div className="grid min-w-0 grid-cols-2 gap-3">
          <label className="grid min-w-0 gap-1">
            {t("marketplace.payouts.commissionPercent")}
            <input
              className={wide}
              inputMode="decimal"
              value={commission}
              placeholder={percent(view.payouts.commission.bps)}
              onChange={(e) => setCommission(e.target.value)}
            />
          </label>
          <label className="grid min-w-0 gap-1">
            {t("marketplace.payouts.commissionFixed")}
            <input
              className={wide}
              inputMode="decimal"
              value={fixed}
              placeholder={euros(view.payouts.commission.fixedCents)}
              onChange={(e) => setFixed(e.target.value)}
            />
          </label>
        </div>
        <fieldset className="space-y-1.5 sm:col-span-2">
          <legend className="mb-1 font-medium">{t("marketplace.payouts.providersTitle")}</legend>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={providers === null}
              onChange={(e) => setProviders(e.target.checked ? null : [...view.payouts.providers])}
            />
            <span>{t("marketplace.exceptions.override.default")}</span>
          </label>
          {providers !== null && (
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {PROVIDERS.map((x) => (
                <label key={x} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={providers.includes(x)}
                    onChange={(e) =>
                      setProviders(e.target.checked ? [...providers, x] : providers.filter((v) => v !== x))
                    }
                  />
                  <span>{providerName(x)}</span>
                </label>
              ))}
            </div>
          )}
        </fieldset>
      </div>
    </FormDialog>
  );
}
