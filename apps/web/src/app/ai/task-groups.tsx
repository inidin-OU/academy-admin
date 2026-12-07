"use client";

import type { ReactNode } from "react";
import { Fold } from "@/components/fold";
import { StreamingCard } from "./streaming-card";
import type { Purpose, Routes } from "@/lib/ai";
import { groupState, TASK_GROUPS } from "@/lib/ai-tasks";
import { t, type MessageKey } from "@/lib/i18n";

/**
 * The tasks in their groups, one Fold each ("Text and embeddings", "Speech", "Course studio") with
 * "n of m set"; amber and open when a required task of the group has no provider. Under them the time
 * limits of streamed answers (portal ADR 0544), which apply to every text task.
 */
export function TaskGroups({ routes, row }: { routes: Routes; row: (p: Purpose) => ReactNode }) {
  return (
    <div className="space-y-2">
      {TASK_GROUPS.map((g) => {
        const s = groupState(routes, g.purposes);
        const warn = s.missing.length > 0;
        const meta = [
          t("ai.tasks.setCount", { set: s.set, total: s.total }),
          warn
            ? t("ai.tasks.missing", { tasks: s.missing.map((p) => t(`ai.purposes.${p}` as MessageKey)).join(", ") })
            : "",
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <Fold
            key={g.key}
            id={`tasks-${g.key}`}
            title={t(`ai.tasks.groups.${g.key}`)}
            meta={meta}
            tone={warn ? "warn" : "default"}
            defaultOpen={warn}
            testId={`ai-tasks-${g.key}`}
          >
            <div className="overflow-x-auto">
              <table className="w-full">
                <caption className="sr-only">{t(`ai.tasks.groups.${g.key}`)}</caption>
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                    <th scope="col" className="py-2 pr-4 font-medium">
                      {t("ai.tasks.task")}
                    </th>
                    <th scope="col" className="py-2 pr-4 font-medium">
                      {t("ai.tasks.kind")}
                    </th>
                    <th scope="col" className="py-2 pr-4 font-medium">
                      {t("ai.tasks.providers")}
                    </th>
                    <th scope="col" className="py-2 font-medium">
                      {t("ai.effort.label")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">{g.purposes.map(row)}</tbody>
              </table>
            </div>
          </Fold>
        );
      })}
      <StreamingCard />
    </div>
  );
}
