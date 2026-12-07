"use client";

/** The legal texts page: one folded document each; its own texts, their dialogs and the helpers sit beside it. */
import { useState } from "react";
import { Fold } from "@/components/fold";
import { Alert, button, field, quiet, Shell, Title, useMay, useData } from "@/components/shell";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { Fetched } from "./fetched";
import {
  KEYS,
  LANGUAGES,
  languageLabel,
  summary,
  type Act,
  type Key,
  type LegalView,
  type Outcome,
  type Reload,
  type Setting,
} from "./model";
import { OwnTexts } from "./own-texts";

const load = () => api<LegalView>("/legal");

/**
 * The platform's legal documents (the portal's ADR 0280): per document its source, Termly (synced
 * once a day or kept as last fetched) or the operator's own text in Markdown per language. One folded
 * part per document with its source, languages and last fetch; a text is written in a pop-up.
 */
export default function LegalPage() {
  return (
    <Shell>
      <LegalBody />
    </Shell>
  );
}

function LegalBody() {
  const { data, error, busy, act, reload } = useData(load);
  const write = useMay("legal");
  const [outcome, setOutcome] = useState<Outcome[] | null>(null);
  // Which documents are open, so one stays open when saving its source draws it anew.
  const [opened, setOpened] = useState<ReadonlySet<Key>>(new Set());
  const termlyKeys = data ? KEYS.filter((k) => data.documents[k]?.source === "termly") : [];

  return (
    <>
      <Title
        title={t("legal.title")}
        intro={t("legal.intro")}
        actions={
          data &&
          write &&
          termlyKeys.length > 0 && (
            <>
              {outcome && (
                <span className="text-sm text-slate-600">
                  {t("legal.fetch.done", {
                    ok: String(outcome.filter((o) => o.ok).length),
                    all: String(outcome.length),
                    changed: String(outcome.filter((o) => o.changed).length),
                  })}
                </span>
              )}
              <button
                type="button"
                className={quiet}
                disabled={busy}
                onClick={() =>
                  void act(() => api<LegalView>("/legal/fetch", {})).then((r) => setOutcome(r?.outcome ?? null))
                }
              >
                {t("legal.fetch.now")}
              </button>
            </>
          )
        }
      />
      <Alert text={error} />
      {data && (
        <div className="space-y-2">
          {KEYS.map((k) => (
            <Document
              key={`${k}:${JSON.stringify(data.documents[k] ?? null)}`}
              doc={k}
              data={data}
              busy={busy}
              write={write}
              act={act}
              reload={reload}
              open={opened.has(k)}
              onToggle={(o) =>
                setOpened((s) => {
                  const n = new Set(s);
                  if (o) n.add(k);
                  else n.delete(k);
                  return n;
                })
              }
            />
          ))}
        </div>
      )}
    </>
  );
}

/** One document, folded: its source, and the source's settings and texts. */
function Document({
  doc,
  data,
  busy,
  write,
  act,
  reload,
  open,
  onToggle,
}: {
  doc: Key;
  data: LegalView;
  busy: boolean;
  write: boolean;
  act: Act;
  reload: Reload;
  open: boolean;
  onToggle: (open: boolean) => void;
}) {
  const setting = data.documents[doc];
  const [source, setSource] = useState<"none" | "termly" | "own">(setting?.source ?? "none");
  const [termlyId, setTermlyId] = useState(setting?.termlyId ?? "");
  const [sync, setSync] = useState(setting?.sync ?? true);
  const [defaultLanguage, setDefaultLanguage] = useState(
    setting?.defaultLanguage ?? (doc === "withdrawal" ? "de" : "en"),
  );
  const changed = differs(setting, { source, termlyId, sync, defaultLanguage });
  const { meta, tone } = summary(doc, data);

  const save = () =>
    void act(() =>
      api<LegalView>("/legal", undefined, "PUT", {
        documents: { [doc]: settingOf({ source, termlyId, sync, defaultLanguage }) },
      }),
    );

  return (
    <Fold
      card
      id={doc}
      title={t(`legal.keys.${doc}` as MessageKey)}
      meta={meta}
      tone={tone}
      open={open}
      onToggle={onToggle}
      aside={
        changed ? (
          <span className="rounded-full bg-amber-100 px-2 text-xs font-medium text-amber-800">{t("ui.unsaved")}</span>
        ) : undefined
      }
    >
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2">
          <span className="text-slate-500">{t("legal.source.label")}</span>
          <select
            className={field}
            value={source}
            disabled={!write}
            onChange={(e) => setSource(e.target.value as typeof source)}
          >
            <option value="none">{t("legal.source.none")}</option>
            <option value="termly">{t("legal.source.termly")}</option>
            <option value="own">{t("legal.source.own")}</option>
          </select>
        </label>
        {write && changed && (
          <button
            type="button"
            className={button}
            disabled={busy || (source === "termly" && !termlyId.trim())}
            onClick={save}
          >
            {t("legal.save")}
          </button>
        )}
      </div>

      {source === "none" && <NoSourceNote doc={doc} />}

      {source === "termly" && (
        <TermlySettings
          doc={doc}
          data={data}
          write={write}
          busy={busy}
          changed={changed}
          act={act}
          termlyId={termlyId}
          setTermlyId={setTermlyId}
          sync={sync}
          setSync={setSync}
        />
      )}

      {source === "own" && (
        <OwnSettings
          doc={doc}
          data={data}
          write={write}
          busy={busy}
          act={act}
          reload={reload}
          defaultLanguage={defaultLanguage}
          setDefaultLanguage={setDefaultLanguage}
        />
      )}
    </Fold>
  );
}

/** A document's source settings as the form holds them. */
interface Draft {
  source: "none" | "termly" | "own";
  termlyId: string;
  sync: boolean;
  defaultLanguage: string;
}

/** Whether the form differs from the saved setting: the source, or the chosen source's own settings. */
function differs(setting: Setting | undefined, f: Draft): boolean {
  return (
    f.source !== (setting?.source ?? "none") ||
    (f.source === "termly" && (f.termlyId.trim() !== (setting?.termlyId ?? "") || f.sync !== setting?.sync)) ||
    (f.source === "own" && f.defaultLanguage !== setting?.defaultLanguage)
  );
}

/** The setting to save for a document: none, Termly with its id and sync, or the own text's default language. */
function settingOf(f: Draft) {
  return f.source === "none"
    ? null
    : f.source === "termly"
      ? { source: f.source, termlyId: f.termlyId.trim(), sync: f.sync }
      : { source: f.source, defaultLanguage: f.defaultLanguage };
}

/** Without a source: the withdrawal form's note, or that the imprint and privacy notice are required. */
function NoSourceNote({ doc }: { doc: Key }) {
  return (
    <>
      {doc === "withdrawal" && <p className="text-slate-500">{t("legal.source.noneWithdrawal")}</p>}
      {(doc === "imprint" || doc === "privacy") && <p className="text-amber-700">{t("legal.source.required")}</p>}
    </>
  );
}

/** Termly as the source: the document's id, the daily sync, the last fetch and fetching now. */
function TermlySettings({
  doc,
  data,
  write,
  busy,
  changed,
  act,
  termlyId,
  setTermlyId,
  sync,
  setSync,
}: {
  doc: Key;
  data: LegalView;
  write: boolean;
  busy: boolean;
  changed: boolean;
  act: Act;
  termlyId: string;
  setTermlyId: (v: string) => void;
  sync: boolean;
  setSync: (v: boolean) => void;
}) {
  return (
    <div className="space-y-2">
      <input
        className={`${field} w-full font-mono`}
        value={termlyId}
        onChange={(e) => setTermlyId(e.target.value)}
        placeholder={t("legal.placeholder")}
        disabled={!write}
      />
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={sync} disabled={!write} onChange={(e) => setSync(e.target.checked)} />
        <span>{t("legal.termly.sync")}</span>
      </label>
      {!sync && <p className="text-xs text-slate-500">{t("legal.termly.syncOff")}</p>}
      {data.documents[doc]?.source === "termly" && <Fetched status={data.status[doc]} />}
      {write && data.documents[doc]?.source === "termly" && !changed && (
        <button
          type="button"
          className={quiet}
          disabled={busy}
          onClick={() => void act(() => api("/legal/fetch", { keys: [doc] }))}
        >
          {t("legal.termly.fetch")}
        </button>
      )}
    </div>
  );
}

/** The operator's own text as the source: the default language and the texts per language. */
function OwnSettings({
  doc,
  data,
  write,
  busy,
  act,
  reload,
  defaultLanguage,
  setDefaultLanguage,
}: {
  doc: Key;
  data: LegalView;
  write: boolean;
  busy: boolean;
  act: Act;
  reload: Reload;
  defaultLanguage: string;
  setDefaultLanguage: (v: string) => void;
}) {
  return (
    <div className="space-y-3">
      <label className="flex flex-wrap items-center gap-2">
        <span className="text-slate-500">{t("legal.own.defaultLanguage")}</span>
        <select
          className={field}
          value={defaultLanguage}
          disabled={!write}
          onChange={(e) => setDefaultLanguage(e.target.value)}
        >
          {[...new Set([...LANGUAGES, defaultLanguage, ...(data.texts[doc] ?? []).map((x) => x.language)])].map((l) => (
            <option key={l} value={l}>
              {languageLabel(l)}
            </option>
          ))}
        </select>
      </label>
      <OwnTexts
        doc={doc}
        rows={data.texts[doc] ?? []}
        deepl={data.deepl}
        busy={busy}
        write={write}
        act={act}
        reload={reload}
      />
    </div>
  );
}
