"use client";

import Link from "next/link";
import { useCallback } from "react";
import { Alert, field, number, quiet, Shell, Title, useMay, useData } from "@/components/shell";
import { FormDialog, useDialog } from "@/components/dialog";
import { Count, More, Rows, Stats, SummaryRow } from "@/components/parts";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { API_LANGUAGES, DOMAINS, KNOWLEDGE_TABS, TRUSTS } from "@/lib/knowledge";

interface Source {
  kind: string;
  name: string;
  status: "available" | "planned" | "blocked";
  url: string;
  needsKey: "no" | "optional" | "required";
  needsContact: boolean;
  conditions: string[];
  enabled: boolean;
  hasKey: boolean;
  contact: string | null;
  languages: string[];
  fields: string[] | null;
  trust: string;
  perMinute: number;
}
interface Overview {
  sources: number;
  courses: number;
  statements: number;
  review: number;
  search: unknown[];
}

/** The course factory's register and its knowledge sources by API. */
export default function KnowledgePage() {
  return (
    <Shell>
      <KnowledgeBody />
    </Shell>
  );
}

function KnowledgeBody() {
  const load = useCallback(async () => {
    const [{ overview }, { apis }] = await Promise.all([
      api<{ overview: Overview }>("/commons"),
      api<{ apis: Source[] }>("/commons/apis"),
    ]);
    return { overview, apis };
  }, []);
  const { data, error, reload } = useData(load);
  const write = useMay("commons");
  const [tab, setTab] = useTab(KNOWLEDGE_TABS);
  const settings = useDialog<Source>();

  if (!data)
    return (
      <>
        <Title title={t("knowledge.sources.title")} />
        <Alert text={error} />
      </>
    );
  const o = data.overview;
  const count = (s: (typeof KNOWLEDGE_TABS)[number]) => data.apis.filter((a) => a.status === s).length;
  const a = settings.value;
  return (
    <>
      <Title title={t("knowledge.sources.title")} intro={t("knowledge.sources.intro")} />
      <Alert text={error} />
      <section className="space-y-2">
        <h2 className="font-semibold text-slate-900">{t("knowledge.sources.register")}</h2>
        <Stats
          items={[
            { label: t("knowledge.sources.registerSources"), value: number.format(o.sources) },
            { label: t("knowledge.sources.registerCourses"), value: number.format(o.courses) },
            { label: t("knowledge.sources.registerStatements"), value: number.format(o.statements) },
            { label: t("knowledge.sources.registerReview"), value: number.format(o.review), warn: o.review > 0 },
          ]}
        />
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <span className="text-slate-500">{t("knowledge.sources.kept")}</span>
          <Link className="text-brand-600 hover:underline" href="/web-search">
            {o.search.length
              ? t("knowledge.sources.searchAccounts", { count: o.search.length })
              : t("knowledge.sources.searchNone")}
          </Link>
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold text-slate-900">{t("knowledge.sources.apis")}</h2>
        <More text={t("knowledge.sources.apisIntro")} />
        <Tabs
          tabs={KNOWLEDGE_TABS}
          value={tab}
          onPick={setTab}
          label={(k) => t(`knowledge.sources.tabs.${k}`)}
          badge={(k) => <Count n={count(k)} />}
        />
        <Panel id={tab}>
          <p className="text-sm text-slate-500">{t(`knowledge.sources.groups.${tab}`)}</p>
          <Rows>
            {data.apis
              .filter((x) => x.status === tab)
              .map((x) => (
                <SourceRow key={x.kind} source={x} onSettings={() => settings.show(x)} />
              ))}
          </Rows>
        </Panel>
      </section>

      <FormDialog
        {...settings.props}
        size="lg"
        title={a ? t("knowledge.sources.settingsOf", { name: a.name }) : ""}
        submitLabel={t("knowledge.save")}
        disabled={!write}
        onSubmit={async (f) => {
          if (!a) return;
          const key = String(f.get("apiKey") ?? "").trim();
          const fields = DOMAINS.filter((d) => f.get(`field-${d}`) === "on");
          await api(`/commons/apis/${a.kind}`, undefined, "PUT", {
            enabled: f.get("enabled") === "on",
            ...(f.get("removeKey") === "on" ? { apiKey: null } : key ? { apiKey: key } : {}),
            contact: String(f.get("contact") ?? "").trim() || null,
            languages: API_LANGUAGES.filter((l) => f.get(`lang-${l}`) === "on"),
            fields: fields.length ? fields : null,
            trust: String(f.get("trust")),
            perMinute: Number(f.get("perMinute")),
          });
          await reload();
        }}
      >
        {a && <SourceFields source={a} write={write} />}
      </FormDialog>
    </>
  );
}

/** A source as one row: on or off, trust, its key, its conditions and terms; Settings opens its form. */
function SourceRow({ source: a, onSettings }: { source: Source; onSettings: () => void }) {
  const conditions = a.conditions.length
    ? a.conditions.map((c) => t(`knowledge.sources.conditions.${c}` as MessageKey)).join(" · ")
    : t("knowledge.sources.noConditions");
  const live = a.status === "available";
  const chip = "rounded px-1.5 py-0.5 text-xs";
  return (
    <SummaryRow
      title={a.name}
      onOpen={live ? onSettings : undefined}
      meta={conditions}
      badges={
        live && (
          <>
            <span className={`${chip} ${a.enabled ? "bg-emerald-100 text-emerald-900" : "bg-slate-100"}`}>
              {t(a.enabled ? "knowledge.sources.on" : "knowledge.sources.off")}
            </span>
            <span className={`${chip} bg-slate-100`}>
              {t("knowledge.sources.trust")}: {t(`knowledge.trust.${a.trust}` as MessageKey)}
            </span>
            {a.needsKey !== "no" && (
              <span
                className={`${chip} ${a.hasKey ? "bg-slate-100" : a.needsKey === "required" ? "bg-amber-100 text-amber-900" : "bg-slate-100"}`}
              >
                {t(
                  a.hasKey
                    ? "knowledge.sources.keyChip.stored"
                    : a.needsKey === "required"
                      ? "knowledge.sources.keyChip.needed"
                      : "knowledge.sources.keyChip.optional",
                )}
              </span>
            )}
          </>
        )
      }
      aside={
        <>
          <a className="text-sm text-slate-600 underline" href={a.url} target="_blank" rel="noreferrer noopener">
            {t("knowledge.sources.terms")}
          </a>
          {live && (
            <button type="button" className={quiet} onClick={onSettings}>
              {t("knowledge.sources.settings")}
            </button>
          )}
        </>
      }
    />
  );
}

/** A connected source's settings, the fields of its form in the dialog. */
function SourceFields({ source: a, write }: { source: Source; write: boolean }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="flex items-center gap-2 sm:col-span-2">
        <input type="checkbox" name="enabled" defaultChecked={a.enabled} disabled={!write} />
        {t("knowledge.sources.enabled")}
      </label>
      {a.needsKey !== "no" && (
        <label className="grid gap-1">
          {t(a.hasKey ? "knowledge.sources.newKey" : "knowledge.sources.key")}
          <input
            className={field}
            name="apiKey"
            type="password"
            autoComplete="off"
            maxLength={500}
            disabled={!write}
            placeholder={a.hasKey ? t("knowledge.sources.keyKept") : undefined}
          />
          <span className="text-slate-500">
            {t(`knowledge.sources.keyNeeded.${a.needsKey}`)}
            {a.hasKey && ` ${t("knowledge.sources.keyStored")}`}
          </span>
          {a.hasKey && (
            <span className="flex items-center gap-2">
              <input type="checkbox" name="removeKey" disabled={!write} />
              {t("knowledge.sources.removeKey")}
            </span>
          )}
        </label>
      )}
      <label className="grid gap-1">
        {t("knowledge.sources.contact")}
        <input className={field} name="contact" maxLength={200} defaultValue={a.contact ?? ""} disabled={!write} />
        <span className="text-slate-500">
          {t(a.needsContact ? "knowledge.sources.contactWanted" : "knowledge.sources.contactHint")}
        </span>
      </label>
      <label className="grid gap-1">
        {t("knowledge.sources.trust")}
        <select className={field} name="trust" defaultValue={a.trust} disabled={!write}>
          {TRUSTS.map((x) => (
            <option key={x} value={x}>
              {t(`knowledge.trust.${x}`)}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1">
        {t("knowledge.sources.perMinute")}
        <input
          className={`${field} w-32`}
          name="perMinute"
          type="number"
          min={1}
          max={600}
          defaultValue={a.perMinute}
          required
          disabled={!write}
        />
      </label>
      <fieldset className="grid gap-1">
        <legend>{t("knowledge.sources.languages")}</legend>
        <div className="flex flex-wrap gap-3">
          {API_LANGUAGES.map((l) => (
            <label key={l} className="flex items-center gap-1">
              <input type="checkbox" name={`lang-${l}`} defaultChecked={a.languages.includes(l)} disabled={!write} />
              {l}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="grid gap-1 sm:col-span-2">
        <legend>
          {t("knowledge.sources.fields")} <span className="text-slate-500">{t("knowledge.sources.fieldsHint")}</span>
        </legend>
        <div className="flex flex-wrap gap-3">
          {DOMAINS.map((d) => (
            <label key={d} className="flex items-center gap-1">
              <input type="checkbox" name={`field-${d}`} defaultChecked={!!a.fields?.includes(d)} disabled={!write} />
              {t(`knowledge.domains.${d}`)}
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
