"use client";

/** The form that adds or changes a memory entry; a part of its own for its many fields. */
import type { FormEvent } from "react";
import { Alert, button, field, quiet } from "@/components/shell";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { LOCALES, type Locale, type MemoryEntry } from "@/lib/site-assistant";
import { Field, tk, type Run } from "../shared";
import { K, type View } from "./common";

/** A memory entry's question, answer, language, link, pin and switch. */
export function MemoryForm({
  memory,
  deepl,
  busy,
  run,
  error,
  onDone,
}: {
  memory?: MemoryEntry;
  deepl: boolean;
  busy: boolean;
  run: Run<View>;
  error: string | null;
  onDone: () => void;
}) {
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = {
      language: String(f.get("language")) as Locale,
      question: String(f.get("question") ?? "").trim(),
      answer: String(f.get("answer") ?? "").trim(),
      link: String(f.get("link") ?? "").trim(),
      pinned: !!f.get("pinned"),
      enabled: !!f.get("enabled"),
    };
    void run(() => (memory ? api(`${K}/memory/${memory.id}`, undefined, "PUT", body) : api(`${K}/memory`, body))).then(
      (ok) => ok && onDone(),
    );
  }
  return (
    <form onSubmit={save} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Field
        wide
        label={t("siteAssistant.knowledge.memory.question")}
        hint={t("siteAssistant.knowledge.memory.questionHint")}
      >
        <input
          className={field}
          name="question"
          required
          minLength={3}
          maxLength={500}
          defaultValue={memory?.question ?? ""}
          autoFocus
        />
      </Field>
      <Field
        wide
        label={t("siteAssistant.knowledge.memory.answer")}
        hint={t("siteAssistant.knowledge.memory.answerHint")}
      >
        <textarea
          className={`${field} min-h-32`}
          name="answer"
          required
          maxLength={4000}
          defaultValue={memory?.answer ?? ""}
        />
      </Field>
      <Field
        label={t("siteAssistant.knowledge.memory.language")}
        hint={deepl ? t("siteAssistant.knowledge.memory.languageHint") : t("siteAssistant.knowledge.memory.noDeepl")}
      >
        <select className={field} name="language" defaultValue={memory?.language ?? "de"}>
          {LOCALES.map((l) => (
            <option key={l} value={l}>
              {tk(`siteAssistant.locales.${l}`)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("siteAssistant.knowledge.memory.link")} hint={t("siteAssistant.knowledge.memory.linkHint")}>
        <input
          className={field}
          name="link"
          maxLength={500}
          defaultValue={memory?.link ?? ""}
          placeholder="/pricing"
          spellCheck={false}
        />
      </Field>
      <label className="flex items-start gap-2 sm:col-span-2">
        <input type="checkbox" className="mt-1" name="pinned" defaultChecked={memory?.pinned ?? false} />
        <span>
          {t("siteAssistant.knowledge.memory.pin")}
          <span className="block text-xs text-slate-500">{t("siteAssistant.knowledge.memory.pinHint")}</span>
        </span>
      </label>
      <label className="flex items-center gap-2 sm:col-span-2">
        <input type="checkbox" name="enabled" defaultChecked={memory?.enabled ?? true} />{" "}
        {t("siteAssistant.knowledge.memory.enabled")}
      </label>
      <div className="sm:col-span-2">
        <Alert text={error} />
      </div>
      <div className="flex justify-end gap-2 sm:col-span-2">
        <button type="button" className={quiet} onClick={onDone}>
          {t("siteAssistant.cancel")}
        </button>
        <button className={button} disabled={busy}>
          {busy ? t("siteAssistant.knowledge.memory.saving") : t("siteAssistant.save")}
        </button>
      </div>
    </form>
  );
}
