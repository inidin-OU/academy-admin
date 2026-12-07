"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

interface Body {
  objectives: string[];
  explanation: string;
  examples: { key: string; title: string; files?: Record<string, string>; expected?: string }[];
  exercises: { key: string; title: string; task: string }[];
  mistakes: { title: string; symptom: string; fix: string }[];
  questions: { key: string; prompt: string; options: string[]; correct: number[]; why: string }[];
}
interface Version {
  id: string;
  status: string;
  gaps: string[];
  body: Body;
}

/**
 * A module read as a learner would meet it, block after block: goals, explanation, examples with
 * their code, exercises, common mistakes and questions; the newest version of each block, whatever
 * its state, so the module can serve as the reference before it is approved.
 */
export function ModuleReader({ blocks }: { blocks: { number: string; title: string; versionId: string | null }[] }) {
  return (
    <div className="space-y-6 rounded-2xl border border-slate-200 bg-white px-6 py-5">
      {blocks.map((b) => (
        <article key={b.number} className="space-y-3">
          <h4 className="text-base font-semibold">
            {b.number} {b.title}
          </h4>
          {b.versionId ? (
            <BlockText id={b.versionId} />
          ) : (
            <p className="text-sm text-slate-500">{t("kits.reader.notWritten")}</p>
          )}
        </article>
      ))}
    </div>
  );
}

function BlockText({ id }: { id: string }) {
  const [v, setV] = useState<Version | null>(null);
  useEffect(() => {
    void api<{ version: Version }>(`/kits/versions/${id}`).then(
      (r) => setV(r.version),
      () => setV(null),
    );
  }, [id]);
  if (!v) return <p className="text-sm text-slate-400">{t("kits.reader.loading")}</p>;
  const b = v.body;
  return (
    <div className="space-y-3 text-sm leading-relaxed text-slate-800">
      {v.status !== "approved" && (
        <p className="text-xs text-amber-800">
          {t("kits.reader.draft")}
          {v.gaps.length > 0 && ` · ${v.gaps.map((g) => t(`kits.gaps.${g}` as never)).join(", ")}`}
        </p>
      )}
      {b.objectives.length > 0 && (
        <ul className="list-disc pl-5 text-slate-600">
          {b.objectives.map((o) => (
            <li key={o}>{o}</li>
          ))}
        </ul>
      )}
      <div className="whitespace-pre-wrap">{b.explanation}</div>
      {b.examples.length > 0 && (
        <section className="space-y-2">
          <h5 className="font-semibold">{t("kits.reader.examples")}</h5>
          {b.examples.map((e) => (
            <div key={e.key} className="space-y-1">
              <p className="font-medium">{e.title}</p>
              {Object.entries(e.files ?? {}).map(([name, code]) => (
                <div key={name}>
                  <p className="text-xs text-slate-500">{name}</p>
                  <pre className="overflow-auto rounded bg-slate-900 p-3 text-xs text-slate-100">{code}</pre>
                </div>
              ))}
              {e.expected && (
                <>
                  <p className="text-xs text-slate-500">{t("kits.reader.output")}</p>
                  <pre className="overflow-auto rounded bg-slate-100 p-2 text-xs">{e.expected}</pre>
                </>
              )}
            </div>
          ))}
        </section>
      )}
      {b.exercises.length > 0 && (
        <section className="space-y-1">
          <h5 className="font-semibold">{t("kits.reader.exercises")}</h5>
          {b.exercises.map((x) => (
            <div key={x.key}>
              <p className="font-medium">{x.title}</p>
              <p className="whitespace-pre-wrap text-slate-700">{x.task}</p>
            </div>
          ))}
        </section>
      )}
      {b.mistakes.length > 0 && (
        <section className="space-y-1">
          <h5 className="font-semibold">{t("kits.reader.mistakes")}</h5>
          <ul className="list-disc space-y-1 pl-5">
            {b.mistakes.map((m) => (
              <li key={m.title}>
                <span className="font-medium">{m.title}:</span> {m.symptom} → {m.fix}
              </li>
            ))}
          </ul>
        </section>
      )}
      {b.questions.length > 0 && (
        <section className="space-y-1">
          <h5 className="font-semibold">{t("kits.reader.questions")}</h5>
          <ol className="list-decimal space-y-1 pl-5">
            {b.questions.map((q) => (
              <li key={q.key}>
                {q.prompt}
                <ul className="pl-4 text-slate-600">
                  {q.options.map((o, i) => (
                    <li key={i}>
                      {q.correct.includes(i) ? "✓ " : "· "}
                      {o}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
