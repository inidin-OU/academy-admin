"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Fold } from "@/components/fold";
import { Alert, button, card, field, quiet, when } from "@/components/shell";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { LOCALES, sourceKind, type Locale, type Trial } from "@/lib/site-assistant";
import { apiError, Badge, Field, tk } from "./shared";

const tone = (s: Trial["state"]) => (s === "done" ? "green" : s === "failed" ? "red" : "slate");

/**
 * Test: a question asked as a visitor would, answered by the site within a few seconds; shows what
 * the search found, what the answer used, and the answer. An answer costs like a visitor's.
 */
export function Trials({ write }: { write: boolean }) {
  const [trials, setTrials] = useState<Trial[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [locale, setLocale] = useState<Locale>("de");
  const load = useCallback(
    () =>
      api<{ trials: Trial[] }>("/site-assistant/trials").then(
        (r) => setTrials(r.trials),
        (e: unknown) => setError(apiError(e)),
      ),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  // While the site works on one, look again every two seconds.
  const open = trials?.some((x) => x.state === "waiting" || x.state === "working");
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => void load(), 2000);
    return () => clearInterval(timer);
  }, [open, load]);

  async function ask(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ trials: Trial[] }>("/site-assistant/trials", {
        question: String(f.get("question") ?? "").trim(),
        locale,
        withAnswer: !!f.get("withAnswer"),
      });
      setTrials(r.trials);
      (form.elements.namedItem("question") as HTMLTextAreaElement).value = "";
    } catch (err) {
      setError(apiError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      {write && (
        <form onSubmit={ask} className={`${card} grid grid-cols-1 gap-3 px-4 py-4 text-sm sm:grid-cols-[1fr_12rem]`}>
          <Field label={t("siteAssistant.trials.question")} hint={t("siteAssistant.trials.questionHint")}>
            <textarea className={`${field} min-h-20`} name="question" required maxLength={1000} />
          </Field>
          <div className="space-y-3">
            <Field label={t("siteAssistant.trials.language")}>
              <select className={field} value={locale} onChange={(e) => setLocale(e.target.value as Locale)}>
                {LOCALES.map((l) => (
                  <option key={l} value={l}>
                    {tk(`siteAssistant.locales.${l}`)}
                  </option>
                ))}
              </select>
            </Field>
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1" name="withAnswer" defaultChecked />
              <span>
                {t("siteAssistant.trials.withAnswer")}
                <span className="block text-xs text-slate-500">{t("siteAssistant.trials.withAnswerHint")}</span>
              </span>
            </label>
            <button className={button} disabled={busy}>
              {busy ? t("siteAssistant.trials.asking") : t("siteAssistant.trials.ask")}
            </button>
          </div>
        </form>
      )}
      <Alert text={error} />
      <section className={`${card} px-4 py-2 text-sm`}>
        <div className="flex items-center justify-between py-2">
          <h2 className="font-semibold text-slate-900">{t("siteAssistant.trials.recent")}</h2>
          <button type="button" className={quiet} onClick={() => void load()}>
            {t("siteAssistant.trials.refresh")}
          </button>
        </div>
        {trials?.length === 0 && <p className="pb-2 text-slate-500">{t("siteAssistant.trials.none")}</p>}
        <div className="space-y-2">
          {(trials ?? []).map((x, i) => (
            <Fold
              key={x.id}
              open={i === 0 && x.state === "done"}
              testId={`trial-${x.id}`}
              title={x.question}
              meta={[
                tk(`siteAssistant.locales.${x.locale}`),
                x.topic ? tk(`siteAssistant.trials.topics.${x.topic}`) : null,
                x.model,
                when(x.requestedAt),
              ]
                .filter(Boolean)
                .join(" · ")}
              aside={<Badge tone={tone(x.state)}>{tk(`siteAssistant.trials.state.${x.state}`)}</Badge>}
            >
              {x.error && <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">{x.error}</p>}
              {x.answer && (
                <p className="whitespace-pre-wrap rounded-lg bg-slate-50 px-3 py-2 text-slate-800">{x.answer}</p>
              )}
              {x.found.length > 0 && (
                <div>
                  <p className="mb-1 text-xs font-medium text-slate-500">
                    {t("siteAssistant.trials.found", {
                      count: x.found.length,
                      used: x.found.filter((f) => f.used).length,
                    })}
                  </p>
                  <ol className="space-y-1">
                    {x.found.map((f, j) => (
                      <li key={j} className="flex flex-wrap items-center gap-2">
                        <span
                          className={`w-4 text-center ${f.used ? "text-emerald-700" : "text-slate-300"}`}
                          aria-label={f.used ? t("siteAssistant.trials.used") : t("siteAssistant.trials.notUsed")}
                        >
                          {f.used ? "✓" : "·"}
                        </span>
                        <Badge tone={sourceKind(f.source) === "memory" ? "brand" : "slate"}>
                          {tk(`siteAssistant.trials.kinds.${sourceKind(f.source)}`)}
                        </Badge>
                        <span className={f.used ? "font-medium" : "text-slate-600"}>{f.title}</span>
                        {f.url && <span className="break-all text-xs text-slate-400">{f.url}</span>}
                      </li>
                    ))}
                  </ol>
                </div>
              )}
              {(x.state === "waiting" || x.state === "working") && (
                <p className="text-slate-500">{t("siteAssistant.trials.working")}</p>
              )}
            </Fold>
          ))}
        </div>
      </section>
    </div>
  );
}
