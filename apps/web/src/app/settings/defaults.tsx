"use client";

import { useCallback, type FormEvent } from "react";
import { More } from "@/components/parts";
import { Alert, button, card, field, number, useMay, useData } from "@/components/shell";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";

/** The organisations' default limits (the portal's ADR 0022), its lab policy (ADR 0215) and its public catalogue. */
export function Defaults() {
  return (
    <>
      <NumberSetting
        path="/settings/organisation-defaults"
        prefix="settings.defaults.organisation"
        fields={[
          "aiDailyTokens",
          "aiUserRequestsPerMinute",
          "knowledgeDocuments",
          "knowledgeStorageMb",
          "knowledgeFileReadsPerDay",
        ]}
      />
      <NumberSetting
        path="/settings/lab-policy"
        prefix="settings.defaults.lab"
        fields={["dailyRunsPerUser", "maxActivePerUser"]}
        choice={{ name: "externalLearners", options: ["auto", "true", "false"] }}
      />
      <PublicCatalog />
    </>
  );
}

/** Whose public courses the portal's start page shows (its former PUBLIC_CATALOG_ORG). */
function PublicCatalog() {
  const load = useCallback(
    () =>
      Promise.all([
        api<{ setting: { slug: string | null } }>("/settings/public-catalog"),
        api<{ organisations: { slug: string; name: string }[] }>("/organisations"),
      ]),
    [],
  );
  const { data, error, busy, act } = useData(load);
  const write = useMay("settings");

  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const slug = String(new FormData(e.currentTarget).get("slug") ?? "");
    void act(() => api("/settings/public-catalog", undefined, "PUT", { slug: slug || null }));
  }

  return (
    <section className={`${card} mb-4 px-4 py-3`}>
      <h2 className="mb-1 font-semibold">{t("settings.defaults.catalog.title")}</h2>
      <More text={t("settings.defaults.catalog.intro")} className="mb-3 text-sm text-slate-500" />
      <Alert text={error} />
      {data && (
        <form className="grid gap-3 text-sm sm:grid-cols-2" onSubmit={save}>
          <label className="flex flex-col gap-1">
            <span className="font-medium">{t("settings.defaults.catalog.slug")}</span>
            <select className={field} name="slug" defaultValue={data[0].setting.slug ?? ""} disabled={!write || busy}>
              <option value="">{t("settings.defaults.catalog.all")}</option>
              {data[1].organisations.map((o) => (
                <option key={o.slug} value={o.slug}>
                  {o.name} ({o.slug})
                </option>
              ))}
            </select>
          </label>
          {write && (
            <div className="sm:col-span-2">
              <button className={button} disabled={busy}>
                {t("settings.defaults.catalog.save")}
              </button>
            </div>
          )}
        </form>
      )}
    </section>
  );
}

type Value = Record<string, number | string>;

/** One setting of whole numbers (and at most one choice), saved together. */
function NumberSetting({
  path,
  prefix,
  fields,
  choice,
}: {
  path: string;
  prefix: string;
  fields: string[];
  choice?: { name: string; options: string[] };
}) {
  const load = useCallback(() => api<{ setting: Value; defaults: Value }>(path), [path]);
  const { data, error, busy, act } = useData(load);
  const write = useMay("settings");
  const text = (key: string, vars?: Record<string, string>) => t(`${prefix}.${key}` as MessageKey, vars);

  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const value: Value = Object.fromEntries(fields.map((k) => [k, Number(f.get(k))]));
    if (choice) value[choice.name] = String(f.get(choice.name));
    void act(() => api(path, undefined, "PUT", value));
  }

  return (
    <section className={`${card} mb-4 px-4 py-3`}>
      <h2 className="mb-1 font-semibold">{text("title")}</h2>
      <More text={text("intro")} className="mb-3 text-sm text-slate-500" />
      <Alert text={error} />
      {data && (
        <form className="grid gap-3 text-sm sm:grid-cols-2" onSubmit={save}>
          {choice && (
            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="font-medium">{text(`${choice.name}.label`)}</span>
              <select
                className={field}
                name={choice.name}
                defaultValue={String(data.setting[choice.name])}
                disabled={!write || busy}
              >
                {choice.options.map((o) => (
                  <option key={o} value={o}>
                    {text(`${choice.name}.${o}`)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {fields.map((k) => (
            <label key={k} className="flex flex-col gap-1">
              <span className="font-medium">{text(`${k}.label`)}</span>
              <input
                className={field}
                type="number"
                name={k}
                min={1}
                step={1}
                required
                defaultValue={data.setting[k]}
                disabled={!write || busy}
              />
              <span className="text-slate-500">
                {text(`${k}.hint`)} {t("settings.files.defaults", { value: number.format(Number(data.defaults[k])) })}
              </span>
            </label>
          ))}
          {write && (
            <div className="sm:col-span-2">
              <button className={button} disabled={busy}>
                {text("save")}
              </button>
            </div>
          )}
        </form>
      )}
    </section>
  );
}
