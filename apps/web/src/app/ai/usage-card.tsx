"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert, card, field, heading, number, quiet, when } from "@/components/shell";
import { api, ApiError } from "@/lib/api";
import { money, PURPOSES, type ConnectionView, type Purpose, type UsageView } from "@/lib/ai";
import { errorText, t, type MessageKey } from "@/lib/i18n";
import { FallbacksCard } from "./fallbacks-card";
import { day } from "@/lib/dates";
import { zoneName } from "@/lib/time-zone";

const USAGE_DAYS = [7, 30, 90] as const;
const purposeName = (p: Purpose) => t(`ai.purposes.${p}` as MessageKey);

/** What each provider (one key) served, per model and task: calls, the amount, cost and when last used. */
export function UsageCard({ connections }: { connections: ConnectionView[] }) {
  const [days, setDays] = useState<number>(30);
  const [usage, setUsage] = useState<UsageView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    api<UsageView>(`/ai/usage?days=${days}`).then(setUsage, (e: unknown) =>
      setError(errorText(e instanceof ApiError ? e.code : "error")),
    );
  }, [days]);
  useEffect(load, [load]);
  const nameOf = (id: string) => connections.find((c) => c.id === id)?.name ?? "–";
  const task = (p: string | null) =>
    p && (PURPOSES as readonly string[]).includes(p) ? purposeName(p as Purpose) : t("ai.usage.noTask");
  const amount = (r: UsageView["rows"][number]) =>
    [
      r.inputTokens || r.outputTokens
        ? t("ai.usage.tokens", { input: number.format(r.inputTokens), output: number.format(r.outputTokens) })
        : null,
      r.seconds ? t("ai.usage.minutes", { minutes: number.format(Math.round((r.seconds / 60) * 10) / 10) }) : null,
      r.characters ? t("ai.usage.characters", { characters: number.format(r.characters) }) : null,
    ]
      .filter(Boolean)
      .join(", ") || "–";
  const cols = ["provider", "model", "task", "calls", "amount", "cost", "last"] as const;

  return (
    <>
      <section className={`${card} space-y-3 px-4 py-4 text-sm`}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className={heading}>{t("ai.usage.title")}</h2>
            <p className="text-slate-500">
              {t("ai.usage.hint", {
                days,
                day: usage ? day(usage.sinceDay) : "…",
                zone: usage ? zoneName(usage.timeZone) : "…",
              })}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              className={field}
              value={String(days)}
              aria-label={t("ai.usage.period")}
              onChange={(e) => setDays(Number(e.target.value))}
            >
              {USAGE_DAYS.map((d) => (
                <option key={d} value={d}>
                  {t("ai.usage.days", { days: d })}
                </option>
              ))}
            </select>
            <button type="button" className={quiet} onClick={load}>
              {t("ai.usage.refresh")}
            </button>
          </div>
        </div>
        <Alert text={error} />
        {usage && !usage.rows.length && <p className="text-slate-500">{t("ai.usage.none")}</p>}
        {usage && usage.rows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full">
              <caption className="sr-only">{t("ai.usage.title")}</caption>
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                  {cols.map((k) => (
                    <th
                      key={k}
                      scope="col"
                      className={`py-2 pr-4 font-medium ${k === "calls" || k === "cost" ? "text-right" : ""}`}
                    >
                      {t(`ai.usage.${k}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {usage.rows.map((r) => (
                  <tr key={`${r.connectionId}-${r.model}-${r.purpose ?? ""}`}>
                    <td className="py-2 pr-4">{nameOf(r.connectionId)}</td>
                    <td className="py-2 pr-4 font-mono text-xs">{r.model}</td>
                    <td className="py-2 pr-4">{task(r.purpose)}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{number.format(r.calls)}</td>
                    <td className="py-2 pr-4 text-xs text-slate-600">{amount(r)}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{money(r.costEur)}</td>
                    <td className="py-2 pr-4 text-xs text-slate-500">{when(r.lastAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <FallbacksCard connections={connections} days={days} />
    </>
  );
}
