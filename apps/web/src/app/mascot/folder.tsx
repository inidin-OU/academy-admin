"use client";

/** The upload tab's folder of pictures named by their slots, sent into a draft and made live together. */
import { useState } from "react";
import { Fold } from "@/components/fold";
import { More } from "@/components/parts";
import { Alert, card } from "@/components/shell";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { planFolder, type FolderPlan } from "@/lib/mascot";
import { send, speechBody, type Outcome, type View } from "./model";
import { Failures, FolderPicker } from "./pickers";

const SKIPPED: Record<FolderPlan<File>["skipped"][number]["reason"], Parameters<typeof t>[0]> = {
  unknown: "mascot.skippedUnknown",
  twice: "mascot.skippedTwice",
  speech: "mascot.skippedSpeech",
  folder: "mascot.skippedFolder",
};

/** A folder of pictures named by their slots: into a draft one by one, live together at the end. */
export function Folder({ view, reload }: { view: View; reload: () => Promise<unknown> }) {
  const [plan, setPlan] = useState<FolderPlan<File> | null>(null);
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function sendFolder(list: FileList) {
    const p = planFolder(
      Array.from(list),
      view.registry.slots.map((s) => s.key),
      view.registry.speech,
    );
    setPlan(p);
    setOutcomes([]);
    setResult(null);
    setProblem(null);
    if (!p.pictures.length && !p.speech.length) return setResult(t("mascot.folderNothing"));
    setSending(true);
    try {
      const started = await send("/mascot/draft", "POST", {});
      if (!started.ok) return setProblem(started.message);
      const done: Outcome[] = [];
      const note = (o: Outcome) => {
        done.push(o);
        setOutcomes((x) => [...x, o]);
      };
      for (const { slot, file } of p.pictures) {
        const r = await send(`/mascot/draft/slots/${encodeURIComponent(slot)}`, "PUT", file);
        note(r.ok ? { name: file.name, ok: true } : { name: file.name, ok: false, message: r.message });
      }
      for (const s of p.speech) {
        const name = `speech.${s.variant}/`;
        const body = await speechBody(s);
        const r =
          typeof body === "string"
            ? { ok: false as const, message: body }
            : await send(`/mascot/draft/speech/${encodeURIComponent(s.variant)}`, "PUT", body);
        note(r.ok ? { name, ok: true } : { name, ok: false, message: r.message });
      }
      const taken = done.filter((o) => o.ok).length;
      if (!taken) {
        // swallow-ok: a draft left behind is replaced by the next upload; the page says nothing was taken either way
        await api("/mascot/draft", undefined, "DELETE").catch(() => null);
        return setResult(t("mascot.folderNothing"));
      }
      const skipped = [...p.skipped.map((s) => s.path), ...done.filter((o) => !o.ok).map((o) => o.name)];
      const live = await send("/mascot/draft/live", "POST", { skipped });
      if (!live.ok) return setProblem(live.message);
      setResult(t("mascot.folderDone", { done: taken }));
    } finally {
      setSending(false);
      await reload();
    }
  }

  const total = plan ? plan.pictures.length + plan.speech.length : 0;
  return (
    <section className={`${card} space-y-3 px-4 py-4 text-sm`}>
      <h2 className="font-semibold">{t("mascot.folder")}</h2>
      <More text={t("mascot.folderHint")} />
      <FolderPicker label={t("mascot.chooseFolder")} disabled={sending} onPick={(l) => void sendFolder(l)} />
      <Alert text={problem} />
      {plan && (
        <div className="space-y-1" aria-live="polite">
          <p>
            {t("mascot.folderPlan", {
              pictures: plan.pictures.length,
              speech: plan.speech.length,
              skipped: plan.skipped.length,
            })}
          </p>
          {total > 0 && <progress className="w-full" max={total} value={outcomes.length} />}
          {result && <p className="text-emerald-700">{result}</p>}
          {outcomes.some((o) => !o.ok) && <p className="font-medium">{t("mascot.folderFailed")}</p>}
          <Failures list={outcomes.filter((o) => !o.ok)} />
          {plan.skipped.length > 0 && (
            <Fold title={t("mascot.skipped")} meta={String(plan.skipped.length)}>
              <ul className="list-disc pl-5 text-slate-600">
                {plan.skipped.map((s) => (
                  <li key={s.path}>
                    <code>{s.path}</code>: {t(SKIPPED[s.reason])}
                  </li>
                ))}
              </ul>
            </Fold>
          )}
        </div>
      )}
    </section>
  );
}
