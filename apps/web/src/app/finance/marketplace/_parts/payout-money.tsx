"use client";

/** The money and refunds tabs: commission, schedule, the payout account; refunds and disputes. */
import { field } from "@/components/shell";
import { t } from "@/lib/i18n";
import { choice, Section } from "./common";
import type { PayoutForm } from "./payout-form";

/** Commission, the payout schedule and, for manual payouts, the account. */
export function MoneyTab({ f }: { f: PayoutForm }) {
  const { p, set, commission, setCommission, fixed, setFixed, minimum, setMinimum, account, setAccount } = f;
  return (
    <>
      <Section title={t("marketplace.payouts.commissionTitle")}>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1">
            {t("marketplace.payouts.commissionPercent")}
            <input
              className={field}
              inputMode="decimal"
              value={commission}
              onChange={(e) => setCommission(e.target.value)}
            />
            <span className="text-xs text-slate-500">{t("marketplace.payouts.commissionPercentHint")}</span>
          </label>
          <label className="grid gap-1">
            {t("marketplace.payouts.commissionFixed")}
            <input className={field} inputMode="decimal" value={fixed} onChange={(e) => setFixed(e.target.value)} />
          </label>
        </div>
        {choice("feesBy", p.commission.providerFeesBy, ["platform", "organisation"] as const, (v) =>
          set("commission", { ...p.commission, providerFeesBy: v }),
        )}
      </Section>
      <Section title={t("marketplace.payouts.scheduleTitle")}>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1">
            {t("marketplace.payouts.holdDays")}
            <input
              className={field}
              type="number"
              min={0}
              max={365}
              value={p.holdDays}
              onChange={(e) => set("holdDays", Math.max(0, Number(e.target.value) || 0))}
            />
            <span className="text-xs text-slate-500">{t("marketplace.payouts.holdDaysHint")}</span>
          </label>
          <label className="grid gap-1">
            {t("marketplace.payouts.minimum")}
            <input className={field} inputMode="decimal" value={minimum} onChange={(e) => setMinimum(e.target.value)} />
          </label>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          {choice("interval", p.interval, ["weekly", "monthly"] as const, (v) => set("interval", v))}
          {choice("release", p.release, ["approval", "automatic"] as const, (v) => set("release", v))}
        </div>
      </Section>
      {p.providers.includes("manual") && (
        <Section title={t("marketplace.payouts.accountTitle")} about={t("marketplace.payouts.accountHint")}>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="grid gap-1">
              {t("marketplace.payouts.accountName")}
              <input
                className={field}
                maxLength={70}
                value={account.name}
                onChange={(e) => setAccount((a) => ({ ...a, name: e.target.value }))}
              />
            </label>
            <label className="grid gap-1">
              {t("marketplace.payouts.accountIban")}
              <input
                className={field}
                spellCheck={false}
                value={account.iban}
                onChange={(e) => setAccount((a) => ({ ...a, iban: e.target.value }))}
              />
            </label>
            <label className="grid gap-1">
              {t("marketplace.payouts.accountBic")}
              <input
                className={field}
                spellCheck={false}
                maxLength={11}
                value={account.bic}
                onChange={(e) => setAccount((a) => ({ ...a, bic: e.target.value }))}
              />
            </label>
          </div>
        </Section>
      )}
    </>
  );
}

/** Who keeps the commission of a refund, its limits, and who pays disputes. */
export function RefundsTab({ f }: { f: PayoutForm }) {
  const { p, set } = f;
  return (
    <>
      <Section title={t("marketplace.payouts.refundsTitle")}>
        {choice("refundCommission", p.refundCommission, ["proportional", "keep"] as const, (v) =>
          set("refundCommission", v),
        )}
        {p.refundCommission === "proportional" && (
          <div className="space-y-2 border-t border-slate-100 pt-3">
            <p className="font-medium">{t("marketplace.payouts.refundLimit")}</p>
            <p className="text-xs text-slate-500">{t("marketplace.payouts.refundLimitAbout")}</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="grid gap-1">
                {t("marketplace.payouts.refundLimitBuyer")}
                <input
                  className={field}
                  type="number"
                  min={0}
                  max={1000}
                  value={p.refundLimit.buyer}
                  onChange={(e) =>
                    set("refundLimit", { ...p.refundLimit, buyer: Math.max(0, Number(e.target.value) || 0) })
                  }
                />
              </label>
              <label className="grid gap-1">
                {t("marketplace.payouts.refundLimitOrganisation")}
                <input
                  className={field}
                  type="number"
                  min={0}
                  max={100000}
                  value={p.refundLimit.organisation}
                  onChange={(e) =>
                    set("refundLimit", {
                      ...p.refundLimit,
                      organisation: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                />
              </label>
              <label className="grid gap-1">
                {t("marketplace.payouts.refundLimitDays")}
                <input
                  className={field}
                  type="number"
                  min={1}
                  max={3650}
                  value={p.refundLimit.days}
                  onChange={(e) =>
                    set("refundLimit", { ...p.refundLimit, days: Math.max(1, Number(e.target.value) || 1) })
                  }
                />
              </label>
            </div>
          </div>
        )}
      </Section>
      <Section title={t("marketplace.payouts.disputesTitle")}>
        {choice("disputeCosts", p.disputeCostsBy, ["organisation", "platform"] as const, (v) =>
          set("disputeCostsBy", v),
        )}
        <label className="grid gap-1 sm:w-1/2">
          {t("marketplace.payouts.claimDays")}
          <input
            className={field}
            type="number"
            min={1}
            max={3650}
            value={p.claimDays}
            onChange={(e) => set("claimDays", Math.max(1, Number(e.target.value) || 1))}
          />
          <span className="text-xs text-slate-500">{t("marketplace.payouts.claimDaysHint")}</span>
        </label>
      </Section>
    </>
  );
}
