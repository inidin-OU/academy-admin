"use client";

/** Displays the provider's models, pricing status and editable connection settings. */
import { Dialog, useConfirm } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { Alert, quiet, when } from "@/components/shell";
import {
  type AiVendor,
  type ConnectionView,
  type Purpose,
  isText,
  MODEL_ROLES,
  type ModelRole,
  money,
  PLATFORM_EFFORT,
  type PriceView,
  PURPOSES,
  roleKind,
  type Routes,
  type SetupView,
  speechOnly,
  takesEffort,
  vendorOffers,
} from "@/lib/ai";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { useState } from "react";
import { effortName } from "./price-context";
import { type Apply, Done, purposeName, roleName, vendorName } from "./common";
import { ListPriceLine, ListPriceNote } from "./prices";
import { ProviderForm } from "./provider-form";
export { STATUS_TONE } from "./price-status";

type Model = ConnectionView["models"][ModelRole];

/** A text model's effort, or that the vendor takes none. */
function ModelEffort({ m, r, vendor }: { m: Model; r: ModelRole; vendor: AiVendor }) {
  return (
    <>
      {m && isText(r) && (
        <span
          className={`ml-2 rounded px-1.5 py-0.5 text-xs ${takesEffort(vendor) ? "bg-slate-100 text-slate-700" : "text-slate-400"}`}
        >
          {takesEffort(vendor)
            ? m.effort
              ? t("ai.effort.shown", { level: effortName(m.effort) })
              : t("ai.effort.shownDefault", { level: effortName(PLATFORM_EFFORT) })
            : t("ai.effort.notUsed", { vendor: vendorName(vendor) })}
        </span>
      )}
    </>
  );
}

/** A speech model's voice: the chosen one, else the vendor's standard voice. */
function ModelVoice({ m, r, vendor }: { m: Model; r: ModelRole; vendor: AiVendor }) {
  return (
    <>
      {m?.voice && <span className="ml-2 text-xs text-slate-500">{t("ai.providers.voiceIs", { voice: m.voice })}</span>}
      {m && r === "speech" && !m.voice && vendor !== "compatible" && !speechOnly(vendor) && (
        <span className="ml-2 text-xs text-slate-500">
          {t("ai.providers.voiceIs", {
            voice: vendor === "mistral" ? t("ai.providers.voiceStandardMistral") : t("ai.providers.voiceStandard"),
          })}
        </span>
      )}
    </>
  );
}

/** A provider's state: models missing or unset, the tasks it serves, its spending, its last check. */
function CardStatus({
  c,
  tasks,
  hasModels,
  over,
}: {
  c: ConnectionView;
  tasks: Purpose[];
  hasModels: boolean;
  over: boolean;
}) {
  return (
    <>
      {!hasModels && <p className="text-amber-800">{t("ai.providers.atLeastOne")}</p>}
      {hasModels && MODEL_ROLES.some((r) => !c.models[r] && (isText(r) || vendorOffers(c.vendor, roleKind(r)))) && (
        <p className="text-xs text-slate-500">
          {t("ai.providers.unset", {
            roles: MODEL_ROLES.filter((r) => !c.models[r] && (isText(r) || vendorOffers(c.vendor, roleKind(r))))
              .map(roleName)
              .join(", "),
          })}
        </p>
      )}
      <p className="text-xs text-slate-500">
        {tasks.length
          ? t("ai.providers.serves", { tasks: tasks.map(purposeName).join(", ") })
          : t("ai.providers.servesNone")}
      </p>
      <p className={over ? "text-amber-800" : ""}>
        {c.monthlyBudget === null
          ? t("ai.providers.spentNoLimit", { spent: money(c.spentThisMonth) })
          : t("ai.providers.spent", { spent: money(c.spentThisMonth), budget: money(c.monthlyBudget) })}
        {over && ` ${t("ai.providers.overBudgetHint")}`}
      </p>
      {c.checkError ? (
        <p className="text-red-800">
          {t("ai.providers.checkFailed", { error: c.checkError })}{" "}
          <span className="text-xs text-slate-500">{when(c.checkedAt)}</span>
        </p>
      ) : (
        c.checkedAt && (
          <p className="text-xs text-slate-500">{t("ai.providers.checkedOk", { date: when(c.checkedAt) })}</p>
        )
      )}
    </>
  );
}

export function ProviderCard({
  apply,
  connection: c,
  routes,
  prices,
  onPrices,
}: {
  apply: Apply;
  connection: ConnectionView;
  routes: Routes;
  prices: PriceView | null;
  onPrices: (p: PriceView) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const over = c.monthlyBudget !== null && c.spentThisMonth >= c.monthlyBudget;
  const hasModels = Object.keys(c.models).length > 0;
  const tasks = PURPOSES.filter((p) => routes[p]?.includes(c.id));

  async function act(fn: () => Promise<{ ai: SetupView }>, done: string) {
    setBusy(true);
    setNotice(null);
    const failed = await apply(fn);
    setBusy(false);
    setError(failed);
    if (!failed) setNotice(done);
  }
  const ask = useConfirm();
  async function remove() {
    const text = tasks.length
      ? t("ai.providers.removeConfirmUsed", { name: c.name, tasks: tasks.map(purposeName).join(", ") })
      : t("ai.providers.removeConfirmUnused", { name: c.name });
    if (await ask.confirm({ title: t("ai.remove"), body: text, confirmLabel: t("ai.remove"), danger: true }))
      void act(() => api(`/ai/connections/${c.id}`, undefined, "DELETE"), t("ai.providers.removed"));
  }
  const price = (role: ModelRole, input: number | null, output: number | null) => {
    if (role === "transcription" || role === "speech")
      return input === null
        ? null
        : t(role === "transcription" ? "ai.providers.modelPricePerMinute" : "ai.providers.modelPricePerMillionChars", {
            price: money(input),
          });
    return input === null && output === null
      ? null
      : t("ai.providers.modelPrice", {
          input: input === null ? "–" : money(input),
          output: output === null ? "–" : money(output),
        });
  };

  return (
    <Fold
      title={c.name}
      tone={c.checkError || over ? "warn" : "default"}
      open={!!c.checkError || !hasModels}
      meta={[
        vendorName(c.vendor),
        c.keyHint && t("ai.providers.keyHint", { hint: c.keyHint }),
        tasks.length ? t("ai.providers.servesCount", { count: tasks.length }) : t("ai.providers.servesNone"),
        c.monthlyBudget === null
          ? t("ai.providers.spentNoLimit", { spent: money(c.spentThisMonth) })
          : t("ai.providers.spent", { spent: money(c.spentThisMonth), budget: money(c.monthlyBudget) }),
      ]
        .filter(Boolean)
        .join(" · ")}
      aside={
        <span
          className={`rounded px-1.5 py-0.5 text-xs ${c.checkError || over ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-900"}`}
        >
          {c.checkError ? t("ai.providers.failing") : over ? t("ai.providers.overBudget") : t("ai.providers.ok")}
        </span>
      }
    >
      {ask.element}
      {c.endpoint && <p className="break-all text-xs text-slate-500">{c.endpoint}</p>}
      <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[max-content_1fr]">
        {MODEL_ROLES.filter((r) => c.models[r]).map((r) => {
          const m = c.models[r];
          const p = m && price(r, m.inputPrice, m.outputPrice);
          return (
            <div key={r} className="contents">
              <dt className="text-slate-500">{roleName(r)}</dt>
              <dd className="min-w-0 break-all">
                {m ? m.model : <span className="text-slate-400">{t("ai.providers.noModel")}</span>}
                <ModelEffort m={m} r={r} vendor={c.vendor} />
                <ModelVoice m={m} r={r} vendor={c.vendor} />
                {p && <span className="ml-2 text-xs text-slate-500">{p}</span>}
                {m && isText(r) && (m.cacheReadPrice !== null || m.cacheWritePrice !== null) && (
                  <span className="ml-2 text-xs text-slate-500">
                    {t("ai.providers.modelCachePrice", {
                      read: m.cacheReadPrice === null ? "–" : money(m.cacheReadPrice),
                      write: m.cacheWritePrice === null ? "–" : money(m.cacheWritePrice),
                    })}
                  </span>
                )}
                {m &&
                  isText(r) &&
                  (prices?.models[m.id] ? (
                    <ListPriceLine
                      price={prices.models[m.id]!}
                      busy={busy}
                      onApply={(source) =>
                        void act(async () => {
                          const r = await api<{ ai: SetupView; prices: PriceView }>(`/ai/prices/${m.id}/apply`, {
                            source,
                          });
                          onPrices(r.prices);
                          return r;
                        }, t("ai.prices.applied"))
                      }
                    />
                  ) : (
                    <ListPriceNote model={m.model} input={m.inputPrice} output={m.outputPrice} />
                  ))}
              </dd>
            </div>
          );
        })}
      </dl>
      <CardStatus c={c} tasks={tasks} hasModels={hasModels} over={over} />
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={quiet}
          disabled={busy || !hasModels}
          onClick={() => void act(() => api(`/ai/connections/${c.id}/check`, {}), t("ai.providers.checked"))}
        >
          {t("ai.providers.check")}
        </button>
        <button type="button" className={quiet} disabled={busy} onClick={() => setEditing(true)}>
          {t("ai.edit")}
        </button>
        <button type="button" className={quiet} disabled={busy} onClick={() => void remove()}>
          {t("ai.remove")}
        </button>
      </div>
      <Done text={notice} />
      <Alert text={error} />
      <Dialog open={editing} onClose={() => setEditing(false)} title={`${t("ai.edit")}: ${c.name}`} size="lg">
        {editing && (
          <ProviderForm
            apply={apply}
            connection={c}
            onDone={(saved) => {
              setEditing(false);
              if (saved) setNotice(t("ai.saved"));
            }}
          />
        )}
      </Dialog>
    </Fold>
  );
}

/** A model's list price as synced (portal ADR 0421): the price, from where and when, a status, and taking it where a person decides. */
