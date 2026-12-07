"use client";

/** Tasks: assigning providers automatically, and one row per task. */
import { Fold } from "@/components/fold";
import { More } from "@/components/parts";
import { field, quiet } from "@/components/shell";
import {
  ASSIGN_STRATEGIES,
  type AssignStrategy,
  type ConnectionView,
  type Effort,
  EFFORTS,
  isText,
  modelFor,
  PLATFORM_EFFORT,
  type Purpose,
  PURPOSE_DEFAULT,
  type ModelRole,
  PURPOSE_ROLE,
  taskRowShape,
  type TaskUse,
} from "@/lib/ai";
import { t } from "@/lib/i18n";
import { useState } from "react";
import { effortName } from "./price-context";
import { purposeName, roleName, tk, vendorName } from "./common";

/**
 * "Auto-assign": fills every text task from the providers' models and prices by the
 * strategy chosen, as an unsaved draft; a person checks it and saves, and the portal keeps exactly
 * to what is saved.
 */
export function AutoAssign({
  disabled,
  onAssign,
}: {
  disabled: boolean;
  onAssign: (strategy: AssignStrategy) => void;
}) {
  const [strategy, setStrategy] = useState<AssignStrategy>("balanced");
  return (
    <Fold title={t("ai.assign.title")} meta={tk(`ai.assign.strategies.${strategy}`)}>
      <More text={t("ai.assign.hint")} />
      <div className="flex flex-wrap items-center gap-3">
        <fieldset className="flex flex-wrap gap-3">
          <legend className="sr-only">{t("ai.assign.title")}</legend>
          {ASSIGN_STRATEGIES.map((s) => (
            <label key={s} className="flex items-center gap-1" title={tk(`ai.assign.about.${s}`)}>
              <input type="radio" name="assign-strategy" checked={strategy === s} onChange={() => setStrategy(s)} />
              {tk(`ai.assign.strategies.${s}`)}
            </label>
          ))}
        </fieldset>
        <button type="button" className={quiet} disabled={disabled} onClick={() => onAssign(strategy)}>
          {t("ai.assign.run")}
        </button>
      </div>
      <p className="text-xs text-slate-500">{tk(`ai.assign.about.${strategy}`)}</p>
    </Fold>
  );
}

/** What a task without providers of its own says, where that needs saying. */
const emptyOf = (purpose: Purpose) =>
  purpose === "embeddings"
    ? t("ai.tasks.embeddingsEmpty")
    : purpose === "chat.default"
      ? t("ai.tasks.defaultEmpty")
      : purpose === "transcription.media"
        ? t("ai.tasks.transcriptionEmpty")
        : purpose === "speech.narration"
          ? t("ai.tasks.speechEmpty")
          : purpose === "voice.agent"
            ? t("ai.tasks.liveEmpty")
            : null;

/** Under a task's providers: what its default means now, why it has none, what serves it live, adding a backup. */
function TaskNotes({
  s,
}: {
  s: {
    ids: string[];
    onChange: (ids: string[]) => void;
    from: string | undefined;
    inheritUses: string | null;
    empty: string | null;
    liveFirst: ConnectionView | undefined;
    liveModel: string | undefined;
    max: number;
    free: ConnectionView[];
    slots: Omit<ReturnType<typeof taskRowShape>, "moods" | "max">;
  };
}) {
  const { ids, onChange, from, inheritUses, empty, liveFirst, liveModel, max, free, slots } = s;
  return (
    <>
      {slots.uses(ids.length) && from && inheritUses && <p className="mt-1 text-xs text-slate-500">{inheritUses}</p>}
      {!ids.length && empty && <p className="mt-1 text-xs text-slate-500">{empty}</p>}
      {liveFirst && liveModel && (
        <p className="mt-1 text-xs text-slate-500">
          {t("ai.tasks.liveServes", { model: liveModel, provider: liveFirst.name })}
        </p>
      )}
      {ids.length > 0 && ids.length < max && free.length > 0 && (
        <button type="button" className={`${quiet} mt-1`} onClick={() => onChange([...ids, free[0]!.id])}>
          {t(slots.add)}
        </button>
      )}
    </>
  );
}

/** A text task's own effort (portal ADR 0416), and whether and how its provider takes it. */
function TaskEffort({
  role,
  name,
  effort,
  use,
  onEffort,
}: {
  role: ModelRole;
  name: string;
  effort: Effort | null;
  use: TaskUse | null;
  onEffort: (e: Effort | null) => void;
}) {
  return (
    <>
      {isText(role) ? (
        <>
          <select
            className={field}
            value={effort ?? ""}
            aria-label={t("ai.effort.modelLabel", { role: name })}
            onChange={(e) => onEffort((e.target.value || null) as Effort | null)}
          >
            <option value="">
              {t("ai.effort.modelSetting", { level: effortName(use?.model.effort ?? PLATFORM_EFFORT) })}
            </option>
            {EFFORTS.map((e) => (
              <option key={e} value={e}>
                {effortName(e)}
              </option>
            ))}
          </select>
          {use && !use.effort && (
            <p className="mt-1 text-xs text-slate-500">
              {t("ai.effort.notUsed", { vendor: vendorName(use.connection.vendor) })}
            </p>
          )}
          {use?.effort && use.effort.sent !== use.effort.level && (
            <p className="mt-1 text-xs text-slate-500">
              {t("ai.effort.sentAs", { level: effortName(use.effort.sent) })}
            </p>
          )}
        </>
      ) : (
        <span className="text-slate-400">–</span>
      )}
    </>
  );
}

/** One task's providers in order: the first serves, the backups step in when it fails. */
export function TaskRow({
  purpose,
  ids,
  connections,
  inheritUses,
  onChange,
  effort,
  use,
  onEffort,
}: {
  purpose: Purpose;
  ids: string[];
  connections: ConnectionView[];
  inheritUses: string | null;
  onChange: (ids: string[]) => void;
  effort: Effort | null;
  use: TaskUse | null;
  onEffort: (e: Effort | null) => void;
}) {
  const role = PURPOSE_ROLE[purpose];
  const name = purposeName(purpose);
  const from = PURPOSE_DEFAULT[purpose];
  const { moods, max, ...slots } = taskRowShape(purpose);
  const free = connections.filter((c) => modelFor(c, purpose) && !ids.includes(c.id));
  const optionText = (c: ConnectionView) => {
    const m = modelFor(c, purpose);
    if (!m) return t("ai.tasks.option", { name: c.name, model: t("ai.tasks.noRoleModel") });
    const text = t("ai.tasks.option", { name: c.name, model: m.model.model });
    return m.standIn ? `${text} ${t("ai.tasks.standIn", { role: roleName(m.model.role) })}` : text;
  };
  const options = (current: string | undefined) =>
    connections.map((c) => (
      <option key={c.id} value={c.id} disabled={!modelFor(c, purpose) || (ids.includes(c.id) && c.id !== current)}>
        {optionText(c)}
      </option>
    ));
  const set = (i: number, id: string) => onChange(ids.map((x, j) => (j === i ? id : x)));
  const move = (i: number, by: number) => {
    const next = [...ids];
    [next[i], next[i + by]] = [next[i + by]!, next[i]!];
    onChange(next);
  };
  const empty = emptyOf(purpose);
  const liveFirst = purpose === "voice.agent" && ids[0] ? connections.find((c) => c.id === ids[0]) : undefined;
  const liveModel = liveFirst ? modelFor(liveFirst, purpose)?.model.model : undefined;
  const nameOf = (id: string) => connections.find((c) => c.id === id)?.name ?? id;
  const s = { ids, onChange, from, inheritUses, empty, liveFirst, liveModel, max, free, slots };

  return (
    <tr className="align-top">
      <th scope="row" className="py-3 pr-4 text-left font-normal">
        <span className="block font-medium">{name}</span>
        <span className="block max-w-xs text-xs text-slate-500">{tk(`ai.purposeHints.${purpose}`)}</span>
      </th>
      <td className="py-3 pr-4">
        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">
          {t("ai.tasks.needs", { role: roleName(role) })}
        </span>
        {moods && <span className="mt-1 block text-xs text-slate-500">{t("ai.tasks.mood", { mood: moods[0]! })}</span>}
      </td>
      <td className="min-w-64 py-3">
        <ol className="space-y-2">
          <li className="flex flex-wrap items-center gap-2">
            <select
              className={`${field} min-w-0 max-w-sm flex-1`}
              value={ids[0] ?? ""}
              aria-label={t("ai.tasks.firstLabel", { task: name })}
              onChange={(e) =>
                e.target.value ? (ids.length ? set(0, e.target.value) : onChange([e.target.value])) : onChange([])
              }
            >
              <option value="">{from ? tk(`ai.tasks.inherit.${from}`) : t("ai.tasks.noneChosen")}</option>
              {options(ids[0])}
            </select>
            {ids.length > 1 && (
              <button
                type="button"
                className={quiet}
                onClick={() => move(0, 1)}
                aria-label={t("ai.tasks.down", { name: nameOf(ids[0]!) })}
              >
                ↓
              </button>
            )}
          </li>
          {ids.slice(1).map((id, k) => {
            const i = k + 1;
            return (
              <li key={id} className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-slate-500">{t(slots.slot, { n: i })}</span>
                <select
                  className={`${field} min-w-0 max-w-sm flex-1`}
                  value={id}
                  aria-label={t(slots.label, { n: i, task: name })}
                  onChange={(e) => set(i, e.target.value)}
                >
                  {options(id)}
                </select>
                <button
                  type="button"
                  className={quiet}
                  onClick={() => move(i, -1)}
                  aria-label={t("ai.tasks.up", { name: nameOf(id) })}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className={quiet}
                  disabled={i === ids.length - 1}
                  onClick={() => move(i, 1)}
                  aria-label={t("ai.tasks.down", { name: nameOf(id) })}
                >
                  ↓
                </button>
                <button
                  type="button"
                  className={quiet}
                  onClick={() => onChange(ids.filter((x) => x !== id))}
                  aria-label={t("ai.tasks.removeBackup", { name: nameOf(id), task: name })}
                >
                  ×
                </button>
              </li>
            );
          })}
        </ol>
        <TaskNotes s={s} />
      </td>
      <td className="py-3 pl-2">
        <TaskEffort role={role} name={name} effort={effort} use={use} onEffort={onEffort} />
      </td>
    </tr>
  );
}
