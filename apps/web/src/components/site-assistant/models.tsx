"use client";

import { useState } from "react";
import { Fold } from "@/components/fold";
import { field, quiet, when } from "@/components/shell";
import { t } from "@/lib/i18n";
import {
  LOCALES,
  MAX_ENTRIES,
  REASONING,
  TASKS,
  emptyEntry,
  moved,
  offersOf,
  speaksRealtime,
  withOffer,
  type Connection,
  type Draft,
  type DraftEntry,
  type ModelsView,
  type Offer,
  type Task,
} from "@/lib/site-assistant";
import { Badge, Field, tk } from "./shared";

/** The models per task: one card each, closed, its order in the summary; each model a row that opens its fields. */
export function Models({
  draft,
  connections,
  models,
  write,
  onTask,
}: {
  draft: Draft;
  connections: Connection[];
  /** The models to choose from (the console's daily price list); null while loading or when it failed. */
  models: ModelsView | null;
  write: boolean;
  onTask: (task: Task, list: DraftEntry[]) => void;
}) {
  return (
    <div className="space-y-3">
      {TASKS.map((task) => (
        <TaskList
          key={task}
          task={task}
          entries={draft.tasks[task]}
          connections={connections}
          models={models}
          write={write}
          onChange={(list) => onTask(task, list)}
        />
      ))}
    </div>
  );
}

const named = (e: DraftEntry) => `${e.connection || "—"} · ${e.model.trim() || t("siteAssistant.models.noName")}`;

/** A model's prices in one line, as typed. */
function priceLine(task: Task, e: DraftEntry, realtime: boolean): string {
  const v = (x: string) => x.trim() || "?";
  if (task === "chat") return t("siteAssistant.models.chatPrice", { in: v(e.in), out: v(e.out) });
  if (task === "speech")
    return realtime
      ? t("siteAssistant.models.chatPrice", { in: v(e.in), out: v(e.out) })
      : t("siteAssistant.models.charPrice", { price: v(e.millionChars) });
  return t("siteAssistant.models.minutePrice", { price: v(e.minute) });
}

function TaskList({
  task,
  entries,
  connections,
  models,
  write,
  onChange,
}: {
  task: Task;
  entries: DraftEntry[];
  connections: Connection[];
  models: ModelsView | null;
  write: boolean;
  onChange: (list: DraftEntry[]) => void;
}) {
  // Audio needs a provider with audio: Anthropic has none; live recognition is OpenAI's or Mistral's only (the site's rules).
  const usable =
    task === "chat"
      ? connections
      : task === "realtime"
        ? connections.filter((c) => c.vendor === "openai" || c.vendor === "mistral")
        : connections.filter((c) => c.vendor !== "anthropic");
  const set = (i: number, e: DraftEntry) => onChange(entries.map((x, j) => (j === i ? e : x)));
  const summary = entries.length
    ? entries.map((e, i) => `${i + 1}. ${named(e)}`).join("   ")
    : tk(`siteAssistant.tasks.${task}.none`);
  return (
    <Fold
      card
      testId={`task-${task}`}
      title={tk(`siteAssistant.tasks.${task}.title`)}
      meta={summary}
      aside={<Badge tone={entries.length ? "brand" : task === "chat" ? "amber" : "slate"}>{entries.length}</Badge>}
    >
      <p className="text-xs text-slate-500">{tk(`siteAssistant.tasks.${task}.hint`)}</p>
      <div className="space-y-2">
        {entries.length === 0 && <p className="py-2 text-slate-500">{tk(`siteAssistant.tasks.${task}.none`)}</p>}
        {entries.map((e, i) => {
          const vendor = connections.find((c) => c.name === e.connection)?.vendor;
          return (
            <Fold
              key={i}
              defaultOpen={!e.model}
              testId={`model-${task}-${i}`}
              title={`${i + 1}. ${named(e)}`}
              meta={priceLine(task, e, speaksRealtime(vendor, e.model))}
              aside={
                write && (
                  <>
                    <button
                      type="button"
                      className={quiet}
                      disabled={i === 0}
                      onClick={() => onChange(moved(entries, i, -1))}
                      aria-label={t("siteAssistant.up")}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className={quiet}
                      disabled={i === entries.length - 1}
                      onClick={() => onChange(moved(entries, i, 1))}
                      aria-label={t("siteAssistant.down")}
                    >
                      ↓
                    </button>
                    <button type="button" className={quiet} onClick={() => onChange(entries.filter((_, j) => j !== i))}>
                      {t("siteAssistant.remove")}
                    </button>
                  </>
                )
              }
            >
              <Entry
                task={task}
                entry={e}
                connections={connections}
                models={models}
                usable={usable}
                write={write}
                onChange={(x) => set(i, x)}
              />
            </Fold>
          );
        })}
      </div>
      {write && (
        <button
          type="button"
          className={quiet}
          disabled={entries.length >= MAX_ENTRIES || usable.length === 0}
          onClick={() => onChange([...entries, emptyEntry(usable[0]?.name ?? "")])}
        >
          + {t("siteAssistant.addModel")}
        </button>
      )}
    </Fold>
  );
}

function Entry({
  task,
  entry: e,
  connections,
  models,
  usable,
  write,
  onChange,
}: {
  task: Task;
  entry: DraftEntry;
  connections: Connection[];
  models: ModelsView | null;
  usable: Connection[];
  write: boolean;
  onChange: (e: DraftEntry) => void;
}) {
  const vendor = connections.find((c) => c.name === e.connection)?.vendor;
  const text = (
    key: keyof DraftEntry,
    label: string,
    extra: { hint?: string; mono?: boolean; wide?: boolean } = {},
  ) => (
    <Field label={label} hint={extra.hint} wide={extra.wide}>
      <input
        className={`${field} w-full min-w-0 ${extra.mono ? "font-mono" : ""}`}
        value={e[key] as string}
        disabled={!write}
        spellCheck={false}
        onChange={(x) => onChange({ ...e, [key]: x.target.value })}
      />
    </Field>
  );
  const price = (key: "in" | "out" | "cacheRead" | "minute" | "millionChars") => (
    <Field label={tk(`siteAssistant.price.${key}`)}>
      <input
        className={`${field} w-32`}
        type="number"
        min={0}
        step="any"
        value={e[key]}
        disabled={!write}
        onChange={(x) => onChange({ ...e, [key]: x.target.value })}
      />
    </Field>
  );
  const known = connections.some((c) => c.name === e.connection);
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Field label={t("siteAssistant.connection")}>
        <select
          className={`${field} w-full min-w-0`}
          value={e.connection}
          disabled={!write}
          onChange={(x) => onChange({ ...e, connection: x.target.value })}
        >
          {!known && <option value={e.connection}>{e.connection || "—"}</option>}
          {usable.map((c) => (
            <option key={c.name} value={c.name}>
              {c.name} · {tk(`siteAssistant.vendors.${c.vendor}`)}
            </option>
          ))}
        </select>
      </Field>
      <ModelField
        task={task}
        entry={e}
        vendor={vendor}
        models={models}
        write={write}
        onChange={onChange}
        typed={text("model", t("siteAssistant.model"), {
          mono: true,
          hint: tk(`siteAssistant.tasks.${task}.modelHint`),
        })}
      />
      {task === "chat" && (
        <>
          <div className="flex flex-wrap gap-3 sm:col-span-2">
            {price("in")}
            {price("out")}
            {price("cacheRead")}
          </div>
          {vendor === "openai" && (
            <Field label={t("siteAssistant.reasoning")} hint={t("siteAssistant.reasoningHint")}>
              <select
                className={`${field} w-full min-w-0`}
                value={e.reasoning}
                disabled={!write}
                onChange={(x) => onChange({ ...e, reasoning: x.target.value })}
              >
                <option value="">{t("siteAssistant.reasoningDefault")}</option>
                {REASONING.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {vendor === "anthropic" && (
            <label className="flex items-start gap-2 sm:col-span-2">
              <input
                type="checkbox"
                className="mt-1"
                checked={e.fallbacks}
                disabled={!write}
                onChange={(x) => onChange({ ...e, fallbacks: x.target.checked })}
              />
              <span>
                {t("siteAssistant.fallbacks")}
                <span className="block text-xs text-slate-500">{t("siteAssistant.fallbacksHint")}</span>
              </span>
            </label>
          )}
        </>
      )}
      {(task === "transcription" || task === "realtime") && <div className="sm:col-span-2">{price("minute")}</div>}
      {task === "speech" && (
        <>
          <div className="flex flex-wrap gap-3 sm:col-span-2">
            {speaksRealtime(vendor, e.model) ? (
              <>
                {price("in")}
                {price("out")}
              </>
            ) : (
              price("millionChars")
            )}
          </div>
          {text("voice", t("siteAssistant.voice"), { mono: true, hint: t("siteAssistant.voiceHint"), wide: true })}
          <div className="sm:col-span-2">
            <Fold
              title={t("siteAssistant.voices")}
              meta={t("siteAssistant.voicesHint")}
              defaultOpen={LOCALES.some((l) => e.voices[l])}
            >
              <div className="grid gap-2 sm:grid-cols-3">
                {LOCALES.map((l) => (
                  <Field key={l} label={tk(`siteAssistant.locales.${l}`)}>
                    <input
                      className={`${field} w-full min-w-0 font-mono`}
                      value={e.voices[l]}
                      disabled={!write}
                      spellCheck={false}
                      onChange={(x) => onChange({ ...e, voices: { ...e.voices, [l]: x.target.value } })}
                    />
                  </Field>
                ))}
              </div>
            </Fold>
          </div>
        </>
      )}
    </div>
  );
}

/** An offered model in the list: its name, and whether it reasons or ends soon. */
function offerLabel(o: Offer): string {
  return [
    o.model,
    o.reasoning ? t("siteAssistant.models.reasoning") : null,
    o.deprecation ? t("siteAssistant.models.ends", { date: o.deprecation }) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The list's last choice: type a model in (no model name starts with an underscore). */
const OTHER = "__other__";

/**
 * The model as a list of the provider's models for the task, from the console's daily price list;
 * choosing one fills in its list prices. A model not listed (a new one, an own server's) is typed in.
 */
function ModelField({
  task,
  entry: e,
  vendor,
  models,
  write,
  onChange,
  typed,
}: {
  task: Task;
  entry: DraftEntry;
  vendor: Connection["vendor"] | undefined;
  models: ModelsView | null;
  write: boolean;
  onChange: (e: DraftEntry) => void;
  typed: React.ReactNode;
}) {
  const offers = offersOf(models, task, vendor);
  const name = e.model.trim();
  const picked = offers.find((o) => o.model === name);
  const [typing, setTyping] = useState(false);
  if (!offers.length || typing || (name && !picked))
    return (
      <div className="grid min-w-0 gap-1">
        {typed}
        {offers.length > 0 && write && (
          <button
            type="button"
            className={`${quiet} justify-self-start text-xs`}
            onClick={() => {
              setTyping(false);
              onChange({ ...e, model: "" });
            }}
          >
            {t("siteAssistant.models.fromList", { count: offers.length })}
          </button>
        )}
        {!offers.length && vendor && vendor !== "openai-compatible" && models && !models.checkedAt && (
          <span className="text-xs text-slate-500">{t("siteAssistant.models.noList")}</span>
        )}
      </div>
    );
  const hint = [
    models?.checkedAt ? t("siteAssistant.models.listHint", { date: when(models.checkedAt) }) : null,
    picked?.deprecation
      ? t(picked.successor ? "siteAssistant.models.endsWith" : "siteAssistant.models.endsOn", {
          date: picked.deprecation,
          successor: picked.successor ?? "",
        })
      : null,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <Field label={t("siteAssistant.model")} hint={hint}>
      <select
        className={`${field} w-full min-w-0 font-mono`}
        value={picked ? picked.model : ""}
        disabled={!write}
        data-testid={`model-pick-${task}`}
        onChange={(x) => {
          const v = x.target.value;
          if (v === OTHER) return setTyping(true);
          const o = offers.find((m) => m.model === v);
          if (o) onChange(withOffer(e, task, o, vendor));
        }}
      >
        <option value="" disabled>
          {t("siteAssistant.models.choose")}
        </option>
        {offers.map((o) => (
          <option key={o.model} value={o.model}>
            {offerLabel(o)}
          </option>
        ))}
        <option value={OTHER}>{t("siteAssistant.models.other")}</option>
      </select>
    </Field>
  );
}
