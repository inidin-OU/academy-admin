"use client";

import { useEffect, useState } from "react";
import { Alert, button, field, quiet, useMay } from "@/components/shell";
import { Fold } from "@/components/fold";
import { More } from "@/components/parts";
import { api, ApiError } from "@/lib/api";
import { errorText, t } from "@/lib/i18n";

interface Limits {
  firstOutputS: number;
  pauseS: number;
}
interface Streaming {
  cloud: Limits;
  ownServer: Limits;
}
interface View {
  streaming: Streaming;
  defaults: Streaming;
}
const KINDS = ["cloud", "ownServer"] as const;
const FIELDS = ["firstOutputS", "pauseS"] as const;
const MIN = 10;
const MAX = 900;

/**
 * How long a streamed AI answer may stay silent (the portal's ADR 0544): per kind of server, until
 * the model's first sign of output and the longest pause after it. Saved together; the portal
 * takes it within a minute.
 */
export function StreamingCard() {
  const write = useMay("ai");
  const [view, setView] = useState<View | null>(null);
  const [draft, setDraft] = useState<Streaming | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<View>("/ai/streaming")
      .then(setView)
      .catch((e: unknown) => setError(errorText(e instanceof ApiError ? e.code : "error")));
  }, []);
  if (!view) return <Alert text={error} />;
  const shown = draft ?? view.streaming;
  const valid = KINDS.every((k) =>
    FIELDS.every((f) => Number.isInteger(shown[k][f]) && shown[k][f] >= MIN && shown[k][f] <= MAX),
  );
  const set = (k: (typeof KINDS)[number], f: (typeof FIELDS)[number], v: string) => {
    setSaved(false);
    setDraft({ ...shown, [k]: { ...shown[k], [f]: Number(v) } });
  };
  async function save() {
    setBusy(true);
    setError(null);
    try {
      setView(await api<View>("/ai/streaming", undefined, "PUT", shown));
      setDraft(null);
      setSaved(true);
    } catch (e) {
      setError(errorText(e instanceof ApiError ? e.code : "error"));
    } finally {
      setBusy(false);
    }
  }
  const meta = KINDS.map((k) =>
    t(`ai.streaming.meta.${k}`, { first: view.streaming[k].firstOutputS, pause: view.streaming[k].pauseS }),
  ).join(" · ");
  return (
    <Fold id="ai-streaming" testId="ai-streaming" title={t("ai.streaming.title")} meta={meta}>
      <More text={t("ai.streaming.hint")} className="text-xs text-slate-500" />
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("ai.streaming.title")}</caption>
          <thead>
            <tr className="text-left text-xs text-slate-500">
              <th className="py-1 pr-3 font-medium">{t("ai.streaming.kind")}</th>
              {FIELDS.map((f) => (
                <th key={f} className="py-1 pr-3 font-medium">
                  {t(`ai.streaming.fields.${f}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {KINDS.map((k) => (
              <tr key={k}>
                <th scope="row" className="py-1 pr-3 text-left font-normal">
                  <span className="font-medium">{t(`ai.streaming.kinds.${k}`)}</span>
                  <span className="block text-xs text-slate-500">{t(`ai.streaming.kindHints.${k}`)}</span>
                </th>
                {FIELDS.map((f) => (
                  <td key={f} className="py-1 pr-3">
                    <label className="flex items-center gap-2">
                      <span className="sr-only">{`${t(`ai.streaming.kinds.${k}`)}: ${t(`ai.streaming.fields.${f}`)}`}</span>
                      <input
                        className={`${field} w-24`}
                        type="number"
                        min={MIN}
                        max={MAX}
                        step={1}
                        disabled={!write || busy}
                        value={String(shown[k][f])}
                        onChange={(e) => set(k, f, e.target.value)}
                      />
                      {t("ai.streaming.seconds")}
                    </label>
                    <span className="block text-xs text-slate-500">
                      {t("ai.streaming.default", { value: view.defaults[k][f] })}
                    </span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!valid && <p className="text-xs text-amber-800">{t("ai.streaming.range", { min: MIN, max: MAX })}</p>}
      {write && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={button} disabled={busy || !draft || !valid} onClick={() => void save()}>
            {t("ai.streaming.save")}
          </button>
          {draft && (
            <button type="button" className={quiet} disabled={busy} onClick={() => setDraft(null)}>
              {t("ai.streaming.discard")}
            </button>
          )}
          {saved && <span className="text-sm text-emerald-700">{t("ai.streaming.saved")}</span>}
        </div>
      )}
      <Alert text={error} />
    </Fold>
  );
}
