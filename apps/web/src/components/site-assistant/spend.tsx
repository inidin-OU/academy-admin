"use client";

import { useCallback, useEffect, useState } from "react";
import { Fold } from "@/components/fold";
import { apiError, Badge } from "@/components/site-assistant/shared";
import { Alert, card, number, quiet } from "@/components/shell";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import {
  budgetPercent,
  budgetState,
  euroText,
  niceCeiling,
  shortDay,
  spendSummary,
  SPEND_RANGES,
  untilReset,
  type SpendDay,
  type SpendModel,
  type SpendRange,
  type SpendView,
} from "@/lib/site-assistant-spend";

/**
 * AI → Website assistant → Overview: today's spend against the daily budget, and the days before it
 * (apps/api/src/site-assistant-spend.ts), so a peak can be told from a trend. `budgetCents` is the
 * saved budget, the one the site keeps now.
 */
export function Spend({ budgetCents }: { budgetCents: number }) {
  const [range, setRange] = useState<SpendRange>(30);
  const [view, setView] = useState<SpendView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<SpendView>(`/site-assistant/spend?days=${range}`).then(
      (v) => {
        setError(null);
        setView(v);
      },
      (e: unknown) => setError(apiError(e)),
    );
  }, [range]);
  useEffect(() => {
    load();
  }, [load]);

  if (error) return <Alert text={error} />;
  if (!view) return <p className="text-sm text-slate-500">{t("siteAssistant.spend.loading")}</p>;
  if (!view.available)
    return (
      <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{t("siteAssistant.spend.unavailable")}</p>
    );
  return (
    <>
      <Today
        cents={view.days.at(-1)?.cents ?? 0}
        budgetCents={budgetCents}
        resetsAt={view.resetsAt}
        models={view.todayModels}
        onRefresh={load}
      />
      <History view={view} range={range} onRange={setRange} budgetCents={budgetCents} />
    </>
  );
}

const BAR = { none: "bg-brand-500", ok: "bg-brand-500", near: "bg-amber-500", used: "bg-red-500" } as const;

function Today({
  cents,
  budgetCents,
  resetsAt,
  models,
  onRefresh,
}: {
  cents: number;
  budgetCents: number;
  resetsAt: string;
  models: SpendModel[];
  onRefresh: () => void;
}) {
  const state = budgetState(cents, budgetCents);
  const percent = budgetPercent(cents, budgetCents);
  return (
    <section className={`${card} space-y-2 px-4 py-3 text-sm`} data-testid="spend-today">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-slate-500">{t("siteAssistant.spend.today")}</span>
        <span className="text-2xl font-semibold text-slate-900 tabular-nums">{euroText(cents)}</span>
        <span className="text-slate-600">
          {state === "none"
            ? t("siteAssistant.spend.noBudget")
            : t("siteAssistant.spend.ofBudget", { budget: euroText(budgetCents), percent })}
        </span>
        {state === "near" && <Badge tone="amber">{t("siteAssistant.spend.near")}</Badge>}
        {state === "used" && <Badge tone="red">{t("siteAssistant.spend.used")}</Badge>}
        <button type="button" className={`${quiet} ml-auto`} onClick={onRefresh}>
          {t("siteAssistant.spend.refresh")}
        </button>
      </div>
      {state !== "none" && (
        <div
          className="h-2 overflow-hidden rounded-full bg-slate-100"
          role="meter"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.min(percent, 100)}
          aria-label={t("siteAssistant.spend.today")}
        >
          <div className={`h-full rounded-full ${BAR[state]}`} style={{ width: `${Math.min(percent, 100)}%` }} />
        </div>
      )}
      <p className="text-xs text-slate-500">
        {models.length
          ? models.map((m) => `${m.model} (${m.connection}): ${euroText(m.cents)}`).join(" · ")
          : t("siteAssistant.spend.nothingToday")}
      </p>
      <p className="text-xs text-slate-500">{t("siteAssistant.spend.resets", { left: untilReset(resetsAt) })}</p>
    </section>
  );
}

function History({
  view,
  range,
  onRange,
  budgetCents,
}: {
  view: Extract<SpendView, { available: true }>;
  range: SpendRange;
  onRange: (r: SpendRange) => void;
  budgetCents: number;
}) {
  const s = spendSummary(view.days, budgetCents);
  const meta = s.peak
    ? t("siteAssistant.spend.historyMeta", {
        total: euroText(s.totalCents),
        average: euroText(s.averageCents),
        peak: `${euroText(s.peak.cents)} (${shortDay(s.peak.day)})`,
      })
    : t("siteAssistant.spend.historyMetaEmpty");
  return (
    <Fold card id="spend" title={t("siteAssistant.spend.history", { days: range })} meta={meta}>
      <div className="space-y-4 px-4 pb-4 text-sm">
        <div role="group" aria-label={t("siteAssistant.spend.range")} className="flex flex-wrap gap-1">
          {SPEND_RANGES.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={r === range}
              onClick={() => onRange(r)}
              className={`rounded-full border px-3 py-1 text-xs ${r === range ? "border-brand-500 bg-brand-50 text-brand-700" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}
            >
              {t("siteAssistant.spend.days", { days: r })}
            </button>
          ))}
        </div>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <Stat label={t("siteAssistant.spend.total")} value={euroText(s.totalCents)} />
          <Stat label={t("siteAssistant.spend.average")} value={euroText(s.averageCents)} />
          <Stat
            label={t("siteAssistant.spend.peak")}
            value={s.peak ? euroText(s.peak.cents) : "—"}
            hint={s.peak ? shortDay(s.peak.day) : undefined}
          />
          <Stat
            label={t("siteAssistant.spend.atBudget")}
            value={budgetCents > 0 ? String(s.daysAtBudget) : "—"}
            hint={t("siteAssistant.spend.atBudgetHint")}
          />
          <Stat label={t("siteAssistant.spend.conversations")} value={number.format(s.conversations)} />
        </dl>
        <Chart days={view.days} budgetCents={budgetCents} />
        <Fold
          title={t("siteAssistant.spend.perModel")}
          meta={t("siteAssistant.spend.perModelMeta", { count: view.models.length })}
        >
          <ModelTable models={view.models} />
        </Fold>
        <Fold title={t("siteAssistant.spend.perDay")}>
          <DayTable days={view.days} />
        </Fold>
      </div>
    </Fold>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl bg-slate-50 px-3 py-2">
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="text-lg font-semibold text-slate-900 tabular-nums">{value}</dd>
      {hint && <dd className="text-xs text-slate-500">{hint}</dd>}
    </div>
  );
}

/** One bar per day, a dashed line at today's budget; hover or focus a day for its numbers. */
function Chart({ days, budgetCents }: { days: SpendDay[]; budgetCents: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const top = niceCeiling(Math.max(...days.map((d) => d.cents), budgetCents));
  const at = (cents: number) => `${Math.min(100, (100 * cents) / top)}%`;
  const shown = hover === null ? null : (days[hover] ?? null);
  const label = t("siteAssistant.spend.chart", { days: days.length, budget: euroText(budgetCents) });
  return (
    <figure className="space-y-1">
      <div className="flex gap-2">
        <div className="flex h-40 w-14 shrink-0 flex-col justify-between text-right text-xs text-slate-500 tabular-nums">
          <span>{euroText(top)}</span>
          <span>{euroText(top / 2)}</span>
          <span>{euroText(0)}</span>
        </div>
        <div className="relative h-40 min-w-0 flex-1 border-b border-slate-300" role="img" aria-label={label}>
          <div className="absolute inset-x-0 top-0 border-t border-slate-100" aria-hidden="true" />
          <div className="absolute inset-x-0 top-1/2 border-t border-slate-100" aria-hidden="true" />
          {budgetCents > 0 && (
            <div
              className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-dashed border-slate-500"
              style={{ bottom: at(budgetCents) }}
              aria-hidden="true"
            >
              <span className="absolute -top-5 right-0 bg-white/80 px-1 text-xs text-slate-600">
                {t("siteAssistant.spend.budgetLine")}
              </span>
            </div>
          )}
          <div className="absolute inset-0 flex items-end gap-[2px]" onMouseLeave={() => setHover(null)}>
            {days.map((d, i) => (
              <div
                key={d.day}
                tabIndex={0}
                aria-label={`${shortDay(d.day)}: ${euroText(d.cents)}`}
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                className="flex h-full min-w-0 flex-1 items-end outline-none focus-visible:bg-brand-50"
              >
                <div
                  className={`mx-auto w-full max-w-10 rounded-t-[4px] ${hover === i ? "bg-brand-600" : "bg-brand-500"}`}
                  style={{ height: d.cents > 0 ? `max(2px, ${at(d.cents)})` : 0 }}
                />
              </div>
            ))}
          </div>
          {shown && (
            <div
              role="status"
              className="pointer-events-none absolute top-1 left-1 z-20 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 shadow-sm"
            >
              <span className="font-semibold text-slate-900">{shortDay(shown.day)}</span>{" "}
              {t("siteAssistant.spend.tip", {
                cost: euroText(shown.cents),
                conversations: shown.conversations,
                answers: shown.answers,
              })}
              {(shown.audioSeconds > 0 || shown.characters > 0) && (
                <span className="block text-slate-500">
                  {t("siteAssistant.spend.tipAudio", {
                    minutes: Math.round(shown.audioSeconds / 6) / 10,
                    characters: number.format(shown.characters),
                  })}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
      <figcaption className="ml-16 flex justify-between text-xs text-slate-500">
        {[days[0], days[Math.floor(days.length / 2)], days.at(-1)].map((d, i) => (
          <span key={i}>{d ? shortDay(d.day) : ""}</span>
        ))}
      </figcaption>
    </figure>
  );
}

const th = "px-2 py-1 text-left font-medium text-slate-500";
const td = "px-2 py-1 whitespace-nowrap tabular-nums";

function ModelTable({ models }: { models: SpendModel[] }) {
  return (
    <div className="overflow-x-auto px-3 pb-3">
      <table className="w-full text-xs">
        <thead>
          <tr>
            <th className={th}>{t("siteAssistant.spend.model")}</th>
            <th className={th}>{t("siteAssistant.spend.cost")}</th>
            <th className={th}>{t("siteAssistant.spend.answers")}</th>
            <th className={th}>{t("siteAssistant.spend.tokens")}</th>
            <th className={th}>{t("siteAssistant.spend.audio")}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {models.map((m) => (
            <tr key={`${m.connection}/${m.model}`}>
              <td className="px-2 py-1">
                {m.connection} · <span className="font-mono">{m.model}</span>
              </td>
              <td className={td}>{euroText(m.cents)}</td>
              <td className={td}>{number.format(m.answers)}</td>
              <td className={td}>
                {number.format(m.inputTokens)} / {number.format(m.outputTokens)}
              </td>
              <td className={td}>
                {Math.round(m.audioSeconds / 6) / 10} min / {number.format(m.characters)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DayTable({ days }: { days: SpendDay[] }) {
  return (
    <div className="max-h-72 overflow-auto px-3 pb-3">
      <table className="w-full text-xs">
        <thead>
          <tr>
            <th className={th}>{t("siteAssistant.spend.day")}</th>
            <th className={th}>{t("siteAssistant.spend.cost")}</th>
            <th className={th}>{t("siteAssistant.spend.conversations")}</th>
            <th className={th}>{t("siteAssistant.spend.answers")}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {[...days].reverse().map((d) => (
            <tr key={d.day}>
              <td className="px-2 py-1">{d.day}</td>
              <td className={td}>{euroText(d.cents)}</td>
              <td className={td}>{number.format(d.conversations)}</td>
              <td className={td}>{number.format(d.answers)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
