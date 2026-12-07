"use client";

/** The providers tab: who pays out, Stripe's and Klarna's settings. */
import { quiet } from "@/components/shell";
import { Dialog } from "@/components/dialog";
import { More } from "@/components/parts";
import { t } from "@/lib/i18n";
import { KLARNA_PROVIDERS, PROVIDERS } from "@/lib/marketplace";
import { choice, pk, Section } from "./common";
import type { PayoutForm } from "./payout-form";

/** The payout providers, each with its hint; Stripe's settings and Klarna where it is offered. */
export function ProvidersTab({
  f,
  admin,
  picking,
  setPicking,
}: {
  f: PayoutForm;
  admin: boolean;
  picking: boolean;
  setPicking: (v: boolean) => void;
}) {
  const { p, set } = f;
  const otherProviders = p.providers.some((x) => x !== "stripe" && x !== "manual");
  const unused = PROVIDERS.filter((x) => !p.providers.includes(x));
  return (
    <>
      <div role="note" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
        <More text={t("marketplace.payouts.countryNotice")} className="text-amber-900" />
      </div>
      <Section title={t("marketplace.payouts.providersTitle")} about={t("marketplace.payouts.providersAbout")}>
        {p.providers.length === 0 && <p className="text-slate-500">{t("marketplace.payouts.noProviders")}</p>}
        <ul className="space-y-2">
          {p.providers.map((x) => (
            <li key={x} className="flex items-start gap-3 rounded-xl border border-slate-200 px-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{t(pk(`providers.${x}`))}</span>
                <span className="block text-xs text-slate-500">{t(pk(`providersHints.${x}`))}</span>
              </span>
              {admin && (
                <button
                  type="button"
                  className={quiet}
                  onClick={() =>
                    set(
                      "providers",
                      p.providers.filter((v) => v !== x),
                    )
                  }
                >
                  {t("marketplace.payouts.removeProvider")}
                </button>
              )}
            </li>
          ))}
        </ul>
        {admin && unused.length > 0 && !picking && (
          <div>
            <button type="button" className={quiet} onClick={() => setPicking(true)}>
              + {t("marketplace.payouts.addProvider")}
            </button>
          </div>
        )}
        {admin && (
          <Dialog
            open={picking}
            onClose={() => setPicking(false)}
            title={t("marketplace.payouts.pickProvider")}
            size="lg"
          >
            <ul className="grid gap-2 sm:grid-cols-2">
              {unused.map((x) => (
                <li key={x}>
                  <button
                    type="button"
                    className="h-full w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-left hover:border-brand-500 hover:bg-slate-50"
                    onClick={() => {
                      set("providers", [...p.providers, x]);
                      setPicking(false);
                    }}
                  >
                    <span className="block font-medium">{t(pk(`providers.${x}`))}</span>
                    <span className="block text-xs text-slate-500">{t(pk(`providersHints.${x}`))}</span>
                  </button>
                </li>
              ))}
            </ul>
          </Dialog>
        )}
        {otherProviders && p.invoicing !== "academy" && (
          <p className="text-amber-800">{t("marketplace.payouts.invoicingNeeded")}</p>
        )}
        {p.providers.includes("mollie") && p.holdDays > 89 && (
          <p className="text-amber-800">{t("marketplace.payouts.mollieHold")}</p>
        )}
      </Section>
      {p.providers.includes("stripe") && (
        <Section title={t("marketplace.payouts.stripeTitle")}>
          <div className="grid gap-4 lg:grid-cols-3">
            {choice("dashboard", p.stripe.dashboard, ["express", "full", "none"] as const, (v) =>
              set("stripe", { ...p.stripe, dashboard: v }),
            )}
            {choice("losses", p.stripe.losses, ["stripe", "platform"] as const, (v) =>
              set("stripe", { ...p.stripe, losses: v }),
            )}
            {choice("agencyCharge", p.stripe.agencyCharge, ["direct", "destination"] as const, (v) =>
              set("stripe", { ...p.stripe, agencyCharge: v }),
            )}
          </div>
        </Section>
      )}
      {KLARNA_PROVIDERS.some((x) => p.providers.includes(x)) && (
        <Section title={t("marketplace.payouts.klarnaTitle")} about={t("marketplace.payouts.klarnaAbout")}>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {KLARNA_PROVIDERS.filter((x) => p.providers.includes(x)).map((x) => (
              <label key={x} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={p.klarna.includes(x)}
                  onChange={(e) => set("klarna", e.target.checked ? [...p.klarna, x] : p.klarna.filter((k) => k !== x))}
                />
                <span>{t(pk(`providers.${x}`))}</span>
              </label>
            ))}
          </div>
        </Section>
      )}
    </>
  );
}
