"use client";

/** The plans tab: the organisation plans. */
import { Fold } from "@/components/fold";
import { Panel } from "@/components/tabs";
import { calculateExtraLearners, calculatePlan, euro, PLAN_QUOTAS, type PricingCosts } from "@/lib/finance";
import { t, type MessageKey } from "@/lib/i18n";
import { int, PLAN_FEATURES, without, type Plan, type View } from "./model";
import { NumberInput } from "./number-input";
import { Margins } from "./margins";

/** One plan: prices, learners, support, quotas, features, and its margins while typing. */
function PlanFold({
  p,
  c,
  write,
  setPlan,
}: {
  p: Plan;
  c: PricingCosts;
  write: boolean;
  setPlan: (key: string, patch: Partial<Plan>) => void;
}) {
  const r = calculatePlan(p, c),
    extra = p.extraLearnersCents ? calculateExtraLearners(p.extraLearnersCents, c) : null;
  return (
    <Fold
      key={p.key}
      title={t(`organisations.plans.${p.key}` as MessageKey)}
      tone={p.monthlyCents > 0 && r.marginBuffered !== null && r.marginBuffered < c.targetMargin ? "warn" : "default"}
      meta={[
        t("pricing.meta.month", { price: euro(p.monthlyCents / 100) }),
        p.yearlyCents !== null && t("pricing.meta.year", { price: euro(p.yearlyCents / 100) }),
        t("pricing.meta.learners", { count: p.learners }),
        p.monthlyCents > 0 &&
          r.marginBuffered !== null &&
          Number.isFinite(r.marginBuffered) &&
          t("pricing.meta.margin", { buffer: c.buffer, margin: r.marginBuffered }),
      ]
        .filter(Boolean)
        .join(" · ")}
      aside={
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            disabled={!write}
            checked={p.published}
            onChange={(e) => setPlan(p.key, { published: e.target.checked })}
          />
          {t("pricing.fields.published")}
        </label>
      }
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <NumberInput
          label={t("pricing.fields.monthly")}
          scale={100}
          disabled={!write}
          value={p.monthlyCents}
          onChange={(v) => setPlan(p.key, { monthlyCents: int(v) })}
        />
        <NumberInput
          label={t("pricing.fields.yearly")}
          scale={100}
          optional
          disabled={!write}
          value={p.yearlyCents}
          onChange={(v) => setPlan(p.key, { yearlyCents: v === null ? null : Math.round(v) })}
        />
        <NumberInput
          label={t("pricing.fields.learners")}
          disabled={!write}
          value={p.learners}
          onChange={(v) => setPlan(p.key, { learners: int(v) })}
        />
        <NumberInput
          label={t("pricing.fields.extraLearners")}
          scale={100}
          optional
          disabled={!write}
          value={p.extraLearnersCents}
          onChange={(v) => setPlan(p.key, { extraLearnersCents: v === null ? null : Math.round(v) })}
        />
        <NumberInput
          label={t("pricing.fields.supportMinutes")}
          disabled={!write}
          value={p.supportMinutes}
          onChange={(v) => setPlan(p.key, { supportMinutes: int(v) })}
        />
        <NumberInput
          label={t("pricing.fields.baseShare")}
          scale={100}
          disabled={!write}
          value={p.baseShareCents}
          onChange={(v) => setPlan(p.key, { baseShareCents: int(v) })}
        />
      </div>
      <Fold title={t("pricing.quotas")}>
        <div className="grid gap-3 sm:grid-cols-3">
          {PLAN_QUOTAS.map((q) => (
            <NumberInput
              key={q}
              label={t(`pricing.quota.${q}` as MessageKey)}
              disabled={!write}
              value={p.quotas[q] ?? 0}
              onChange={(v) => setPlan(p.key, { quotas: { ...p.quotas, [q]: int(v) } })}
            />
          ))}
          <NumberInput
            label={t("pricing.quota.factoryRunsPlan")}
            optional
            disabled={!write}
            value={p.quotas.factoryRuns ?? null}
            onChange={(v) =>
              setPlan(p.key, {
                quotas: v === null ? without(p.quotas, "factoryRuns") : { ...p.quotas, factoryRuns: int(v) },
              })
            }
          />
        </div>
      </Fold>
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">{t("pricing.features")}</legend>
        {p.features ? (
          PLAN_FEATURES.map((f) => (
            <label key={f} className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5"
                disabled={!write}
                checked={p.features!.includes(f)}
                onChange={(e) =>
                  setPlan(p.key, {
                    features: e.target.checked ? [...p.features!, f] : p.features!.filter((x) => x !== f),
                  })
                }
              />
              <span>
                {t(`pricing.feature.${f}` as MessageKey)}
                <span className="block text-xs text-slate-500">{t(`pricing.feature.${f}Hint` as MessageKey)}</span>
              </span>
            </label>
          ))
        ) : (
          <p className="text-xs text-slate-500">{t("pricing.featuresOutdated")}</p>
        )}
      </fieldset>
      <Margins r={r} free={p.monthlyCents === 0} c={c} />
      {extra && (
        <p className="text-xs text-slate-500">
          {t("pricing.calc.extra", {
            price: euro((p.extraLearnersCents ?? 0) / 100),
            margin: extra.marginBuffered === null ? "–" : extra.marginBuffered,
            buffer: c.buffer,
            min: Number.isFinite(extra.minPrice) ? euro(extra.minPrice) : "–",
          })}
        </p>
      )}
    </Fold>
  );
}

/** The organisation plans, one fold each. */
export function PlansTab({
  view,
  write,
  setPlan,
}: {
  view: View;
  write: boolean;
  setPlan: (key: string, patch: Partial<Plan>) => void;
}) {
  const c = view.costs;
  return (
    <Panel id="plans">
      {view.plans.map((p) => (
        <PlanFold key={p.key} p={p} c={c} write={write} setPlan={setPlan} />
      ))}
    </Panel>
  );
}
