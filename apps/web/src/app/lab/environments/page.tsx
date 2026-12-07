"use client";

/** Lab environment templates, resource limits and compatible building blocks. */

import { type SetStateAction, type Dispatch, useState } from "react";
import { Alert, field, quiet, Shell, Title, useMay, useData, when } from "@/components/shell";
import { FormDialog, useDialog } from "@/components/dialog";
import { Chips, ListToolbar, matches, Rows, SummaryRow } from "@/components/parts";
import { api, ApiError } from "@/lib/api";
import { errorText, t, type MessageKey } from "@/lib/i18n";

const PREVIEWS = ["none", "web-http", "web-dev", "static", "terminal"] as const;
const TESTS = ["io", "http", "unit-junit", "browser-e2e", "static"] as const;
const LIFECYCLES = ["session", "batch"] as const;
const KINDS = ["all", "templates", "others"] as const;

interface Spec {
  base: string;
  blocks: string[];
  resources: string;
  lifecycle: string;
  preview: { kind: string; port?: number };
  actions?: Record<string, string>;
  tests: string[];
}
interface Resolution {
  hash: string;
  image: string;
  memoryMb: number;
  places: number;
}
interface Version {
  id: string;
  version: number;
  spec: Spec;
  resolution: Resolution;
  imageStatus: string;
  imageError: string | null;
  builtAt: string | null;
  createdAt: string;
  /** Its image names a base no active node ran yet: the portal pins it at its next refresh (ADR 0020). */
  unpinned?: boolean;
}
interface Environment {
  id: string;
  key: string;
  title: string;
  description: string;
  template: boolean;
  latest: Version;
  versions: number;
  updatedAt: string;
}
interface Catalog {
  bases: { key: string; title: string; preview: { kind: string; port?: number }; tests: string[] }[];
  blocks: { key: string; title: string; kind: string; bases: string[]; conflicts: string[] }[];
  resources: { key: string; cpus: number; memoryMb: number }[];
}
const load = async () => {
  const [e, c] = await Promise.all([
    api<{ environments: Environment[] }>("/lab/environments"),
    api<{ catalog: Catalog }>("/lab/environments/catalog"),
  ]);
  return { environments: e.environments, catalog: c.catalog };
};

/** The choice a SpecFields form holds, as the API takes it. */
function specOf(f: FormData, start?: Spec): Spec {
  const preview = String(f.get("preview") ?? "none");
  const port = String(f.get("port") ?? "").trim();
  return {
    base: String(f.get("base") ?? ""),
    blocks: f.getAll("block").map(String),
    resources: String(f.get("resources")),
    lifecycle: String(f.get("lifecycle")),
    preview: {
      kind: preview,
      ...(port && (preview === "web-http" || preview === "web-dev") ? { port: Number(port) } : {}),
    },
    ...(start?.actions ? { actions: start.actions } : {}),
    tests: TESTS.filter((x) => f.get(`test.${x}`) === "on"),
  };
}

/**
 * The platform's lab environments: base images with building blocks, in versions, and their images.
 * One row each (a click shows its choice); new, change and new version open in a pop-up.
 */
export default function EnvironmentsPage() {
  return (
    <Shell>
      <EnvironmentsBody />
    </Shell>
  );
}

function EnvironmentsBody() {
  const { data, error, busy, act, reload } = useData(load);
  const write = useMay("labEnvironments");
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<(typeof KINDS)[number]>("all");
  const [open, setOpen] = useState<string | null>(null);
  const add = useDialog();
  const edit = useDialog<Environment>();
  const version = useDialog<Environment>();

  if (!data)
    return (
      <>
        <Title title={t("lab.envTitle")} />
        <Alert text={error} />
      </>
    );
  const shown = data.environments.filter(
    (env) =>
      (kind === "all" || (kind === "templates") === env.template) &&
      matches(q, env.title, env.key, env.description, env.latest.spec.base, ...env.latest.spec.blocks),
  );
  return (
    <>
      <Title title={t("lab.envTitle")} intro={t("lab.envIntro")} />
      <Alert text={error} />
      <ListToolbar
        search={{ value: q, onChange: setQ, placeholder: t("lab.envSearch") }}
        count={shown.length}
        filters={
          <Chips
            options={KINDS.map((k) => ({ key: k, label: t(`lab.envKinds.${k}`) }))}
            value={kind}
            onChange={setKind}
            label={t("lab.template")}
          />
        }
        add={{ label: t("lab.newEnv"), onClick: () => add.show(), disabled: !write || busy }}
      />
      <Rows empty={t("lab.envNone")}>
        {shown.map((env) => {
          const v = env.latest;
          return (
            <SummaryRow
              key={env.id}
              title={env.title}
              selected={open === env.id}
              onOpen={() => setOpen(open === env.id ? null : env.id)}
              badges={
                <>
                  <span className="font-mono text-xs text-slate-500">{env.key}</span>
                  {env.template && (
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">{t("lab.template")}</span>
                  )}
                </>
              }
              meta={
                <>
                  {t("lab.version", { version: v.version })}
                  {env.versions > 1 && ` · ${t("lab.versions", { count: env.versions })}`}
                  {" · "}
                  <span
                    className={
                      v.imageStatus === "ready"
                        ? "text-emerald-700"
                        : v.imageStatus === "failed"
                          ? "text-amber-800"
                          : "text-slate-500"
                    }
                  >
                    {t(`lab.imageStatuses.${v.imageStatus}` as MessageKey)}
                  </span>
                </>
              }
              aside={
                <>
                  <button type="button" className={quiet} disabled={!write || busy} onClick={() => edit.show(env)}>
                    {t("lab.edit")}
                  </button>
                  <button type="button" className={quiet} disabled={!write || busy} onClick={() => version.show(env)}>
                    {t("lab.newVersion")}
                  </button>
                  {(v.imageStatus === "failed" || v.imageStatus === "ready") && (
                    <button
                      type="button"
                      className={quiet}
                      disabled={!write || busy}
                      onClick={() =>
                        void act(() => api(`/lab/environments/${env.id}/build`, { force: v.imageStatus === "ready" }))
                      }
                    >
                      {t(v.imageStatus === "ready" ? "lab.rebuildForce" : "lab.rebuild")}
                    </button>
                  )}
                </>
              }
            >
              {open === env.id && (
                <div className="space-y-1">
                  <p className="text-slate-600">
                    {v.spec.base}
                    {v.spec.blocks.length > 0 && ` + ${v.spec.blocks.join(", ")}`} · {v.spec.resources} ·{" "}
                    {t(`lab.previews.${v.spec.preview.kind}` as MessageKey)}
                  </p>
                  {env.description && <p className="text-slate-500">{env.description}</p>}
                  {v.imageError && <p className="text-amber-800">{v.imageError}</p>}
                  {v.unpinned && <p className="text-slate-500">{t("lab.unpinned")}</p>}
                  <p className="text-xs text-slate-400">{when(env.updatedAt)}</p>
                </div>
              )}
            </SummaryRow>
          );
        })}
      </Rows>

      <FormDialog
        {...add.props}
        title={t("lab.newEnv")}
        size="lg"
        submitLabel={t("lab.create")}
        onSubmit={async (f) => {
          await api("/lab/environments", {
            key: String(f.get("key")),
            title: String(f.get("title")),
            description: String(f.get("description") ?? ""),
            template: f.get("template") === "on",
            spec: specOf(f),
          });
          await reload();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1">
            {t("lab.key")}
            <input className={field} name="key" required pattern="[a-z0-9][a-z0-9\-]{0,59}" />
            <span className="text-xs text-slate-500">{t("lab.keyHint")}</span>
          </label>
          <label className="grid gap-1">
            {t("lab.envTitleField")}
            <input className={field} name="title" required maxLength={200} />
          </label>
          <label className="grid gap-1 sm:col-span-2">
            {t("lab.description")}
            <textarea className={field} name="description" maxLength={2000} rows={2} />
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="template" />
            {t("lab.isTemplate")}
          </label>
        </div>
        <SpecFields catalog={data.catalog} />
      </FormDialog>

      <FormDialog
        {...edit.props}
        title={t("lab.edit")}
        description={edit.value?.title}
        submitLabel={t("lab.save")}
        onSubmit={async (f) => {
          await api(`/lab/environments/${edit.value!.id}`, undefined, "PATCH", {
            title: String(f.get("title")),
            description: String(f.get("description") ?? ""),
            template: f.get("template") === "on",
          });
          await reload();
        }}
      >
        {edit.value && (
          <>
            <label className="grid gap-1">
              {t("lab.envTitleField")}
              <input className={field} name="title" required maxLength={200} defaultValue={edit.value.title} />
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="template" defaultChecked={edit.value.template} />
              {t("lab.isTemplate")}
            </label>
            <label className="grid gap-1">
              {t("lab.description")}
              <textarea
                className={field}
                name="description"
                maxLength={2000}
                rows={3}
                defaultValue={edit.value.description}
              />
            </label>
          </>
        )}
      </FormDialog>

      <FormDialog
        {...version.props}
        title={t("lab.newVersion")}
        description={version.value?.title}
        size="lg"
        submitLabel={t("lab.newVersion")}
        onSubmit={async (f) => {
          const r = await api<{ created: boolean }>(`/lab/environments/${version.value!.id}/versions`, {
            spec: specOf(f, version.value!.latest.spec),
          });
          await reload();
          if (!r.created) return <p role="status">{t("lab.sameVersion")}</p>;
        }}
      >
        {version.value && <SpecFields catalog={data.catalog} start={version.value.latest.spec} />}
      </FormDialog>
    </>
  );
}

function initialPreview(catalog: Catalog, base: string, start?: Spec) {
  return start?.preview.kind ?? catalog.bases.find((b) => b.key === base)?.preview.kind ?? "none";
}

/**
 * A choice of base, blocks, size, preview and tests, as fields of the form around it (read with specOf);
 * "check" shows what it resolves to before saving.
 */
function SpecFields({ catalog, start }: { catalog: Catalog; start?: Spec }) {
  const [base, setBase] = useState(start?.base ?? catalog.bases[0]?.key ?? "");
  const [blocks, setBlocks] = useState<string[]>(start?.blocks ?? []);
  const [preview, setPreview] = useState(initialPreview(catalog, base, start));
  const [resolved, setResolved] = useState<Resolution | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const offered = catalog.blocks.filter((b) => b.bases.includes(base));

  async function check(form: HTMLFormElement) {
    setProblem(null);
    setResolved(null);
    try {
      setResolved(
        (
          await api<{ resolution: Resolution }>("/lab/environments/resolve", {
            spec: specOf(new FormData(form), start),
          })
        ).resolution,
      );
    } catch (err) {
      setProblem(errorText(err instanceof ApiError ? err.code : "error"));
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-4">
      <div className="flex flex-wrap gap-3">
        <label className="grid gap-1">
          {t("lab.base")}
          <select
            className={field}
            name="base"
            value={base}
            onChange={(e) => {
              setBase(e.target.value);
              setResolved(null);
            }}
          >
            {catalog.bases.map((b) => (
              <option key={b.key} value={b.key}>
                {b.title}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          {t("lab.resources")}
          <select className={field} name="resources" defaultValue={start?.resources ?? "M"}>
            {catalog.resources.map((r) => (
              <option key={r.key} value={r.key}>
                {t("lab.resourceLine", { key: r.key, cpus: r.cpus, memory: r.memoryMb })}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          {t("lab.lifecycle")}
          <select className={field} name="lifecycle" defaultValue={start?.lifecycle ?? "session"}>
            {LIFECYCLES.map((l) => (
              <option key={l} value={l}>
                {t(`lab.lifecycles.${l}` as MessageKey)}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          {t("lab.preview")}
          <select className={field} name="preview" value={preview} onChange={(e) => setPreview(e.target.value)}>
            {PREVIEWS.map((p) => (
              <option key={p} value={p}>
                {t(`lab.previews.${p}` as MessageKey)}
              </option>
            ))}
          </select>
        </label>
        {(preview === "web-http" || preview === "web-dev") && (
          <label className="grid gap-1">
            {t("lab.port")}
            <input
              className={`${field} w-24`}
              name="port"
              type="number"
              min={1024}
              max={65535}
              defaultValue={start?.preview.port ?? ""}
            />
          </label>
        )}
      </div>
      {environmentBundles(offered, blocks, setResolved, setBlocks)}
      <fieldset className="space-y-1">
        <legend className="font-medium">{t("lab.tests")}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {TESTS.map((x) => (
            <label key={x} className="flex items-center gap-2">
              <input type="checkbox" name={`test.${x}`} defaultChecked={start?.tests.includes(x)} />
              <span className="font-mono text-xs">{x}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {problem && <Alert text={problem} />}
      {resolved && (
        <p className="text-slate-600">
          {t("lab.resolution", { memory: resolved.memoryMb, places: resolved.places, image: resolved.image })}
        </p>
      )}
      <div>
        <button type="button" className={quiet} onClick={(e) => void check(e.currentTarget.form!)}>
          {t("lab.check")}
        </button>
      </div>
    </div>
  );
}

function environmentBundles(
  offered: { key: string; title: string; kind: string; bases: string[]; conflicts: string[] }[],
  blocks: string[],
  setResolved: Dispatch<SetStateAction<Resolution | null>>,
  setBlocks: Dispatch<SetStateAction<string[]>>,
) {
  return (
    <fieldset className="space-y-1">
      <legend className="font-medium">{t("lab.blocks")}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {offered.map((b) => (
          <label key={b.key} className="flex items-center gap-2">
            <input
              type="checkbox"
              name="block"
              value={b.key}
              checked={blocks.includes(b.key)}
              onChange={(e) => {
                setResolved(null);
                setBlocks(e.target.checked ? [...blocks, b.key] : blocks.filter((k) => k !== b.key));
              }}
            />
            {b.title}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
