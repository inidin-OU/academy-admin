"use client";

/** The documents tab: what sellers must give, statements, invoicing and its issuer. */
import { field } from "@/components/shell";
import { t } from "@/lib/i18n";
import { SELLER_FIELDS } from "@/lib/marketplace";
import { choice, Section } from "./common";
import type { PayoutForm } from "./payout-form";

/** What sellers must give, the statements, and who invoices in whose name. */
export function DocumentsTab({ f }: { f: PayoutForm }) {
  const { p, set, issuer, setIssuer } = f;
  return (
    <>
      <Section title={t("marketplace.payouts.sellerTitle")} about={t("marketplace.payouts.sellerAbout")}>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {SELLER_FIELDS.map((f) => (
            <label key={f} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={p.sellerRequired.includes(f)}
                onChange={(e) =>
                  set(
                    "sellerRequired",
                    e.target.checked ? [...p.sellerRequired, f] : p.sellerRequired.filter((x) => x !== f),
                  )
                }
              />
              <span>{t(`marketplace.fields.${f}`)}</span>
            </label>
          ))}
        </div>
      </Section>
      <Section title={t("marketplace.payouts.statementsTitle")}>
        {choice("statements", p.statements, ["self_billing", "organisation_invoices"] as const, (v) =>
          set("statements", v),
        )}
      </Section>
      <Section title={t("marketplace.payouts.invoicingTitle")}>
        {choice("invoicing", p.invoicing, ["stripe", "academy"] as const, (v) => set("invoicing", v))}
        <div className="grid gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2">
          <label className="grid gap-1">
            {t("marketplace.payouts.issuerName")}
            <input
              className={field}
              maxLength={200}
              value={issuer.name}
              onChange={(e) => setIssuer((x) => ({ ...x, name: e.target.value }))}
            />
            <span className="text-xs text-slate-500">{t("marketplace.payouts.issuerHint")}</span>
          </label>
          <label className="grid gap-1">
            {t("marketplace.payouts.issuerAddress")}
            <textarea
              className={field}
              rows={3}
              maxLength={500}
              value={issuer.address}
              onChange={(e) => setIssuer((x) => ({ ...x, address: e.target.value }))}
            />
          </label>
          <label className="grid gap-1">
            {t("marketplace.payouts.issuerVat")}
            <input
              className={field}
              maxLength={30}
              value={issuer.vatNumber}
              onChange={(e) => setIssuer((x) => ({ ...x, vatNumber: e.target.value }))}
            />
          </label>
          <label className="grid gap-1">
            {t("marketplace.payouts.issuerRegistration")}
            <input
              className={field}
              maxLength={50}
              value={issuer.registrationNumber}
              onChange={(e) => setIssuer((x) => ({ ...x, registrationNumber: e.target.value }))}
            />
          </label>
        </div>
      </Section>
    </>
  );
}
