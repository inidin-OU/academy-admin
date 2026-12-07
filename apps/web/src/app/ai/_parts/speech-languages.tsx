"use client";

/** Languages and use: which languages the assistants speak on this AI. */
import { card, heading } from "@/components/shell";
import type { SetupView, SpeechLanguages } from "@/lib/ai";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { useEffect, useState } from "react";
import { tk, vendorName } from "./common";

/** Which languages the assistants speak on the platform's AI: those a provider reading the companion's answers reads. */
export function SpeechLanguagesCard({ setup }: { setup: SetupView }) {
  const [view, setView] = useState<SpeechLanguages | null>(null);
  useEffect(() => {
    let live = true;
    api<SpeechLanguages>("/ai/speech-languages").then(
      (v) => live && setView(v),
      () => live && setView(null),
    );
    return () => {
      live = false;
    };
  }, [setup]);
  if (!view) return null;
  return (
    <section className={`${card} space-y-3 px-4 py-4 text-sm`}>
      <div>
        <h2 className={heading}>{t("ai.speechLanguages.title")}</h2>
        <p className="text-slate-500">{t(view.speech ? "ai.speechLanguages.hint" : "ai.speechLanguages.noSpeech")}</p>
      </div>
      {view.speech && (
        <ul className="grid gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
          {view.languages.map((l) => (
            <li key={l.code} className="flex justify-between gap-2">
              <span>{tk(`ai.languages.${l.code}`)}</span>
              <span className={l.reads ? "text-slate-500" : "text-amber-800"}>
                {l.reads ? l.vendors.map(vendorName).join(", ") : t("ai.speechLanguages.english")}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
