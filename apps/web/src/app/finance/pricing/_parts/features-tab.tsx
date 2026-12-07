"use client";

/** The course features tab. */
import { Fold } from "@/components/fold";
import { More } from "@/components/parts";
import { Panel } from "@/components/tabs";
import { euro } from "@/lib/finance";
import { t, type MessageKey } from "@/lib/i18n";
import { AUDIENCES, int, SIZES, type CourseFeature, type View } from "./model";
import { NumberInput } from "./number-input";

/** One course feature: points and price per size, the price in Pro, who may buy it. */
function FeatureFold({
  f,
  write,
  perPoint,
  setFeature,
}: {
  f: CourseFeature;
  write: boolean;
  perPoint: number | null;
  setFeature: (key: string, patch: Partial<CourseFeature>) => void;
}) {
  return (
    <Fold
      key={f.key}
      title={t(`pricing.courseFeatures.names.${f.key}` as MessageKey)}
      meta={[
        t("pricing.courseFeatures.metaPoints", { points: SIZES.map((s) => f.prices[s].points).join(" / ") }),
        SIZES.map((s) => euro(f.prices[s].cents / 100)).join(" / "),
        f.audience.length
          ? f.audience.map((a) => t(`pricing.courseFeatures.audiences.${a}` as MessageKey)).join(", ")
          : t("pricing.courseFeatures.nobody"),
      ].join(" · ")}
      aside={
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            disabled={!write}
            checked={f.published}
            onChange={(e) => setFeature(f.key, { published: e.target.checked })}
          />
          {t("pricing.courseFeatures.published")}
        </label>
      }
    >
      <p className="text-xs text-slate-500">{t(`pricing.courseFeatures.hints.${f.key}` as MessageKey)}</p>
      <div className="grid gap-3 sm:grid-cols-3">
        {SIZES.map((s) => (
          <div key={s} className="space-y-2">
            <h3 className="text-sm font-semibold">{t(`pricing.courses.sizes.${s}` as MessageKey)}</h3>
            <NumberInput
              label={t("pricing.courseFeatures.points")}
              disabled={!write}
              value={f.prices[s].points}
              onChange={(v) =>
                setFeature(f.key, {
                  prices: { ...f.prices, [s]: { ...f.prices[s], points: Math.min(1000, int(v)) } },
                })
              }
            />
            <NumberInput
              label={t("pricing.courseFeatures.price")}
              scale={100}
              disabled={!write}
              value={f.prices[s].cents}
              onChange={(v) =>
                setFeature(f.key, {
                  prices: { ...f.prices, [s]: { ...f.prices[s], cents: Math.min(100_000, int(v)) } },
                })
              }
            />
            {perPoint !== null && f.prices[s].points > 0 && (
              <p className="text-xs text-slate-500">
                {t("pricing.courseFeatures.inPro", { price: euro(perPoint * f.prices[s].points) })}
              </p>
            )}
          </div>
        ))}
      </div>
      <fieldset className="flex flex-wrap gap-x-4 gap-y-1">
        <legend className="mb-1 text-sm font-medium">{t("pricing.courseFeatures.audience")}</legend>
        {AUDIENCES.map((a) => (
          <label key={a} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              disabled={!write}
              checked={f.audience.includes(a)}
              onChange={(e) =>
                setFeature(f.key, {
                  audience: e.target.checked
                    ? AUDIENCES.filter((x) => x === a || f.audience.includes(x))
                    : f.audience.filter((x) => x !== a),
                })
              }
            />
            {t(`pricing.courseFeatures.audiences.${a}` as MessageKey)}
          </label>
        ))}
      </fieldset>
    </Fold>
  );
}

/** The course features, one fold each, with what a point is worth in Pro. */
export function FeaturesTab({
  view,
  write,
  perPoint,
  setFeature,
}: {
  view: View;
  write: boolean;
  perPoint: number | null;
  setFeature: (key: string, patch: Partial<CourseFeature>) => void;
}) {
  return (
    <Panel id="features">
      <More text={t("pricing.courseFeatures.hint")} />
      <p className="text-sm text-slate-600">
        {perPoint === null
          ? t("pricing.courseFeatures.noPoints")
          : t("pricing.courseFeatures.perPoint", {
              price: euro(perPoint),
              month: euro(view.learner.monthCents / 100),
              points: view.courses.pointsMonth,
            })}
      </p>
      {!view.courseFeatures && <p className="text-sm text-slate-500">{t("pricing.courseFeatures.outdated")}</p>}
      {view.courseFeatures?.map((f) => (
        <FeatureFold key={f.key} f={f} write={write} perPoint={perPoint} setFeature={setFeature} />
      ))}
    </Panel>
  );
}
