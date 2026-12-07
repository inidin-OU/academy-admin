"use client";

/** The learners tab: the learners' side of the price list. */
import { card } from "@/components/shell";
import { Fold } from "@/components/fold";
import { Panel } from "@/components/tabs";
import { calculateLearner, euro } from "@/lib/finance";
import { t } from "@/lib/i18n";
import { int, type Learner, type View } from "./model";
import { NumberInput } from "./number-input";
import { Margins } from "./margins";

/** The learners' side: AI per day, Pro prices, trial and voice minutes, and the margins of free, Pro monthly and Pro yearly. */
export function LearnersTab({
  view,
  write,
  setLearner,
}: {
  view: View;
  write: boolean;
  setLearner: (patch: Partial<Learner>) => void;
}) {
  const c = view.costs;
  const freeLearner = calculateLearner(null, 1, c),
    proMonth = calculateLearner(view.learner.monthCents, 1, c),
    proYear = view.learner.yearCents ? calculateLearner(view.learner.yearCents, 12, c) : null;
  return (
    <Panel id="learners">
      <section className={`${card} space-y-3 px-4 py-4`}>
        <div className="grid gap-3 sm:grid-cols-4">
          <NumberInput
            label={t("pricing.learner.aiDaily")}
            disabled={!write}
            value={view.learner.aiDailyRequests}
            onChange={(v) => setLearner({ aiDailyRequests: Math.max(0, int(v)) })}
          />
          <NumberInput
            label={t("pricing.learner.aiBudget")}
            disabled={!write}
            value={view.learner.aiDailyBudgetEur}
            onChange={(v) => setLearner({ aiDailyBudgetEur: Math.max(0, v ?? 0) })}
          />
          <NumberInput
            label={t("pricing.learner.month")}
            scale={100}
            disabled={!write}
            value={view.learner.monthCents}
            onChange={(v) => setLearner({ monthCents: int(v) })}
          />
          <NumberInput
            label={t("pricing.learner.year")}
            scale={100}
            optional
            disabled={!write}
            value={view.learner.yearCents}
            onChange={(v) => setLearner({ yearCents: v === null ? null : Math.round(v) })}
          />
          <NumberInput
            label={t("pricing.learner.trial")}
            disabled={!write}
            value={view.learner.trialDays}
            onChange={(v) => setLearner({ trialDays: Math.min(60, int(v)) })}
          />
          <NumberInput
            label={t("pricing.learner.voiceFree")}
            disabled={!write}
            value={view.learner.voiceMinutesFree ?? 10}
            onChange={(v) => setLearner({ voiceMinutesFree: Math.min(600, int(v)) })}
          />
          <NumberInput
            label={t("pricing.learner.voicePro")}
            disabled={!write}
            value={view.learner.voiceMinutesPro ?? 30}
            onChange={(v) => setLearner({ voiceMinutesPro: Math.min(600, int(v)) })}
          />
        </div>
      </section>
      <Fold
        title={t("pricing.learner.free")}
        meta={t("pricing.meta.cost", { cost: euro(freeLearner.directBuffered), buffer: c.buffer })}
      >
        <Margins r={freeLearner} free c={c} />
      </Fold>
      <Fold
        title={t("pricing.learner.proMonth")}
        tone={proMonth.marginBuffered !== null && proMonth.marginBuffered < c.targetMargin ? "warn" : "default"}
        meta={
          proMonth.marginBuffered === null
            ? undefined
            : t("pricing.meta.margin", { buffer: c.buffer, margin: proMonth.marginBuffered })
        }
      >
        <Margins r={proMonth} c={c} />
      </Fold>
      {proYear && (
        <Fold
          title={t("pricing.learner.proYear")}
          tone={proYear.marginBuffered !== null && proYear.marginBuffered < c.targetMargin ? "warn" : "default"}
          meta={
            proYear.marginBuffered === null
              ? undefined
              : t("pricing.meta.margin", { buffer: c.buffer, margin: proYear.marginBuffered })
          }
        >
          <Margins r={proYear} c={c} />
        </Fold>
      )}
    </Panel>
  );
}
