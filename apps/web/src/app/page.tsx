"use client";

import { useEffect, useState } from "react";
import { Alert, card, heading, Shell, Title } from "@/components/shell";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";

interface Overview {
  totals: Record<string, number>;
  weeks: { week: string; newPeople: number; activeLearners: number; lessonsCompleted: number }[];
}

const TILES = [
  "organisations",
  "people",
  "active30d",
  "learners",
  "staff",
  "coursesPublished",
  "enrollments",
  "lessonsCompleted",
  "liveSessions",
  "ordersPending",
] as const;

/** The platform at a glance: totals across organisations and the last twelve weeks. */
export default function OverviewPage() {
  return (
    <Shell>
      <OverviewBody />
    </Shell>
  );
}

function OverviewBody() {
  const [data, setData] = useState<Overview | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    api<Overview>("/overview").then(setData, () => setFailed(true));
  }, []);
  const number = new Intl.NumberFormat("en-GB");

  return (
    <>
      <Title title={t("overview.title")} intro={t("overview.intro")} />
      <Alert text={failed ? t("errors.error") : null} />
      {data && (
        <>
          <ul className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {TILES.map((k) => (
              <li
                key={k}
                className={`${card} relative overflow-hidden bg-linear-to-br from-white to-sky-50/60 px-4 py-3`}
              >
                <span
                  className="absolute inset-x-0 top-0 h-0.5 bg-linear-to-r from-teal-500 via-sky-400 to-amber-400 opacity-70"
                  aria-hidden
                />
                <p className="text-xs text-slate-500">{t(`overview.totals.${k}` as MessageKey)}</p>
                <p className="text-2xl font-semibold tabular-nums">{number.format(data.totals[k] ?? 0)}</p>
              </li>
            ))}
          </ul>
          <section>
            <h2 className={heading}>{t("overview.weeks")}</h2>
            <table className={`${card} w-full overflow-hidden text-sm`}>
              <thead className="bg-slate-50 text-left text-slate-500">
                <tr>
                  <th className="px-3 py-2">{t("overview.week")}</th>
                  <th className="px-3 py-2 text-right">{t("overview.newPeople")}</th>
                  <th className="px-3 py-2 text-right">{t("overview.activeLearners")}</th>
                  <th className="px-3 py-2 text-right">{t("overview.lessonsCompleted")}</th>
                </tr>
              </thead>
              <tbody>
                {data.weeks.map((w) => (
                  <tr key={w.week} className="border-t border-slate-100">
                    <td className="px-3 py-1.5">{w.week}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{number.format(w.newPeople)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{number.format(w.activeLearners)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{number.format(w.lessonsCompleted)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}
    </>
  );
}
