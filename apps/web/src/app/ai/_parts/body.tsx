"use client";

/** The AI page's body: the switch, the tabs and what each tab holds. */
import { Dialog } from "@/components/dialog";
import { More, SaveBar } from "@/components/parts";
import { Alert, button, card, heading, Title, useMay } from "@/components/shell";
import { Panel, Tabs, useTab } from "@/components/tabs";
import {
  assignRoutes,
  type Effort,
  FACTORY_PURPOSES,
  factoryPick,
  listPricesByModel,
  MAX_ROUTE_MODELS,
  modelFor,
  type PriceView,
  type Purpose,
  PURPOSE_DEFAULT,
  PURPOSES,
  purposeSource,
  type Routes,
  type SetupView,
  type TaskEfforts,
  taskUse,
} from "@/lib/ai";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { useCallback, useEffect, useState } from "react";
import { TaskGroups } from "../task-groups";
import { UsageCard } from "../usage-card";
import { aiError, type Apply, Done, purposeName, tk } from "./common";
import { Overview } from "./overview";
import { PricesCard } from "./prices";
import { ProviderCard } from "./provider-card";
import { ProviderForm } from "./provider-form";
import { SpeechLanguagesCard } from "./speech-languages";
import { AutoAssign, TaskRow } from "./tasks";
import { ListPrices } from "./price-context";
export { effortName, ListPrices } from "./price-context";

const TABS = ["overview", "providers", "tasks", "speech", "usage"] as const;

/** The switch for the platform's AI; it goes on only with a provider for the default task. */
function AiSwitch({
  enabled,
  hasDefault,
  busy,
  error,
  onSwitch,
}: {
  enabled: boolean;
  hasDefault: boolean;
  busy: boolean;
  error: string | null;
  onSwitch: (on: boolean) => void;
}) {
  return (
    <section className={`${card} space-y-2 px-4 py-4 text-sm`}>
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          className="mt-0.5 size-4"
          checked={enabled}
          disabled={busy || (!enabled && !hasDefault)}
          onChange={(e) => onSwitch(e.target.checked)}
        />
        <span>
          <span className="font-medium">{t("ai.enabled.label")}</span>
          <span className="block text-slate-500">{t("ai.enabled.hint")}</span>
          {!hasDefault && <span className="block text-amber-800">{t("ai.enabled.needsDefault")}</span>}
        </span>
      </label>
      <Alert text={error} />
    </section>
  );
}

/** The providers: adding one, the list prices, and a card per provider. */
function ProvidersTab({
  s,
}: {
  s: {
    ai: SetupView;
    apply: Apply;
    saved: Routes;
    prices: PriceView | null;
    setPrices: (p: PriceView) => void;
    adding: boolean;
    setAdding: (adding: boolean) => void;
    providerNotice: string | null;
    setProviderNotice: (notice: string | null) => void;
  };
}) {
  const { ai, apply, saved, prices, setPrices, adding, setAdding, providerNotice, setProviderNotice } = s;
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={heading}>{t("ai.providers.title")}</h2>
        <button type="button" className={button} onClick={() => (setAdding(true), setProviderNotice(null))}>
          + {t("ai.providers.add")}
        </button>
      </div>
      {!ai.connections.length && <p className="text-sm text-slate-500">{t("ai.providers.none")}</p>}
      <Dialog open={adding} onClose={() => setAdding(false)} title={t("ai.providers.add")} size="lg">
        {adding && (
          <ProviderForm
            apply={apply}
            onDone={(added) => {
              setAdding(false);
              if (added) setProviderNotice(t("ai.providers.added"));
            }}
          />
        )}
      </Dialog>
      <Done text={providerNotice} />
      {ai.connections.length > 0 && <PricesCard prices={prices} onPrices={setPrices} />}
      {ai.connections.map((c) => (
        <ProviderCard
          key={`${c.id}-${c.updatedAt}`}
          apply={apply}
          connection={c}
          routes={saved}
          prices={prices}
          onPrices={setPrices}
        />
      ))}
    </section>
  );
}

export function AiBody() {
  const write = useMay("ai");
  const [tab, setTab] = useTab(TABS);
  const [ai, setAi] = useState<SetupView | null>(null);
  const [prices, setPrices] = useState<PriceView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Routes | null>(null);
  const [effortDraft, setEffortDraft] = useState<TaskEfforts | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [providerNotice, setProviderNotice] = useState<string | null>(null);

  useEffect(() => {
    api<{ ai: SetupView }>("/ai").then(
      (r) => setAi(r.ai),
      (e: unknown) => setLoadError(aiError(e)),
    );
    // The list prices are extra: without them the page still works.
    api<{ prices: PriceView }>("/ai/prices").then(
      (r) => setPrices(r.prices),
      () => setPrices(null),
    );
  }, []);

  const apply: Apply = useCallback(async (fn) => {
    try {
      setAi((await fn()).ai);
      return null;
    } catch (e) {
      return aiError(e);
    }
  }, []);

  if (!ai)
    return (
      <>
        <Title title={t("ai.title")} />
        <Alert text={loadError} />
        {!loadError && <p className="text-sm text-slate-500">{t("ai.loading")}</p>}
      </>
    );
  const byId = new Map(ai.connections.map((c) => [c.id, c]));
  // Only providers that still exist and can serve the task.
  const clean = (source: Routes): Record<Purpose, string[]> =>
    Object.fromEntries(
      PURPOSES.map((p) => [p, (source[p] ?? []).filter((id) => byId.has(id) && modelFor(byId.get(id)!, p))]),
    ) as Record<Purpose, string[]>;
  const saved = clean(ai.routes);
  const savedEfforts = ai.efforts ?? {};
  const routes = draft ? clean(draft) : saved;
  const efforts = effortDraft ?? savedEfforts;
  const changed = Boolean(draft || effortDraft);
  const needsDefault =
    PURPOSES.some((p) => /^(chat|lab)\./.test(p) && routes[p].length) && !routes["chat.default"].length;
  const inheritUses = (purpose: Purpose) => {
    // A factory check keeps to the set-up but leaves out the provider whose work it checks (portal ADR 0420).
    if (FACTORY_PURPOSES.includes(purpose)) {
      const pick = factoryPick(ai.connections, routes, purpose);
      if (!pick) return t("ai.tasks.factoryNone");
      const provider = t("ai.tasks.option", { name: pick.connection.name, model: pick.model.model });
      return pick.left
        ? t("ai.tasks.factoryUses", { provider, left: pick.left.name })
        : t("ai.tasks.inheritUses", { provider });
    }
    const from = PURPOSE_DEFAULT[purpose] && purposeSource(PURPOSE_DEFAULT[purpose]!, (p) => routes[p].length > 0);
    const first = from ? byId.get(routes[from][0]!) : undefined;
    if (!first) return null;
    const m = modelFor(first, purpose);
    return t("ai.tasks.inheritUses", {
      provider: m ? t("ai.tasks.option", { name: first.name, model: m.model.model }) : first.name,
    });
  };

  async function saveRoutes() {
    if (needsDefault) return setError(t("ai.tasks.needsDefault"));
    setBusy(true);
    setNotice(null);
    const failed = await apply(() => api("/ai/routing", undefined, "PUT", { routes, efforts }));
    setBusy(false);
    setError(failed);
    if (!failed) {
      setDraft(null);
      setEffortDraft(null);
      setNotice(t("ai.saved"));
    }
  }
  async function saveEnabled(enabled: boolean) {
    setBusy(true);
    const failed = await apply(() => api("/ai/routing", undefined, "PUT", { enabled, routes: saved }));
    setBusy(false);
    setSwitchError(failed);
  }
  const setEffort = (p: Purpose, e: Effort | null) => {
    const next = { ...efforts };
    if (e) next[p] = e;
    else delete next[p];
    setEffortDraft(next);
  };
  const row = (p: Purpose) => (
    <TaskRow
      key={p}
      purpose={p}
      ids={routes[p]}
      connections={ai.connections}
      inheritUses={inheritUses(p)}
      onChange={(ids) => setDraft({ ...routes, [p]: ids })}
      effort={efforts[p] ?? null}
      use={taskUse(ai.connections, routes, efforts, p)}
      onEffort={(e) => setEffort(p, e)}
    />
  );

  const lists = listPricesByModel(ai.connections, prices);
  return (
    <ListPrices.Provider value={lists}>
      <Title title={t("ai.title")} intro={t("ai.intro")} />
      {!write && <p className="rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700">{t("ai.readOnly")}</p>}
      <fieldset disabled={!write} className="min-w-0 space-y-6">
        <AiSwitch
          enabled={ai.enabled}
          hasDefault={saved["chat.default"].length > 0}
          busy={busy}
          error={switchError}
          onSwitch={(on) => void saveEnabled(on)}
        />

        <Tabs
          tabs={TABS}
          value={tab}
          onPick={setTab}
          label={(k) => tk(`ai.tabs.${k}`)}
          badge={(k) =>
            k === "tasks" && changed ? (
              <span className="size-1.5 rounded-full bg-amber-500" aria-label={t("ai.tasks.unsaved")} />
            ) : null
          }
        />

        {tab === "overview" && (
          <Panel id="overview">
            <Overview setup={ai} routes={saved} efforts={savedEfforts} />
          </Panel>
        )}

        {tab === "providers" && (
          <Panel id="providers">
            <ProvidersTab
              s={{ ai, apply, saved, prices, setPrices, adding, setAdding, providerNotice, setProviderNotice }}
            />
          </Panel>
        )}

        {tab === "tasks" && (
          <Panel id="tasks">
            <section className={`${card} space-y-3 px-4 py-4 text-sm`}>
              <div>
                <h2 className={heading}>{t("ai.tasks.title")}</h2>
                <More text={t("ai.tasks.hint", { max: MAX_ROUTE_MODELS })} />
                <More text={`${t("ai.effort.taskHint")} ${t("ai.effort.hint")}`} />
              </div>
              {!ai.connections.length && <p className="text-amber-800">{t("ai.tasks.noProviders")}</p>}
              <TaskGroups routes={routes} row={row} />
              {needsDefault && <p className="text-amber-800">{t("ai.tasks.needsDefault")}</p>}
              <AutoAssign
                disabled={busy || !ai.connections.length}
                onAssign={(strategy) => {
                  const made = assignRoutes(ai.connections, strategy, routes);
                  setDraft(made.routes);
                  setError(null);
                  setNotice(
                    t("ai.assign.done", {
                      changed: made.changed.length,
                      strategy: tk(`ai.assign.strategies.${strategy}`),
                    }) +
                      (made.empty.length
                        ? ` ${t("ai.assign.empty", { tasks: made.empty.map((p) => purposeName(p)).join(", ") })}`
                        : ""),
                  );
                }}
              />
              <Done text={notice} />
            </section>
            {/* The draft of every task, saved together; the bar stays in sight while something is changed. */}
            <SaveBar
              changed={changed}
              busy={busy}
              onSave={() => void saveRoutes()}
              onDiscard={() => (setDraft(null), setEffortDraft(null), setError(null))}
              error={<Alert text={error} />}
            />
          </Panel>
        )}

        {tab === "speech" && (
          <Panel id="speech">
            <SpeechLanguagesCard setup={ai} />
          </Panel>
        )}
      </fieldset>
      {tab === "usage" && (
        <Panel id="usage">
          {ai.connections.length > 0 ? (
            <UsageCard connections={ai.connections} />
          ) : (
            <p className="text-sm text-slate-500">{t("ai.providers.none")}</p>
          )}
        </Panel>
      )}
    </ListPrices.Provider>
  );
}
