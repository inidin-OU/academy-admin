"use client";

import { useState } from "react";
import { Alert, card, Shell, Title, useData, when } from "@/components/shell";
import { LogDetail } from "@/components/console-log";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";

interface Entry {
  at: string;
  source: string;
  action: string;
  organisation: { id: string; name: string } | null;
  operator: string | null;
  target: string | null;
  details: Record<string, unknown>;
}
const load = () => api<{ entries: Entry[] }>("/log").then((r) => r.entries);
const SOURCES = ["console", "organisation", "portal"] as const;

/** Logs → Platform log: what the platform team did in the console, to organisations, and in the portal before the console. */
export default function PlatformLogPage() {
  return (
    <Shell>
      <PlatformLogBody />
    </Shell>
  );
}

function PlatformLogBody() {
  const { data, error } = useData(load);
  const [source, setSource] = useState<string>("all");
  const shown = data?.filter((e) => source === "all" || e.source === source);
  const chip = (key: string, label: string) => (
    <button
      key={key}
      type="button"
      aria-pressed={source === key}
      onClick={() => setSource(key)}
      className={`rounded-full border px-3 py-1 text-sm ${source === key ? "border-brand-600 bg-brand-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"}`}
    >
      {label}
    </button>
  );
  return (
    <>
      <Title title={t("log.title")} intro={t("log.intro")} />
      <Alert text={error} />
      <div className="flex flex-wrap gap-2">
        {chip("all", t("log.all"))}
        {SOURCES.map((s) => chip(s, t(`log.sources.${s}` as MessageKey)))}
      </div>
      {shown && (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-slate-500">
              <tr>
                <th className="px-3 py-2">{t("log.at")}</th>
                <th className="px-3 py-2">{t("log.who")}</th>
                <th className="px-3 py-2">{t("log.what")}</th>
                <th className="px-3 py-2">{t("log.where")}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((e, n) => (
                <tr key={n} className="border-t border-slate-100 align-top">
                  <td className="whitespace-nowrap px-3 py-1.5 text-slate-500">{when(e.at)}</td>
                  <td className="px-3 py-1.5">{e.operator ?? "—"}</td>
                  <td className="px-3 py-1.5">
                    <span className="font-mono text-xs">{e.action}</span>
                    <div className="max-w-md">
                      <LogDetail detail={e.details} />
                    </div>
                  </td>
                  <td className="px-3 py-1.5 text-slate-600">
                    <span className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs">
                      {t(`log.sources.${e.source}` as MessageKey)}
                    </span>
                    {e.organisation?.name}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-sm text-slate-500">{t("logs.readOnly")}</p>
    </>
  );
}
