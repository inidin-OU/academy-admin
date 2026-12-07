"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Connections } from "@/components/site-assistant/connections";
import { Knowledge } from "@/components/site-assistant/knowledge";
import { Models } from "@/components/site-assistant/models";
import { Spend } from "@/components/site-assistant/spend";
import { apiError, Badge, tk, useRun } from "@/components/site-assistant/shared";
import { Trials } from "@/components/site-assistant/trials";
import { Alert, button, card, field, quiet, Shell, Title, useMay, when } from "@/components/shell";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import {
  draftOf,
  settingsOf,
  type Draft,
  type KnowledgeView,
  type ModelsView,
  type SiteAssistantView,
  type Task,
  type DraftEntry,
} from "@/lib/site-assistant";

const TABS = ["overview", "knowledge", "models", "connections", "test"] as const;
type TabKey = (typeof TABS)[number];

/**
 * AI → Website assistant: the marketing site's assistant in five tabs (no
 * waterfall): an overview with the switch, voice and budget; what it answers from (its own sources,
 * links, memory); the models per task; the provider accounts; and test questions. Written into the
 * site's own tables; the site reads them every 30 seconds. Keys are sealed to the site and shown
 * only by their start and end.
 */
export default function WebsiteAssistantPage() {
  return (
    <Shell>
      <Body />
    </Shell>
  );
}

function Body() {
  const write = useMay("siteAssistant");
  const [tab, setTab] = useTab(TABS);
  const [view, setView] = useState<SiteAssistantView | null>(null);
  const [knowledge, setKnowledge] = useState<KnowledgeView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [models, setModels] = useState<ModelsView | null>(null);
  const reload = useCallback(() => {
    api<SiteAssistantView>("/site-assistant").then(
      (v) => {
        setView(v);
        setDraft(draftOf(v));
      },
      (e: unknown) => setLoadError(apiError(e)),
    );
    api<KnowledgeView>("/site-assistant/knowledge").then(setKnowledge, () => setKnowledge({ available: false }));
    // Without the list the model is typed in, as before.
    api<ModelsView>("/site-assistant/models").then(setModels, () => setModels(null));
  }, []);
  useEffect(() => {
    reload();
  }, [reload]);
  // A saved view: the draft follows it, unsaved edits of the other tab are kept only when nothing was saved.
  const onView = (v: SiteAssistantView) => {
    setView(v);
    setDraft(draftOf(v));
  };
  const changed = useMemo(
    () => !!view && !!draft && JSON.stringify(draft) !== JSON.stringify(draftOf(view)),
    [view, draft],
  );

  if (!view || !draft)
    return (
      <>
        <Title title={t("siteAssistant.title")} />
        <Alert text={loadError} />
      </>
    );
  if (!view.available) {
    return (
      <>
        <Title title={t("siteAssistant.title")} intro={t("siteAssistant.intro")} />
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{t("siteAssistant.unavailable")}</p>
      </>
    );
  }
  const unsaved = (k: TabKey) =>
    changed && (k === "overview" || k === "models") ? (
      <span aria-label={t("siteAssistant.unsaved")} className="size-2 rounded-full bg-amber-500" />
    ) : null;
  return (
    <>
      <Title title={t("siteAssistant.title")} intro={t("siteAssistant.intro")} />
      {!write && <p className="text-sm text-slate-600">{t("siteAssistant.readOnly")}</p>}
      <Tabs tabs={TABS} value={tab} onPick={setTab} label={(k) => tk(`siteAssistant.tabs.${k}`)} badge={unsaved} />
      <Panel id={tab}>
        {tab === "overview" && (
          <Overview
            view={view}
            knowledge={knowledge}
            draft={draft}
            setDraft={setDraft}
            write={write}
            changed={changed}
            onView={onView}
            go={setTab}
          />
        )}
        {tab === "knowledge" &&
          (knowledge ? (
            <Knowledge view={knowledge} write={write} onView={setKnowledge} />
          ) : (
            <p className="text-sm text-slate-500">…</p>
          ))}
        {tab === "models" && (
          <SettingsForm view={view} draft={draft} write={write} changed={changed} onView={onView}>
            <Models
              draft={draft}
              connections={view.connections}
              models={models}
              write={write}
              onTask={(task: Task, list: DraftEntry[]) =>
                setDraft((d) => d && { ...d, tasks: { ...d.tasks, [task]: list } })
              }
            />
          </SettingsForm>
        )}
        {tab === "connections" && <Connections view={view} write={write} onView={setView} />}
        {tab === "test" && <Trials write={write} />}
      </Panel>
    </>
  );
}

/** The settings' save, for the overview and the models: the whole draft at once, as the API takes it. */
function SettingsForm({
  view,
  draft,
  write,
  changed,
  onView,
  children,
}: {
  view: SiteAssistantView;
  draft: Draft;
  write: boolean;
  changed: boolean;
  onView: (v: SiteAssistantView) => void;
  children: ReactNode;
}) {
  const { busy, error, run } = useRun(onView);
  const [saved, setSaved] = useState(false);
  const vendors = new Map(view.connections.map((c) => [c.name, c.vendor] as const));
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaved(false);
    void run(() => api("/site-assistant/settings", undefined, "PUT", settingsOf(draft, vendors))).then(setSaved);
  }
  return (
    <form onSubmit={save} className="space-y-3">
      {children}
      {write && (
        <div className="sticky bottom-0 flex flex-wrap items-center gap-3 border-t border-slate-200 bg-white/90 py-3 backdrop-blur">
          <button className={button} disabled={busy || !changed}>
            {busy ? t("siteAssistant.saving") : t("siteAssistant.save")}
          </button>
          {changed && <span className="text-sm text-amber-800">{t("siteAssistant.unsavedHint")}</span>}
          {saved && !error && !changed && (
            <p role="status" className="text-sm text-emerald-700">
              {t("siteAssistant.saved")}
            </p>
          )}
        </div>
      )}
      <Alert text={error} />
    </form>
  );
}

function Row({ label, children, action }: { label: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
      <span className="w-44 shrink-0 text-slate-500">{label}</span>
      <span className="min-w-0 flex-1">{children}</span>
      {action}
    </div>
  );
}

function Overview({
  view,
  knowledge,
  draft,
  setDraft,
  write,
  changed,
  onView,
  go,
}: {
  view: SiteAssistantView;
  knowledge: KnowledgeView | null;
  draft: Draft;
  setDraft: (d: Draft) => void;
  write: boolean;
  changed: boolean;
  onView: (v: SiteAssistantView) => void;
  go: (k: TabKey) => void;
}) {
  const chat = draft.tasks.chat;
  const k = knowledge?.available ? knowledge : null;
  const open = (to: TabKey) => (
    <button type="button" className={quiet} onClick={() => go(to)}>
      {t("siteAssistant.overview.open")}
    </button>
  );
  return (
    <SettingsForm view={view} draft={draft} write={write} changed={changed} onView={onView}>
      <section className={`${card} divide-y divide-slate-100 px-4 py-2 text-sm`}>
        <Row label={t("siteAssistant.settings.enabled")}>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={draft.enabled}
              disabled={!write}
              onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
            />
            <Badge tone={draft.enabled ? "green" : "slate"}>
              {draft.enabled ? t("siteAssistant.knowledge.on") : t("siteAssistant.knowledge.off")}
            </Badge>
            <span className="text-xs text-slate-500">{t("siteAssistant.settings.enabledHint")}</span>
          </label>
        </Row>
        <Row label={t("siteAssistant.settings.voice")}>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={draft.voice}
              disabled={!write}
              onChange={(e) => setDraft({ ...draft, voice: e.target.checked })}
            />
            <span className="text-xs text-slate-500">{t("siteAssistant.settings.voiceHint")}</span>
          </label>
        </Row>
        <Row label={t("siteAssistant.settings.budget")}>
          <span className="flex flex-wrap items-center gap-2">
            <input
              className={`${field} w-28`}
              type="number"
              min={0}
              max={100000}
              step="0.01"
              required
              value={draft.budgetEuro}
              disabled={!write}
              onChange={(e) => setDraft({ ...draft, budgetEuro: e.target.value })}
            />
            <span className="text-xs text-slate-500">{t("siteAssistant.settings.budgetHint")}</span>
          </span>
        </Row>
      </section>

      <Spend budgetCents={view.settings?.dailyBudgetCents ?? 0} />

      <section className={`${card} divide-y divide-slate-100 px-4 py-2 text-sm`}>
        <Row label={t("siteAssistant.tabs.knowledge")} action={open("knowledge")}>
          {k ? (
            t("siteAssistant.overview.knowledge", {
              on: (k.builtin ?? []).filter((b) => b.enabled).length,
              links: (k.links ?? []).length,
              memory: (k.memory ?? []).length,
              pinned: (k.memory ?? []).filter((m) => m.pinned).length,
            })
          ) : (
            <span className="text-amber-800">{t("siteAssistant.knowledge.unavailable")}</span>
          )}
        </Row>
        <Row label={t("siteAssistant.tasks.chat.title")} action={open("models")}>
          {chat.length ? (
            chat.map((e, i) => `${i + 1}. ${e.connection} · ${e.model}`).join("   ")
          ) : (
            <span className="text-amber-800">{t("siteAssistant.tasks.chat.none")}</span>
          )}
        </Row>
        <Row label={t("siteAssistant.connections.title")} action={open("connections")}>
          {view.connections.length ? (
            view.connections.map((c) => c.name).join(", ")
          ) : (
            <span className="text-amber-800">{t("siteAssistant.connections.none")}</span>
          )}
        </Row>
        <Row label={t("siteAssistant.sealKey")}>
          {view.sealKey ? (
            <span className="font-mono">{view.sealKey.fingerprint}</span>
          ) : (
            <span className="text-amber-800">{t("siteAssistant.noSealKey")}</span>
          )}
        </Row>
        <Row label={t("siteAssistant.lastSaved")}>
          {view.settings
            ? t("siteAssistant.savedBy", { name: view.settings.updatedBy ?? "—", date: when(view.settings.updatedAt) })
            : t("siteAssistant.neverSaved")}
        </Row>
      </section>

      {view.problems.length > 0 && (
        <div className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <p className="font-medium">{t("siteAssistant.problems")}</p>
          <ul className="list-disc pl-5">
            {view.problems.map((p) => (
              <li key={p} className="break-words">
                {p}
              </li>
            ))}
          </ul>
        </div>
      )}
    </SettingsForm>
  );
}
