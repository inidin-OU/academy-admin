"use client";

/** The courses tab: courses on request. */
import { card } from "@/components/shell";
import { More } from "@/components/parts";
import { Panel } from "@/components/tabs";
import { t, type MessageKey } from "@/lib/i18n";
import { int, SIZES, type Courses, type View } from "./model";
import { NumberInput } from "./number-input";

/** Courses on request: price and points per size, points per month in Pro, the discount. */
export function CoursesTab({
  view,
  write,
  setCourses,
}: {
  view: View;
  write: boolean;
  setCourses: (patch: Partial<Courses>) => void;
}) {
  return (
    <Panel id="courses">
      <section className={`${card} space-y-3 px-4 py-4`}>
        <More text={t("pricing.courses.hint")} />
        <div className="grid gap-3 sm:grid-cols-3">
          {SIZES.map((s) => (
            <div key={s} className="space-y-2">
              <h3 className="text-sm font-semibold">{t(`pricing.courses.sizes.${s}` as MessageKey)}</h3>
              <NumberInput
                label={t("pricing.courses.price")}
                scale={100}
                disabled={!write}
                value={view.courses.sizes[s].cents}
                onChange={(v) =>
                  setCourses({
                    sizes: {
                      ...view.courses.sizes,
                      [s]: { ...view.courses.sizes[s], cents: Math.max(0, int(v)) },
                    },
                  })
                }
              />
              <NumberInput
                label={t("pricing.courses.points")}
                disabled={!write}
                value={view.courses.sizes[s].points}
                onChange={(v) =>
                  setCourses({
                    sizes: {
                      ...view.courses.sizes,
                      [s]: { ...view.courses.sizes[s], points: Math.max(0, int(v)) },
                    },
                  })
                }
              />
            </div>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <NumberInput
            label={t("pricing.courses.pointsMonth")}
            disabled={!write}
            value={view.courses.pointsMonth}
            onChange={(v) => setCourses({ pointsMonth: Math.min(1000, int(v)) })}
          />
          <NumberInput
            label={t("pricing.courses.discount")}
            disabled={!write}
            value={view.courses.discountPercent}
            onChange={(v) => setCourses({ discountPercent: Math.min(90, int(v)) })}
          />
        </div>
      </section>
    </Panel>
  );
}
