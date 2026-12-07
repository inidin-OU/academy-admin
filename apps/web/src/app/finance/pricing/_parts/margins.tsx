"use client";

/** The costs and margins of a price. */
import { euro, type PlanCalculation, type PricingCosts } from "@/lib/finance";
import { t } from "@/lib/i18n";

/** A calculation's costs and margins, with and without the buffer, and the lowest price for the target margin. */
export function Margins({ r, free, c }: { r: PlanCalculation; free?: boolean; c: PricingCosts }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-lg bg-slate-50 p-3 text-xs sm:grid-cols-4">
      <dt className="text-slate-500">{t("pricing.calc.ai")}</dt>
      <dd>{euro(r.ai)}</dd>
      <dt className="text-slate-500">{t("pricing.calc.infra")}</dt>
      <dd>{euro(r.infra)}</dd>
      <dt className="text-slate-500">{t("pricing.calc.support")}</dt>
      <dd>{euro(r.support)}</dd>
      <dt className="text-slate-500">{t("pricing.calc.payment")}</dt>
      <dd>{euro(r.payment)}</dd>
      <dt className="font-medium">{t("pricing.calc.direct")}</dt>
      <dd className="font-medium">{euro(r.direct)}</dd>
      <dt className="font-medium">{t("pricing.calc.buffered", { buffer: c.buffer })}</dt>
      <dd className="font-medium">{euro(r.directBuffered)}</dd>
      {!free && (
        <>
          <dt className="text-slate-500">{t("pricing.calc.margin")}</dt>
          <dd>{r.margin === null ? "–" : `${r.margin} %`}</dd>
          <dt className="text-slate-500">{t("pricing.calc.marginBuffered", { buffer: c.buffer })}</dt>
          <dd>
            {r.marginBuffered === null ? (
              "–"
            ) : (
              <span className={r.marginBuffered < c.targetMargin ? "font-semibold text-red-700" : "text-emerald-800"}>
                {r.marginBuffered} %
              </span>
            )}
          </dd>
          <dt className="text-slate-500">{t("pricing.calc.minPrice", { target: c.targetMargin })}</dt>
          <dd>{Number.isFinite(r.minPrice) ? euro(r.minPrice) : "–"}</dd>
        </>
      )}
    </dl>
  );
}
