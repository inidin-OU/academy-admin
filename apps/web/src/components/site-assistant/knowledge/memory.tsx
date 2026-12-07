"use client";

/** The knowledge's memory card: questions with the answers the assistant gives, in every language. */
import { useState } from "react";
import { Dialog, Fold } from "@/components/fold";
import { danger, field, quiet, when } from "@/components/shell";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { LOCALES, type MemoryEntry } from "@/lib/site-assistant";
import { Badge, tk } from "../shared";
import { K, usedLine, type Part } from "./common";
import { MemoryForm } from "./memory-form";

/** The memory: answers kept by hand, their translations, pinning; added and changed in a dialog. */
export function Memory({ view, write, busy, run, error }: Part) {
  const list = view.memory ?? [];
  const days = view.useDays ?? 30;
  const [editing, setEditing] = useState<MemoryEntry | "new" | null>(null);
  const [filter, setFilter] = useState("");
  const pinned = list.filter((m) => m.pinned).length;
  const q = filter.trim().toLowerCase();
  const shown = q ? list.filter((m) => `${m.question} ${m.answer}`.toLowerCase().includes(q)) : list;
  return (
    <Fold
      card
      testId="knowledge-memory"
      title={t("siteAssistant.knowledge.memory.title")}
      meta={t("siteAssistant.knowledge.memory.summary", { count: list.length, pinned, max: view.limits?.pinned ?? 10 })}
      aside={
        write && (
          <button type="button" className={quiet} onClick={() => setEditing("new")}>
            + {t("siteAssistant.knowledge.memory.add")}
          </button>
        )
      }
    >
      <p className="text-xs text-slate-500">{t("siteAssistant.knowledge.memory.intro")}</p>
      {!view.deepl && <p className="text-xs text-amber-800">{t("siteAssistant.knowledge.memory.noDeepl")}</p>}
      {list.length > 5 && (
        <input
          className={`${field} w-full max-w-sm`}
          type="search"
          placeholder={t("siteAssistant.knowledge.memory.filter")}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      )}
      <div className="space-y-2">
        {list.length === 0 && <p className="py-2 text-slate-500">{t("siteAssistant.knowledge.memory.none")}</p>}
        {shown.map((m) => {
          const languages = [m.language, ...LOCALES.filter((l) => l !== m.language && m.translations[l])];
          return (
            <Fold
              key={m.id}
              testId={`memory-${m.id}`}
              title={m.question}
              meta={[
                tk(`siteAssistant.locales.${m.language}`),
                t("siteAssistant.knowledge.memory.languages", { count: languages.length, all: LOCALES.length }),
                usedLine(m.uses, days),
              ]
                .filter(Boolean)
                .join(" · ")}
              aside={
                <>
                  {m.pinned && <Badge tone="brand">{t("siteAssistant.knowledge.memory.pinned")}</Badge>}
                  {!m.enabled && <Badge>{t("siteAssistant.knowledge.off")}</Badge>}
                </>
              }
            >
              <p className="whitespace-pre-wrap text-slate-800">{m.answer}</p>
              {m.link && (
                <p className="text-xs text-slate-500">
                  {t("siteAssistant.knowledge.memory.linkLine", { link: m.link })}
                </p>
              )}
              <Fold
                title={t("siteAssistant.knowledge.memory.translations")}
                meta={LOCALES.map((l) => `${l}${l === m.language || m.translations[l] ? " ✓" : " –"}`).join("  ")}
              >
                <div className="space-y-2">
                  {LOCALES.filter((l) => l !== m.language).map((l) => (
                    <div key={l}>
                      <p className="text-xs font-medium text-slate-500">{tk(`siteAssistant.locales.${l}`)}</p>
                      {m.translations[l] ? (
                        <>
                          <p className="font-medium">{m.translations[l]!.question}</p>
                          <p className="whitespace-pre-wrap">{m.translations[l]!.answer}</p>
                        </>
                      ) : (
                        <p className="text-slate-500">{t("siteAssistant.knowledge.memory.notTranslated")}</p>
                      )}
                    </div>
                  ))}
                </div>
              </Fold>
              <p className="text-xs text-slate-400">
                {t("siteAssistant.savedBy", { date: when(m.updatedAt), name: m.updatedBy ?? "—" })}
              </p>
              {write && (
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={quiet} onClick={() => setEditing(m)}>
                    {t("siteAssistant.connections.change")}
                  </button>
                  {view.deepl && (
                    <button
                      type="button"
                      className={quiet}
                      disabled={busy}
                      onClick={() => void run(() => api(`${K}/memory/${m.id}/translate`, {}))}
                    >
                      {t("siteAssistant.knowledge.memory.translateAgain")}
                    </button>
                  )}
                  <button
                    type="button"
                    className={danger}
                    disabled={busy}
                    onClick={() =>
                      window.confirm(t("siteAssistant.knowledge.memory.removeConfirm")) &&
                      void run(() => api(`${K}/memory/${m.id}`, undefined, "DELETE"))
                    }
                  >
                    {t("siteAssistant.remove")}
                  </button>
                </div>
              )}
            </Fold>
          );
        })}
      </div>
      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        size="lg"
        title={editing === "new" ? t("siteAssistant.knowledge.memory.add") : t("siteAssistant.knowledge.memory.change")}
      >
        {editing !== null && (
          <MemoryForm
            memory={editing === "new" ? undefined : editing}
            deepl={!!view.deepl}
            busy={busy}
            run={run}
            error={error ?? null}
            onDone={() => setEditing(null)}
          />
        )}
      </Dialog>
    </Fold>
  );
}
