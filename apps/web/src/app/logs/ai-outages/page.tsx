"use client";

import { useCallback, useState } from "react";
import { Alert, card, field, quiet, Shell, Title, useData, when } from "@/components/shell";
import { api, ApiError } from "@/lib/api";
import {
  OUTAGE_DAYS,
  outageQuery,
  purposeText,
  reasonText,
  type OutageEntry,
  type OutageFilter,
  type OutagePage,
} from "@/lib/ai-outages";
import { errorText, t, type MessageKey } from "@/lib/i18n";

/**
 * Logs → AI outages: when every model of a task of the platform failed (the API's ai-outages.ts, the portal's
 * ADR 0547), per minute, task and chain, with which models were given up, why and how often. Read only.
 */
export default function AiOutagesPage() {
  return (
    <Shell>
      <Title title={t("logs.pages.ai-outages.title")} intro={t("logs.pages.ai-outages.intro")} />
      <AiOutages />
      <p className="text-sm text-slate-500">{t("logs.readOnly")}</p>
    </Shell>
  );
}

function AiOutages() {
  const [filter, setFilter] = useState<OutageFilter>({ days: 7 });
  const first = useCallback(() => api<OutagePage>(`/logs/ai-outages${outageQuery(filter)}`), [filter]);
  const { data: page, error } = useData(first);
  // Older entries, loaded by the button; a new filter starts again from the first page.
  const [older, setOlder] = useState<{ entries: OutageEntry[]; next: string | null } | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const entries = [...(page?.entries ?? []), ...(older?.entries ?? [])];
  const next = older ? older.next : (page?.next ?? null);
  async function loadOlder(before: string) {
    setBusy(true);
    setMoreError(null);
    try {
      const r = await api<OutagePage>(`/logs/ai-outages${outageQuery({ ...filter, before })}`);
      setOlder((o) => ({ entries: [...(o?.entries ?? []), ...r.entries], next: r.next }));
    } catch (err) {
      setMoreError(errorText(err instanceof ApiError ? err.code : "error"));
    } finally {
      setBusy(false);
    }
  }
  const set = (k: keyof OutageFilter, v: string) => {
    setOlder(null);
    setFilter((f) => ({ ...f, [k]: k === "days" ? Number(v) : v || undefined }));
  };
  const choose = (
    k: "purpose" | "vendor" | "code",
    label: string,
    all: string,
    values: string[],
    text: (v: string) => string,
  ) => (
    <select
      className={`${field} w-full min-w-0 sm:w-auto sm:max-w-xs`}
      value={filter[k] ?? ""}
      onChange={(e) => set(k, e.target.value)}
      aria-label={label}
    >
      <option value="">{all}</option>
      {/* The one chosen stays offered when the period no longer holds it, so the field shows what filters. */}
      {(filter[k] && !values.includes(filter[k]) ? [filter[k], ...values] : values).map((v) => (
        <option key={v} value={v}>
          {text(v)}
        </option>
      ))}
    </select>
  );
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <select
          className={`${field} w-full min-w-0 sm:w-auto`}
          value={filter.days}
          onChange={(e) => set("days", e.target.value)}
          aria-label={t("logs.aiOutages.period")}
        >
          {OUTAGE_DAYS.map((d) => (
            <option key={d} value={d}>
              {d === 1 ? t("logs.aiOutages.today") : t("logs.aiOutages.days", { n: d })}
            </option>
          ))}
        </select>
        {choose("purpose", t("logs.aiOutages.task"), t("logs.aiOutages.allTasks"), page?.purposes ?? [], purposeText)}
        {choose(
          "vendor",
          t("logs.aiOutages.provider"),
          t("logs.aiOutages.allProviders"),
          page?.vendors ?? [],
          (v) => v,
        )}
        {choose("code", t("logs.aiOutages.reason"), t("logs.aiOutages.allReasons"), page?.codes ?? [], reasonText)}
      </div>
      <Alert text={error ?? moreError} />
      {page && (
        <p className="text-sm text-slate-600">
          {t("logs.aiOutages.summary", { failures: page.failures, since: when(page.since) })}
        </p>
      )}
      {page &&
        (entries.length === 0 ? (
          <p className="text-sm text-slate-500">{t("logs.aiOutages.none")}</p>
        ) : (
          <div className={`${card} overflow-x-auto`}>
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-slate-500">
                <tr>
                  <th className="px-3 py-2">{t("logs.when")}</th>
                  <th className="px-3 py-2">{t("logs.aiOutages.task")}</th>
                  <th className="px-3 py-2">{t("logs.aiOutages.models")}</th>
                  <th className="px-3 py-2 text-right">{t("logs.aiOutages.times")}</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id} className="border-t border-slate-100 align-top">
                    <td className="whitespace-nowrap px-3 py-1.5 text-slate-500">
                      {when(e.minute)}
                      {e.count > 1 && (
                        <p className="text-xs text-slate-400">{t("logs.aiOutages.last", { at: when(e.lastAt) })}</p>
                      )}
                    </td>
                    <td className="px-3 py-1.5">
                      {purposeText(e.purpose)}
                      <p className="text-xs text-slate-400">{t(`logs.aiOutages.kinds.${e.kind}` as MessageKey)}</p>
                    </td>
                    <td className="px-3 py-1.5">
                      <ol className="space-y-0.5">
                        {e.links.map((l, n) => (
                          <li key={n}>
                            <span className="font-mono text-xs">
                              {l.vendor} · {l.model}
                            </span>{" "}
                            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-900">
                              {reasonText(l.code)}
                            </span>
                          </li>
                        ))}
                      </ol>
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{e.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      {next && (
        <button type="button" className={quiet} disabled={busy} onClick={() => void loadOlder(next)}>
          {t("logs.more")}
        </button>
      )}
    </section>
  );
}
