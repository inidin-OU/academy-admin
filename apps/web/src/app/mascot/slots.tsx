"use client";

/** The pictures tab: every slot of the portal by group, replaced, removed or given alt texts one at a time. */
import { useState } from "react";
import { Dialog, useConfirm, useDialog } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { More } from "@/components/parts";
import { Alert, quiet } from "@/components/shell";
import { api } from "@/lib/api";
import { locale, t } from "@/lib/i18n";
import { TextsPerLanguage } from "@/components/texts-per-language";
import { languageList } from "@/lib/texts-per-language";
import { fileUrl, GROUPS, otherName, send, translate, type Act, type View } from "./model";

/**
 * Every slot the portal knows, folded by group: its picture or what the portal shows instead, and
 * what can be done with it. The alt texts open in a pop-up.
 */
export function Slots({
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
  const editing = useDialog<string>();
  const ask = useConfirm();
  const [problem, setProblem] = useState<string | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const has = new Set(view.live?.slots ?? []);
  const fallback = (chain: string[]) => chain.find((s) => has.has(s)) ?? t("mascot.neutral");
  const slot = editing.value;

  async function replace(slot: string, file: File) {
    setProblem(null);
    setWorking(slot);
    try {
      const r = await send(`/mascot/slots/${encodeURIComponent(slot)}`, "PUT", file);
      if (!r.ok) setProblem(`${slot}: ${r.message}`);
    } finally {
      setWorking(null);
      await reload();
    }
  }
  async function remove(slot: string, chain: string[]) {
    if (
      !(await ask.confirm({
        title: t("mascot.removeSlot"),
        body: t("mascot.confirmRemoveSlot", { slot, fallback: fallback(chain) }),
        danger: true,
      }))
    )
      return;
    void act(() => api(`/mascot/slots/${encodeURIComponent(slot)}`, undefined, "DELETE"));
  }

  return (
    <section className="space-y-3 text-sm">
      {ask.element}
      {view.live ? (
        <p className="text-slate-500">
          {t("mascot.liveSummary", {
            slots: view.live.slots.length,
            speech: view.live.speech.length,
            files: view.live.files.length,
            kb: Math.round(view.live.bytes / 1024),
            languages: view.live.languages.join(", ") || "—",
          })}
        </p>
      ) : (
        <p className="text-slate-500">{t("mascot.none")}</p>
      )}
      {admin && <More text={t("mascot.slotHint")} />}
      <Alert text={problem} />
      {GROUPS.map((group) => {
        const slots = view.registry.slots.filter((s) => s.group === group);
        const filled = slots.filter((s) => !!view.live?.previews[s.key]).length;
        return (
          <Fold
            key={group}
            id={group}
            card
            title={t(`mascot.groups.${group}`)}
            meta={t("mascot.filled", { n: filled, of: slots.length })}
            tone={filled < slots.length ? "warn" : "default"}
          >
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-3">
              {slots.map((s) => {
                const preview = view.live?.previews[s.key];
                return (
                  <li key={s.key} className="flex flex-col gap-1 rounded-lg border border-slate-200 p-2 text-center">
                    {preview ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={fileUrl(view, preview)}
                        alt={view.live?.alt[s.key]?.en ?? ""}
                        loading="lazy"
                        className="mx-auto size-20 object-contain"
                      />
                    ) : (
                      <span className="mx-auto flex size-20 flex-col items-center justify-center rounded-lg bg-slate-50 text-xs text-slate-500">
                        <span className="font-medium">{t("mascot.empty")}</span>
                        <span>{t("mascot.fallsBack", { slot: fallback(s.fallbacks) })}</span>
                      </span>
                    )}
                    <code className="block truncate text-xs text-slate-500" title={s.key}>
                      {s.key}
                    </code>
                    {admin && (
                      <span className="flex flex-wrap justify-center gap-1">
                        <label className={`${quiet} cursor-pointer px-2 py-1 text-xs`}>
                          {working === s.key ? "…" : t("mascot.replace")}
                          <input
                            type="file"
                            className="hidden"
                            accept="image/png,image/webp,image/jpeg"
                            disabled={busy || !!working}
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) void replace(s.key, f);
                              e.target.value = "";
                            }}
                          />
                        </label>
                        {preview && (
                          <>
                            <button
                              type="button"
                              className={`${quiet} px-2 py-1 text-xs`}
                              disabled={busy || !view.live?.alt[s.key]}
                              onClick={() => editing.show(s.key)}
                            >
                              {t("mascot.editAlt")}
                            </button>
                            <button
                              type="button"
                              className={`${quiet} px-2 py-1 text-xs`}
                              disabled={busy}
                              onClick={() => void remove(s.key, s.fallbacks)}
                            >
                              {t("mascot.removeSlot")}
                            </button>
                          </>
                        )}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </Fold>
        );
      })}
      <Dialog
        {...editing.props}
        title={t("mascot.editAlt")}
        description={slot ? <code>{slot}</code> : undefined}
        size="lg"
      >
        {slot && view.live?.alt[slot] && (
          <AltEditor view={view} slot={slot} alt={view.live.alt[slot]!} busy={busy} act={act} close={editing.close} />
        )}
      </Dialog>
    </section>
  );
}

/** A slot's alt texts per language, in the pop-up; saving closes it. */
function AltEditor({
  view,
  slot,
  alt,
  busy,
  act,
  close,
}: {
  view: View;
  slot: string;
  alt: Record<string, string>;
  busy: boolean;
  act: Act;
  close: () => void;
}) {
  return (
    <TextsPerLanguage
      languages={languageList(view.registry.languages, alt, otherName)}
      texts={alt}
      origin={view.live?.altOrigin[slot]}
      preferred={locale}
      max={view.limits.alt}
      multiline={false}
      required={["en"]}
      readOnly={false}
      deepl={view.deepl}
      busy={busy}
      translate={translate("alt")}
      hint={t("mascot.altHint")}
      saveLabel={t("mascot.save")}
      cancel={close}
      save={(texts, origin) =>
        void act(async () => {
          await api(`/mascot/slots/${encodeURIComponent(slot)}/alt`, undefined, "PUT", { alt: texts, origin });
          close();
        })
      }
    />
  );
}
