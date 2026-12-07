"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert, card, heading, number, quiet, when } from "@/components/shell";
import { api, ApiError } from "@/lib/api";
import type { ConnectionView, FallbacksView } from "@/lib/ai";
import { errorText, t, type MessageKey } from "@/lib/i18n";
import { day } from "@/lib/dates";

/** The reason's text: its own for each code, the HTTP status named, an unknown code as it is. */
export function reasonText(code: string): string {
  const http = /^http_(\d{3})$/.exec(code);
  if (http) return t("ai.fallbacks.reasons.http", { status: http[1] ?? "" });
  const key = `ai.fallbacks.reasons.${code.replace(":", "_")}` as MessageKey;
  const text = t(key);
  return text === key ? code : text;
}

/** A day of the platform's calendar ("YYYY-MM-DD") as the console writes dates, the same in every viewer's zone. */
const dayText = (value: string) => day(value);

/**
 * Which of the platform's models were given up before the one that answered, and why (portal ADR 0546),
 * over the period chosen above, counted in the platform's time. Read only.
 */
export function FallbacksCard({ connections, days }: { connections: ConnectionView[]; days: number }) {
  const [view, setView] = useState<FallbacksView | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The error is cleared when the answer comes, not before: nothing is set while the effect runs.
  const load = useCallback(() => {
    api<FallbacksView>(`/ai/fallbacks?days=${days}`).then(
      (v) => (setView(v), setError(null)),
      (e: unknown) => setError(errorText(e instanceof ApiError ? e.code : "error")),
    );
  }, [days]);
  useEffect(load, [load]);
  const nameOf = (id: string) => connections.find((c) => c.id === id)?.name ?? "–";
  const cols = ["provider", "model", "reason", "count", "last"] as const;

  return (
    <section className={`${card} space-y-3 px-4 py-4 text-sm`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className={heading}>{t("ai.fallbacks.title")}</h2>
          <p className="text-slate-500">
            {t("ai.fallbacks.hint", { days, day: view?.sinceDay ? dayText(view.sinceDay) : "…" })}
          </p>
        </div>
        <button type="button" className={quiet} onClick={load}>
          {t("ai.fallbacks.refresh")}
        </button>
      </div>
      <Alert text={error} />
      {view && view.fellBack > 0 && (
        <p>{t("ai.fallbacks.share", { fellBack: number.format(view.fellBack), calls: number.format(view.calls) })}</p>
      )}
      {view && !view.rows.length && <p className="text-slate-500">{t("ai.fallbacks.none")}</p>}
      {view && view.rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full">
            <caption className="sr-only">{t("ai.fallbacks.title")}</caption>
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                {cols.map((k) => (
                  <th key={k} scope="col" className={`py-2 pr-4 font-medium ${k === "count" ? "text-right" : ""}`}>
                    {t(`ai.fallbacks.${k}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {view.rows.map((r) => (
                <tr key={`${r.connectionId}-${r.model}-${r.code}`}>
                  <td className="py-2 pr-4">{nameOf(r.connectionId)}</td>
                  <td className="py-2 pr-4 font-mono text-xs">{r.model}</td>
                  <td className="py-2 pr-4" title={r.code}>
                    {reasonText(r.code)}
                  </td>
                  <td className="py-2 pr-4 text-right tabular-nums">{number.format(r.count)}</td>
                  <td className="py-2 pr-4 text-xs text-slate-500">{when(r.lastAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
