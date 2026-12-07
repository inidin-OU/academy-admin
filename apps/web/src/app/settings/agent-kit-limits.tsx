"use client";

import { useCallback, type FormEvent } from "react";
import { More } from "@/components/parts";
import { Alert, button, card, field, number, useMay, useData } from "@/components/shell";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

interface Limits {
  topicsPerDay: number;
  versionsPerDay: number;
}
const LIMITS = ["topicsPerDay", "versionsPerDay"] as const;

/**
 * How many kit topics and versions AI agents may create per organisation in 24 hours (the portal's
 * ADR 0530): part of the portal's settings (`agentKitLimits`), read by the portal at once.
 */
export function AgentKitLimits() {
  const load = useCallback(
    () => api<{ settings: { agentKitLimits: Limits }; defaults: { agentKitLimits: Limits } }>("/settings"),
    [],
  );
  const { data, error, busy, act } = useData(load);
  const write = useMay("settings");

  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const agentKitLimits = Object.fromEntries(LIMITS.map((k) => [k, Number(f.get(k))]));
    void act(() => api("/settings", undefined, "PUT", { agentKitLimits }));
  }

  return (
    <section className={`${card} mt-4 px-4 py-3`} data-testid="agent-kit-limits">
      <h2 className="mb-1 font-semibold">{t("settings.agentKits.title")}</h2>
      <More text={t("settings.agentKits.intro")} className="mb-3 text-sm text-slate-500" />
      <Alert text={error} />
      {data && (
        <form className="grid gap-3 text-sm sm:grid-cols-2" onSubmit={save}>
          {LIMITS.map((k) => (
            <label key={k} className="flex flex-col gap-1">
              <span className="font-medium">{t(`settings.agentKits.${k}.label`)}</span>
              <input
                className={field}
                type="number"
                name={k}
                min={0}
                max={100000}
                step={1}
                required
                defaultValue={data.settings.agentKitLimits[k]}
                disabled={!write || busy}
              />
              <span className="text-slate-500">
                {t(`settings.agentKits.${k}.hint`)}{" "}
                {t("settings.files.defaults", { value: number.format(data.defaults.agentKitLimits[k]) })}
              </span>
            </label>
          ))}
          {write && (
            <div className="sm:col-span-2">
              <button className={button} disabled={busy}>
                {t("settings.agentKits.save")}
              </button>
            </div>
          )}
        </form>
      )}
    </section>
  );
}
