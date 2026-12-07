"use client";

import { t, type MessageKey } from "@/lib/i18n";

/** A unit of a version's check list with its latest result (portal ADR 0505 part 3). */
export interface UnitRow {
  key: string;
  kind: string;
  title: string;
  state: "passed" | "failed" | "cannot_check" | "unchecked" | "missing" | "for_person" | "not_reviewed";
  next: "keep" | "repair" | "person" | "review" | "write";
  problem: string;
  fix: string;
  criterion: string;
  rounds: number;
  /** The second opinion after three rounds (portal ADR 0505 part 4). */
  opinion: { holds: boolean; reason: string } | null;
}

const TONE: Record<UnitRow["state"], string> = {
  passed: "text-emerald-800",
  failed: "text-red-800",
  cannot_check: "text-amber-800",
  for_person: "text-amber-800",
  missing: "text-red-800",
  unchecked: "text-slate-600",
  not_reviewed: "text-slate-600",
};

/**
 * Every unit of the check list the version was written to: its result, the next step and, for one
 * that didn't pass, what is wrong, the fix asked and the criterion that shows it is done; after three
 * rounds, what the second opinion said. The whole block is the last row.
 */
export function UnitTable({ units }: { units: UnitRow[] }) {
  return (
    <details className="text-xs">
      <summary className="cursor-pointer font-medium">
        {t("kits.units.title", {
          passed: units.filter((u) => u.state === "passed").length,
          all: units.length,
        })}
      </summary>
      <table className="mt-1 w-full text-left">
        <thead className="text-slate-500">
          <tr>
            <th className="pr-2 font-normal">{t("kits.units.unit")}</th>
            <th className="pr-2 font-normal">{t("kits.units.result")}</th>
            <th className="font-normal">{t("kits.units.next")}</th>
          </tr>
        </thead>
        <tbody>
          {units.map((u) => (
            <tr key={u.key} className="align-top">
              <td className="py-0.5 pr-2">
                {u.key === "_whole"
                  ? t("kits.units.whole")
                  : `${t(`kits.units.kinds.${u.kind}` as MessageKey)} · ${u.title || u.key}`}
              </td>
              <td className={`py-0.5 pr-2 ${TONE[u.state]}`}>
                {t(`kits.units.states.${u.state}` as MessageKey)}
                {u.rounds > 1 && ` (${t("kits.units.rounds", { n: u.rounds })})`}
                {u.problem && <span className="block text-slate-600">{u.problem}</span>}
                {u.fix && <span className="block text-slate-500">→ {u.fix}</span>}
                {u.criterion && (
                  <span className="block text-slate-500">{t("kits.units.doneWhen", { criterion: u.criterion })}</span>
                )}
                {u.opinion && (
                  <span className="block text-slate-600">
                    {t(u.opinion.holds ? "kits.units.opinion.holds" : "kits.units.opinion.doesNotHold", {
                      reason: u.opinion.reason,
                    })}
                  </span>
                )}
              </td>
              <td className="py-0.5">{t(`kits.units.steps.${u.next}` as MessageKey)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
