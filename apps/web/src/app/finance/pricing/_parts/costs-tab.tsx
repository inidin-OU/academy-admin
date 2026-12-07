"use client";

/** The costs tab: the cost assumptions. */
import { card } from "@/components/shell";
import { More } from "@/components/parts";
import { Panel } from "@/components/tabs";
import { PRICING_COSTS, type PricingCosts } from "@/lib/finance";
import { t, type MessageKey } from "@/lib/i18n";
import { PERCENT, UNITLESS } from "./model";
import { NumberInput } from "./number-input";

/** The cost assumptions behind every margin. */
export function CostsTab({
  c,
  write,
  setCost,
}: {
  c: PricingCosts;
  write: boolean;
  setCost: (k: keyof PricingCosts, v: number | null) => void;
}) {
  return (
    <Panel id="costs">
      <section className={`${card} space-y-3 px-4 py-4`}>
        <More text={t("pricing.costsHint")} />
        <div className="grid gap-3 sm:grid-cols-3">
          {PRICING_COSTS.map((k) => (
            <NumberInput
              key={k}
              label={`${t(`pricing.costs.${k}` as MessageKey)}${PERCENT.includes(k) ? " (%)" : UNITLESS.includes(k) ? "" : " (€)"}`}
              disabled={!write}
              value={c[k]}
              onChange={(v) => setCost(k, v)}
            />
          ))}
        </div>
      </section>
    </Panel>
  );
}
