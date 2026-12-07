"use client";

import { useCallback, type FormEvent } from "react";
import { More } from "@/components/parts";
import { Alert, button, card, field, number, useMay, useData } from "@/components/shell";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

interface Agent {
  enabled: boolean;
  verifyMonthlyEur: number;
  scoutMonthlyEur: number;
}
const BUDGETS = ["verifyMonthlyEur", "scoutMonthlyEur"] as const;

/** The topic kits' source agent (the portal's ADR 0228, 0231): on or off, and its monthly budgets. */
export function SourceAgent() {
  const load = useCallback(() => api<{ setting: Agent; defaults: Agent }>("/settings/source-agent"), []);
  const { data, error, busy, act } = useData(load);
  const write = useMay("settings");

  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const agent = {
      enabled: f.get("enabled") === "on",
      verifyMonthlyEur: Number(f.get("verifyMonthlyEur")),
      scoutMonthlyEur: Number(f.get("scoutMonthlyEur")),
    };
    void act(() => api("/settings/source-agent", undefined, "PUT", agent));
  }

  return (
    <section className={`${card} mt-4 px-4 py-3`}>
      <h2 className="mb-1 font-semibold">{t("settings.sourceAgent.title")}</h2>
      <More text={t("settings.sourceAgent.intro")} className="mb-3 text-sm text-slate-500" />
      <Alert text={error} />
      {data && (
        <form className="grid gap-3 text-sm sm:grid-cols-2" onSubmit={save}>
          <label className="flex items-center gap-2 sm:col-span-2">
            <input type="checkbox" name="enabled" defaultChecked={data.setting.enabled} disabled={!write || busy} />
            <span>{t("settings.sourceAgent.enabled")}</span>
          </label>
          {BUDGETS.map((k) => (
            <label key={k} className="flex flex-col gap-1">
              <span className="font-medium">{t(`settings.sourceAgent.${k}.label`)}</span>
              <input
                className={field}
                type="number"
                name={k}
                min={0}
                max={1000}
                step={0.5}
                required
                defaultValue={data.setting[k]}
                disabled={!write || busy}
              />
              <span className="text-slate-500">{t(`settings.sourceAgent.${k}.hint`)}</span>
            </label>
          ))}
          <p className="text-slate-500 sm:col-span-2">
            {t("settings.sourceAgent.defaults", {
              verify: number.format(data.defaults.verifyMonthlyEur),
              scout: number.format(data.defaults.scoutMonthlyEur),
            })}
          </p>
          {write && (
            <div className="sm:col-span-2">
              <button className={button} disabled={busy}>
                {t("settings.sourceAgent.save")}
              </button>
            </div>
          )}
        </form>
      )}
    </section>
  );
}
