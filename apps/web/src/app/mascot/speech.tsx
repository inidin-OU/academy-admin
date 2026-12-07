"use client";

/** The speech tab: each speech loop's preview, replaced from its folder or removed. */
import { useState } from "react";
import { useConfirm } from "@/components/dialog";
import { More } from "@/components/parts";
import { Alert, card, quiet } from "@/components/shell";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { fileUrl, send, speechBody, type Act, type View } from "./model";

/** The speech loops: a preview of each, replaced from its folder, or removed. Shown only on its tab, so the loops play only there. */
export function Speech({
  view,
  admin,
  busy,
  act,
  reload,
}: {
  view: View;
  admin: boolean;
  busy: boolean;
  act: Act;
  reload: () => Promise<unknown>;
}) {
  const ask = useConfirm();
  const [problem, setProblem] = useState<string | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const loops = new Map((view.live?.loops ?? []).map((l) => [l.variant, l]));

  async function replace(variant: string, list: FileList) {
    setProblem(null);
    const own = Array.from(list).filter((f) => (f.webkitRelativePath || f.name).split("/").length <= 2);
    const one = (test: (n: string) => boolean) => {
      const found = own.filter((f) => test(f.name.toLowerCase()));
      return found.length === 1 ? found[0] : undefined;
    };
    const webm = one((n) => n.endsWith(".webm"));
    const sprite = one((n) => n.endsWith(".sprite.webp")) ?? one((n) => n.endsWith(".webp"));
    const timing = one((n) => n === "timing.json");
    if (!webm || !sprite || !timing) return setProblem(`${variant}: ${t("mascot.skippedSpeech")}`);
    setWorking(variant);
    try {
      const body = await speechBody({ webm, sprite, timing });
      const r =
        typeof body === "string"
          ? { ok: false as const, message: body }
          : await send(`/mascot/speech/${encodeURIComponent(variant)}`, "PUT", body);
      if (!r.ok) setProblem(`${variant}: ${r.message}`);
    } finally {
      setWorking(null);
      await reload();
    }
  }
  async function remove(variant: string) {
    if (
      !(await ask.confirm({
        title: t("mascot.removeSlot"),
        body: t("mascot.confirmRemoveSpeech", { variant }),
        danger: true,
      }))
    )
      return;
    void act(() => api(`/mascot/speech/${encodeURIComponent(variant)}`, undefined, "DELETE"));
  }

  return (
    <section className={`${card} space-y-3 px-4 py-4 text-sm`}>
      {ask.element}
      <h2 className="font-semibold">{t("mascot.speech")}</h2>
      {admin && <More text={t("mascot.speechHint")} />}
      <Alert text={problem} />
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3">
        {view.registry.speech.map((variant) => {
          const loop = loops.get(variant);
          return (
            <li key={variant} className="flex flex-col gap-1 rounded-lg border border-slate-200 p-2 text-center">
              {loop ? (
                <video
                  src={fileUrl(view, loop.webm)}
                  muted
                  loop
                  autoPlay
                  playsInline
                  className="mx-auto size-24 object-contain"
                  aria-hidden="true"
                />
              ) : (
                <span className="mx-auto flex size-24 items-center justify-center rounded-lg bg-slate-50 text-xs font-medium text-slate-500">
                  {t("mascot.speechEmpty")}
                </span>
              )}
              <code className="block text-xs text-slate-500">{variant}</code>
              {loop && (
                <span className="text-xs text-slate-500">
                  {t("mascot.speechFrames", {
                    frames: loop.frames.length,
                    ms: loop.frames.reduce((s, f) => s + f.ms, 0),
                    size: loop.size,
                  })}
                </span>
              )}
              {admin && (
                <span className="flex flex-wrap justify-center gap-1">
                  <label className={`${quiet} cursor-pointer px-2 py-1 text-xs`}>
                    {working === variant ? "…" : t("mascot.replace")}
                    <input
                      type="file"
                      className="hidden"
                      multiple
                      disabled={busy || !!working}
                      {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
                      onChange={(e) => {
                        const l = e.target.files;
                        if (l?.length) void replace(variant, l);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  {loop && (
                    <button
                      type="button"
                      className={`${quiet} px-2 py-1 text-xs`}
                      disabled={busy}
                      onClick={() => void remove(variant)}
                    >
                      {t("mascot.removeSlot")}
                    </button>
                  )}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
