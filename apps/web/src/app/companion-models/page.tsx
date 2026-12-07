"use client";

/** Operations → Learning app models: the page with its tabs, one row per model and the dialog to add or edit one. */
import { useEffect, useState } from "react";
import { FormDialog, useConfirm } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { Count, ListToolbar, matches } from "@/components/parts";
import { Alert, danger, field, quiet, Shell, Title, useMay, useData } from "@/components/shell";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { DetailsFields, FileFields } from "./fields";
import { Keys } from "./keys";
import { day, FILE_FIELDS, count, hint, label, size, type Form, type Model, type View } from "./model";

const load = () => api<View>("/companion-models");
const TABS = ["models", "keys"] as const;

/**
 * Operations → Learning app models (the portal's ADR 0378): the local models the learning app may run.
 * The portal fetches each file from its source itself, checks its size and SHA-256 and serves it to
 * signed-in people only; the app gets a signed list of the listed models whose file is there. While a
 * file is on its way the page reads again every few seconds. Models and signing keys as tabs; a model
 * is one row that opens to its details, and is added or edited in a pop-up.
 */
export default function CompanionModelsPage() {
  return (
    <Shell>
      <Body />
    </Shell>
  );
}

function Body() {
  const { data, error, busy, act, reload } = useData(load);
  const write = useMay("companionModels");
  const [tab, setTab] = useTab(TABS);
  const ask = useConfirm();
  /** The model being edited, "new" for a new one, null while none is open. */
  const [open, setOpen] = useState<Model | "new" | null>(null);
  const [refetchNotice, setRefetchNotice] = useState(false);
  const [filter, setFilter] = useState("");
  const moving = !!data?.models.some((m) => m.state === "pending" || m.state === "fetching");
  const shown = data?.models.filter((m) => matches(filter, m.displayName, m.id, m.provider, m.family, m.fileName));

  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void reload();
    }, 4000);
    return () => clearInterval(timer);
  }, [moving, reload]);

  async function save(body: object) {
    const r =
      open === "new"
        ? await api<View>("/companion-models", body)
        : await api<View & { refetch: boolean }>(`/companion-models/${(open as Model).id}`, undefined, "PUT", body);
    await reload();
    setRefetchNotice("refetch" in r && !!r.refetch);
  }
  async function remove(m: Model) {
    if (
      !(await ask.confirm({
        title: t("companionModels.delete"),
        body: t("companionModels.deleteConfirm", { name: m.displayName }),
        danger: true,
      }))
    )
      return;
    void act(() => api<View>(`/companion-models/${m.id}`, undefined, "DELETE"));
  }

  return (
    <>
      <Title
        title={t("companionModels.title")}
        intro={t("companionModels.intro")}
        meta={data && t("companionModels.version", { version: data.version })}
      />
      <Alert text={error} />
      {ask.element}
      {refetchNotice && (
        <div
          role="status"
          className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          <p className="max-w-3xl">{t("companionModels.refetchNotice")}</p>
          <button type="button" className="text-amber-800 underline" onClick={() => setRefetchNotice(false)}>
            {t("companionModels.dismiss")}
          </button>
        </div>
      )}
      <Tabs
        tabs={TABS}
        value={tab}
        onPick={setTab}
        label={(k) => t(`companionModels.tabs.${k}`)}
        badge={(k) => (data ? <Count n={k === "models" ? data.models.length : data.keys.length} /> : null)}
      />

      {tab === "models" && data && (
        <Panel id="models">
          {!write && <p className="text-sm text-slate-600">{t("companionModels.readOnly")}</p>}
          <ListToolbar
            search={{ value: filter, onChange: setFilter }}
            count={shown?.length}
            add={write && { label: t("companionModels.add"), onClick: () => setOpen("new") }}
          />
          {!data.models.length && <p className="text-sm text-slate-500">{t("companionModels.none")}</p>}
          <div className="space-y-2">
            {shown?.map((m) => (
              <Row
                key={m.id}
                m={m}
                write={write}
                busy={busy}
                onEdit={() => setOpen(m)}
                onDelete={() => void remove(m)}
                onListed={(listed) => void act(() => api<View>(`/companion-models/${m.id}/listed`, { listed }))}
                onRefetch={() => void act(() => api<View>(`/companion-models/${m.id}/refetch`, {}))}
              />
            ))}
          </div>
        </Panel>
      )}
      {tab === "keys" && data && (
        <Panel id="keys">
          <Keys keys={data.keys} />
        </Panel>
      )}
      {open !== null && (
        <ModelDialog
          key={open === "new" ? "new" : open.id}
          model={open === "new" ? null : open}
          onClose={() => setOpen(null)}
          onSave={save}
        />
      )}
    </>
  );
}

const STATE_CHIP: Record<Model["state"], string> = {
  pending: "bg-slate-100 text-slate-700",
  fetching: "bg-sky-50 text-sky-800",
  ready: "bg-emerald-50 text-emerald-800",
  failed: "bg-red-50 text-red-700",
};

/** One model as one line (name, maker, licence, size, its state); it opens to the ids, the file, the links and the details. */
function Row({
  m,
  write,
  busy,
  onEdit,
  onDelete,
  onListed,
  onRefetch,
}: {
  m: Model;
  write: boolean;
  busy: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onListed: (listed: boolean) => void;
  onRefetch: () => void;
}) {
  const chip = "rounded-full px-2 py-0.5 text-xs font-medium";
  const share = m.sizeBytes ? Math.min(100, Math.round((m.fetchedBytes / m.sizeBytes) * 100)) : 0;
  return (
    <Fold
      id={m.id}
      card
      tone={m.state === "failed" ? "danger" : "default"}
      title={m.displayName}
      meta={
        <>
          {m.provider} · {m.licenseSpdx} · {size(m.sizeBytes)}
          {m.state === "fetching" && (
            <span className="block max-w-md pt-1">
              <span
                className="block h-2 overflow-hidden rounded-full bg-slate-100"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={share}
              >
                <span className="block h-full bg-sky-500 transition-all" style={{ width: `${share}%` }} />
              </span>
              <span className="block pt-0.5">
                {t("companionModels.progress", { done: size(m.fetchedBytes), total: size(m.sizeBytes), share })}
              </span>
            </span>
          )}
        </>
      }
      aside={modelBadges(chip, m)}
    >
      <p className="font-mono text-xs break-all text-slate-600">
        {m.id} · {m.fileName} · {size(m.sizeBytes)}
      </p>
      <p className="text-xs text-slate-500">
        {t("companionModels.family", { family: m.family })} · {t("companionModels.minRam", { mb: m.minRamMb })}
        {m.modelCardUrl && (
          <>
            {" "}
            ·{" "}
            <a href={m.modelCardUrl} target="_blank" rel="noopener noreferrer" className="underline">
              {t("companionModels.modelCard")}
            </a>
          </>
        )}
        {" · "}
        <a href={m.licenseUrl} target="_blank" rel="noopener noreferrer" className="underline">
          {t("companionModels.licence")}
        </a>
      </p>
      {m.state === "ready" && m.fetchedAt && (
        <p className="text-xs text-slate-500">{t("companionModels.fetchedAt", { when: day(m.fetchedAt) })}</p>
      )}
      {m.state === "failed" && m.error && (
        <p className="text-xs text-red-700">{t("companionModels.failedWith", { error: m.error })}</p>
      )}
      {m.version || m.quantization || m.capabilities.length > 0 || m.summaryDe || m.summaryEn ? (
        modelProvenance(m)
      ) : (
        <p className="text-xs text-amber-800">{t("companionModels.noDetails")}</p>
      )}
      {write && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={quiet} disabled={busy} onClick={() => onListed(!m.listed)}>
            {m.listed ? t("companionModels.hide") : t("companionModels.list")}
          </button>
          {m.state === "failed" && (
            <button type="button" className={quiet} disabled={busy} onClick={onRefetch}>
              {t("companionModels.refetch")}
            </button>
          )}
          <button type="button" className={quiet} disabled={busy} onClick={onEdit}>
            {t("companionModels.edit")}
          </button>
          <button type="button" className={`${danger} ml-auto`} disabled={busy} onClick={onDelete}>
            {t("companionModels.delete")}
          </button>
        </div>
      )}
    </Fold>
  );
}

function modelFileDraft(m: Model | null) {
  return {
    minRamMb: m ? String(m.minRamMb) : "",
    fileName: m?.fileName ?? "",
    sizeBytes: m ? String(m.sizeBytes) : "",
    sha256: m?.sha256 ?? "",
    sourceUrl: m?.sourceUrl ?? "",
    version: m?.version ?? "",
  } satisfies Partial<Form>;
}

function modelDetailsDraft(m: Model | null) {
  return {
    parameterCount: m?.parameterCount ? String(m.parameterCount) : "",
    quantization: m?.quantization ?? "",
    contextTokens: m?.contextTokens ? String(m.contextTokens) : "",
    languages: (m?.languages ?? []).join(", "),
    capabilities: m?.capabilities ?? [],
    summaryDe: m?.summaryDe ?? "",
    summaryEn: m?.summaryEn ?? "",
    releasedOn: m?.releasedOn ?? "",
  } satisfies Partial<Form>;
}

const formOf = (m: Model | null): Form => ({
  id: m?.id ?? "",
  displayName: m?.displayName ?? "",
  family: m?.family ?? "",
  format: m?.format ?? "gguf",
  provider: m?.provider ?? "",
  licenseSpdx: m?.licenseSpdx ?? "",
  licenseUrl: m?.licenseUrl ?? "",
  modelCardUrl: m?.modelCardUrl ?? "",
  ...modelFileDraft(m),
  ...modelDetailsDraft(m),
});
function modelProvenance(m: Model) {
  return (
    <p className="text-xs text-slate-500">
      {[
        m.version && t("companionModels.detailVersion", { version: m.version }),
        m.quantization,
        m.capabilities.length
          ? m.capabilities.map((c) => t(`companionModels.capabilities.${c}` as MessageKey)).join(", ")
          : null,
        m.languages.length ? m.languages.join(" ") : null,
      ]
        .filter(Boolean)
        .join(" · ")}
    </p>
  );
}

function modelBadges(chip: string, m: Model) {
  return (
    <>
      <span className={`${chip} ${STATE_CHIP[m.state]}`}>{t(`companionModels.states.${m.state}` as MessageKey)}</span>
      <span className={`${chip} ${m.listed ? "bg-teal-50 text-teal-800" : "bg-slate-100 text-slate-700"}`}>
        {m.listed
          ? m.state === "ready"
            ? t("companionModels.listedLive")
            : t("companionModels.listedWaiting")
          : t("companionModels.hidden")}
      </span>
    </>
  );
}

/** Adding or editing a model, in a pop-up: the basics, the file and the details as its three parts. */
function ModelDialog({
  model,
  onClose,
  onSave,
}: {
  model: Model | null;
  onClose: () => void;
  onSave: (body: object) => Promise<void>;
}) {
  const [f, setF] = useState<Form>(() => formOf(model));
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const ask = useConfirm();
  const start = formOf(model);
  const fileChanged = !!model && FILE_FIELDS.some((k) => f[k].trim() !== start[k]);

  async function submit() {
    if (
      fileChanged &&
      !(await ask.confirm({
        title: t("companionModels.fileTitle"),
        body: t("companionModels.fileChangeConfirm"),
        confirmLabel: t("companionModels.save"),
      }))
    )
      return false;
    await onSave({
      ...(model ? {} : { id: f.id.trim() }),
      displayName: f.displayName,
      family: f.family.trim(),
      format: f.format,
      provider: f.provider,
      licenseSpdx: f.licenseSpdx.trim(),
      licenseUrl: f.licenseUrl.trim(),
      modelCardUrl: f.modelCardUrl.trim() || null,
      minRamMb: Number(f.minRamMb),
      fileName: f.fileName.trim(),
      sizeBytes: Number(f.sizeBytes),
      sha256: f.sha256.trim().toLowerCase(),
      sourceUrl: f.sourceUrl.trim(),
      version: f.version.trim() || null,
      parameterCount: count(f.parameterCount),
      quantization: f.quantization.trim() || null,
      contextTokens: count(f.contextTokens),
      languages: f.languages
        .split(/[\s,;]+/)
        .map((l) => l.trim())
        .filter(Boolean),
      capabilities: f.capabilities,
      summaryDe: f.summaryDe.trim() || null,
      summaryEn: f.summaryEn.trim() || null,
      releasedOn: f.releasedOn || null,
    });
  }

  const text = (k: keyof Form, props: Record<string, unknown> = {}, wide = false, hintKey?: MessageKey) => (
    <label className={`${label} ${wide ? "sm:col-span-2" : ""}`}>
      {t(`companionModels.fields.${k}` as MessageKey)}
      <input className={field} required value={f[k]} onChange={(e) => set(k, e.target.value)} {...props} />
      {hintKey && <span className={hint}>{t(hintKey)}</span>}
    </label>
  );
  return (
    <>
      {ask.element}
      <FormDialog
        open
        onClose={onClose}
        size="lg"
        title={model ? t("companionModels.editTitle", { name: model.displayName }) : t("companionModels.addTitle")}
        submitLabel={t("companionModels.save")}
        onSubmit={submit}
      >
        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {text(
              "id",
              {
                maxLength: 80,
                pattern: "[a-z0-9][a-z0-9._\\-]{0,79}",
                readOnly: !!model,
                className: `${field} font-mono ${model ? "bg-slate-50 text-slate-500" : ""}`,
              },
              false,
              model ? "companionModels.hints.idFixed" : "companionModels.hints.id",
            )}
            {text("displayName", { maxLength: 120 })}
            {text(
              "family",
              { maxLength: 60, pattern: "[a-z0-9][a-z0-9._\\-]{0,59}", className: `${field} font-mono` },
              false,
              "companionModels.hints.family",
            )}
            <label className={label}>
              {t("companionModels.fields.format")}
              <select className={field} value={f.format} onChange={(e) => set("format", e.target.value)}>
                <option value="gguf">GGUF (llama.cpp)</option>
                <option value="litertlm">LiteRT-LM</option>
              </select>
              <span className={hint}>{t("companionModels.hints.format")}</span>
            </label>
            {text("provider", { maxLength: 120 }, false, "companionModels.hints.provider")}
            {text(
              "licenseSpdx",
              { maxLength: 60, pattern: "[A-Za-z0-9.+\\-]{1,60}" },
              false,
              "companionModels.hints.licenseSpdx",
            )}
            {text("licenseUrl", { type: "url", maxLength: 500, pattern: "https://.+", placeholder: "https://" })}
            <label className={label}>
              {t("companionModels.fields.modelCardUrl")}
              <input
                className={field}
                type="url"
                maxLength={500}
                pattern="https://.+"
                placeholder="https://"
                value={f.modelCardUrl}
                onChange={(e) => set("modelCardUrl", e.target.value)}
              />
              <span className={hint}>{t("companionModels.hints.modelCardUrl")}</span>
            </label>
            {text(
              "minRamMb",
              { type: "number", min: 512, max: 65536, step: 1 },
              false,
              "companionModels.hints.minRamMb",
            )}
          </div>

          <FileFields f={f} text={text} fileChanged={fileChanged} />

          <DetailsFields f={f} set={set} />
        </div>
      </FormDialog>
    </>
  );
}
