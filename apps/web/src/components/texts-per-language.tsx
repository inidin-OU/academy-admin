"use client";

/** Editing and translating localised texts, including review of manual translations. */

import { type SetStateAction, type Dispatch, useId, useState, type FormEvent } from "react";
import { button, field, quiet } from "@/components/shell";
import { ApiError } from "@/lib/api";
import { errorText, t } from "@/lib/i18n";
import {
  applyTranslations,
  changeReference,
  counts,
  editRow,
  initialState,
  statusOf,
  toSave,
  translationPlan,
  type Language,
  type Status,
  type TextOrigin,
  type TextsState,
} from "@/lib/texts-per-language";

/** What the API's translate route answers. */
export interface Translation {
  texts: Record<string, string>;
  skipped: { language: string }[];
  failed: { language: string; message: string }[];
}

interface Props {
  /** Every language, the platform's first (lib/texts-per-language.ts languageList). */
  languages: Language[];
  texts: Record<string, string>;
  origin: TextOrigin | null | undefined;
  /** The reference when none is saved: the console's language. */
  preferred: string;
  max: number;
  multiline: boolean;
  /** Languages that must have a text (alt texts: English). */
  required?: string[];
  /** Read only: for those who may not change the texts. */
  readOnly: boolean;
  /** Whether the platform's DeepL key is there. */
  deepl: boolean;
  busy: boolean;
  translate: (from: string, text: string, to: string[]) => Promise<Translation>;
  save: (texts: Record<string, string>, origin: TextOrigin) => void;
  saveLabel: string;
  cancel?: () => void;
  /** A hint under the reference text (rules, placeholders). */
  hint?: string;
}

function referenceLanguages(state: TextsState, languages: Language[]) {
  const reference = state.reference;
  return {
    reference,
    referenceText: state.rows[reference]?.text ?? "",
    others: languages.filter((l) => l.code !== reference),
  };
}

/** Languages translated per request: the progress moves, and one request stays short. */
const PER_REQUEST = 3;

const STATUS_CLASS: Record<Exclude<Status, "reference">, string> = {
  deepl: "bg-sky-50 text-sky-800",
  hand: "bg-emerald-50 text-emerald-800",
  empty: "bg-slate-100 text-slate-600",
  outdated: "bg-amber-50 text-amber-900",
};

/**
 * Texts per language (the portal's ADR 0376): the reference language the person picks, its text,
 * "Translate with DeepL" for the others, and the other languages as a collapsed list with each
 * one's status; a row opens to show and edit its text. A text written by hand is replaced only
 * when the person chooses so.
 */
export function TextsPerLanguage(p: Props) {
  const id = useId();
  const [state, setState] = useState<TextsState>(() => initialState(p.texts, p.origin, p.languages, p.preferred));
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [asking, setAsking] = useState<{ safe: string[]; hand: string[] } | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<{
    filled: number;
    failed: { language: string; message: string }[];
    unsupported: string[];
  } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const name = (code: string) => p.languages.find((l) => l.code === code)?.name ?? code;
  const names = (codes: string[]) => codes.map(name).join(", ");
  const { reference, referenceText, others } = referenceLanguages(state, p.languages);
  const c = counts(state, p.languages);
  const working = !!progress;
  const locked = p.readOnly || p.busy || working;

  const toggle = (code: string) =>
    setOpen((o) => {
      const next = new Set(o);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });

  function start() {
    setProblem(null);
    setResult(null);
    if (!referenceText.trim()) return setProblem(t("languageTexts.emptyReference"));
    const plan = translationPlan(state, p.languages);
    if (plan.hand.length) return setAsking({ safe: plan.safe, hand: plan.hand });
    void run(plan.safe);
  }

  async function run(targets: string[]) {
    setAsking(null);
    const unsupported = translationPlan(state, p.languages).unsupported;
    if (!targets.length) return setResult({ filled: 0, failed: [], unsupported });
    const from = reference;
    const text = referenceText;
    const failed: { language: string; message: string }[] = [];
    let filled = 0;
    setProgress({ done: 0, total: targets.length });
    try {
      for (let i = 0; i < targets.length; i += PER_REQUEST) {
        const chunk = targets.slice(i, i + PER_REQUEST);
        try {
          const r = await p.translate(from, text, chunk);
          filled += Object.keys(r.texts).length;
          failed.push(...r.failed);
          unsupported.push(...r.skipped.map((s) => s.language).filter((l) => !unsupported.includes(l)));
          setState((s) => applyTranslations(s, r.texts, text));
        } catch (err) {
          const message = err instanceof ApiError ? (err.detail ?? errorText(err.code)) : errorText("error");
          // Without a key or with a refused text, the rest would fail the same way.
          if (err instanceof ApiError && (err.status === 409 || err.status === 400)) {
            failed.push(...targets.slice(i).map((language) => ({ language, message })));
            break;
          }
          failed.push(...chunk.map((language) => ({ language, message })));
        }
        setProgress({ done: Math.min(targets.length, i + PER_REQUEST), total: targets.length });
      }
    } finally {
      setProgress(null);
      setResult({ filled, failed, unsupported });
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const { texts, origin } = toSave(state);
    p.save(texts, origin);
  }

  const Field = p.multiline ? "textarea" : "input";
  const fieldClass = `${field} w-full ${p.multiline ? "min-h-24" : ""}`;

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-[14rem_1fr] sm:items-start">
        <label htmlFor={`${id}-ref`} className="font-medium sm:pt-1.5">
          {t("languageTexts.reference")}
        </label>
        <span className="grid gap-1">
          <select
            id={`${id}-ref`}
            className={`${field} sm:max-w-xs`}
            value={reference}
            disabled={locked}
            onChange={(e) => {
              setState((s) => changeReference(s, e.target.value));
              setResult(null);
              setAsking(null);
            }}
          >
            {p.languages.map((l) => (
              <option key={l.code} value={l.code}>
                {l.name}
              </option>
            ))}
          </select>
          <span className="text-xs text-slate-500">{t("languageTexts.referenceHint")}</span>
        </span>
      </div>
      <div className="grid gap-2 sm:grid-cols-[14rem_1fr] sm:items-start">
        <label htmlFor={`${id}-text`} className="font-medium sm:pt-1.5">
          {t("languageTexts.referenceText", { language: name(reference) })}
        </label>
        <span className="grid gap-1">
          <Field
            id={`${id}-text`}
            className={fieldClass}
            lang={reference}
            value={referenceText}
            maxLength={p.max}
            disabled={locked}
            required={p.required?.includes(reference)}
            onChange={(e: { target: { value: string } }) => setState((s) => editRow(s, reference, e.target.value))}
          />
          <span className="text-xs text-slate-500">
            {t("languageTexts.characters", { count: referenceText.length, max: p.max })}
            {p.hint ? ` · ${p.hint}` : ""}
          </span>
        </span>
      </div>

      {!p.readOnly && (
        <div className="space-y-2">
          {p.deepl ? (
            <button type="button" className={quiet} disabled={locked} onClick={start}>
              {t("languageTexts.translate")}
            </button>
          ) : (
            <p className="text-xs text-slate-500">{t("languageTexts.noDeepl")}</p>
          )}
          {asking && (
            <div
              role="group"
              aria-labelledby={`${id}-ask`}
              className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900"
            >
              <p id={`${id}-ask`} className="font-medium">
                {t("languageTexts.handTitle", { count: asking.hand.length })}
              </p>
              <p className="text-xs">{t("languageTexts.handHint", { languages: names(asking.hand) })}</p>
              <span className="flex flex-wrap gap-2">
                <button type="button" className={button} onClick={() => void run(asking.safe)}>
                  {t("languageTexts.onlySafe", { count: asking.safe.length })}
                </button>
                <button type="button" className={quiet} onClick={() => void run([...asking.safe, ...asking.hand])}>
                  {t("languageTexts.all", { count: asking.safe.length + asking.hand.length })}
                </button>
                <button type="button" className={quiet} onClick={() => setAsking(null)}>
                  {t("languageTexts.cancel")}
                </button>
              </span>
            </div>
          )}
          <div aria-live="polite" className="space-y-1">
            {progress && (
              <>
                <p>{t("languageTexts.translating", { done: progress.done, total: progress.total })}</p>
                <progress className="w-full" max={progress.total} value={progress.done} />
              </>
            )}
            {result && <p className="text-emerald-700">{t("languageTexts.translated", { count: result.filled })}</p>}
            {result && result.unsupported.length > 0 && (
              <p className="text-slate-600">
                {t("languageTexts.unsupported", { languages: names(result.unsupported) })}
              </p>
            )}
            {result && result.failed.length > 0 && (
              <div className="text-red-700">
                <p className="font-medium">{t("languageTexts.failed")}</p>
                <ul className="list-disc pl-5">
                  {result.failed.map((f) => (
                    <li key={f.language}>
                      {name(f.language)}: {f.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          {problem && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-red-700">
              {problem}
            </p>
          )}
        </div>
      )}

      {otherLanguages({ others, c, state, open, id, p, toggle, Field, fieldClass, locked, setState })}

      {!p.readOnly && (
        <span className="flex gap-2">
          <button className={button} disabled={locked}>
            {p.saveLabel}
          </button>
          {p.cancel && (
            <button type="button" className={quiet} onClick={p.cancel}>
              {t("languageTexts.cancel")}
            </button>
          )}
        </span>
      )}
    </form>
  );
}

function otherLanguages({
  others,
  c,
  state,
  open,
  id,
  p,
  toggle,
  Field,
  fieldClass,
  locked,
  setState,
}: {
  others: Language[];
  c: ReturnType<typeof counts>;
  state: TextsState;
  open: Set<string>;
  id: string;
  p: Props;
  toggle: (code: string) => void;
  Field: "textarea" | "input";
  fieldClass: string;
  locked: boolean;
  setState: Dispatch<SetStateAction<TextsState>>;
}) {
  return (
    <div className="space-y-1">
      <h3 className="font-medium">{t("languageTexts.others", { count: others.length })}</h3>
      <p className="text-xs text-slate-500">{t("languageTexts.summary", c)}</p>
      <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
        {others.map((l) => {
          const status = statusOf(state, l.code) as Exclude<Status, "reference">;
          const row = state.rows[l.code]!;
          const expanded = open.has(l.code);
          const panel = `${id}-${l.code}`;
          const needed = p.required?.includes(l.code);
          return (
            <li key={l.code}>
              <button
                type="button"
                className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-teal-500"
                aria-expanded={expanded}
                aria-controls={panel}
                onClick={() => toggle(l.code)}
              >
                <span className="flex items-center gap-2">
                  <span aria-hidden="true" className="text-slate-400">
                    {expanded ? "▾" : "▸"}
                  </span>
                  <span className="font-medium">{l.name}</span>
                  {needed && <span className="text-xs text-slate-500">({t("languageTexts.required")})</span>}
                </span>
                <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_CLASS[status]}`}>
                  {t(`languageTexts.status.${status}`)}
                </span>
              </button>
              {expanded && (
                <div id={panel} className="space-y-1 px-3 pb-3">
                  <Field
                    className={fieldClass}
                    lang={l.code}
                    aria-label={l.name}
                    value={row.text}
                    maxLength={p.max}
                    disabled={locked}
                    required={needed}
                    onChange={(e: { target: { value: string } }) => setState((s) => editRow(s, l.code, e.target.value))}
                  />
                  <span className="block text-xs text-slate-500">
                    {t("languageTexts.characters", { count: row.text.length, max: p.max })}
                    {!l.deepl ? ` · ${t("languageTexts.byHandOnly")}` : ""}
                  </span>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
