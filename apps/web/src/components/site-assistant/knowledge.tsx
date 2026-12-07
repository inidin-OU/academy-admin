"use client";

/**
 * The website assistant's knowledge: what it answers from. The cards (the site's own sources and own
 * websites, links, memory) are parts of their own under site-assistant/knowledge/.
 */
import { useState } from "react";
import { Alert } from "@/components/shell";
import { t } from "@/lib/i18n";
import { tk, useRun } from "./shared";
import type { View } from "./knowledge/common";
import { Links } from "./knowledge/links";
import { Memory } from "./knowledge/memory";
import { Builtin, Domains } from "./knowledge/sources";

/**
 * Knowledge: what the assistant answers from. Four closed cards (the site's own sources, own
 * websites, links, memory), each with its summary; a row per item that opens its details; adding
 * and changing in a dialog.
 */
export function Knowledge({ view, write, onView }: { view: View; write: boolean; onView: (v: View) => void }) {
  const { busy, error, run } = useRun(onView);
  const [notice, setNotice] = useState<string | null>(null);
  const save = (fn: () => Promise<View>) =>
    run(async () => {
      const v = await fn();
      const missing = v.untranslated ?? [];
      // Without DeepL the memory card says so itself.
      const languages = missing.filter((l) => l !== "deepl_not_configured");
      setNotice(
        languages.length
          ? t("siteAssistant.knowledge.memory.someUntranslated", {
              languages: languages.map((l) => tk(`siteAssistant.locales.${l}`)).join(", "),
            })
          : null,
      );
      return v;
    });
  if (!view.available)
    return (
      <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
        {t("siteAssistant.knowledge.unavailable")}
      </p>
    );
  const days = view.useDays ?? 30;
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">{t("siteAssistant.knowledge.intro", { days })}</p>
      <Alert text={error} />
      {notice && (
        <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {notice}
        </p>
      )}
      <Builtin view={view} write={write} busy={busy} run={save} />
      <Domains view={view} write={write} busy={busy} run={save} error={error} />
      <Links view={view} write={write} busy={busy} run={save} error={error} />
      <Memory view={view} write={write} busy={busy} run={save} error={error} />
    </div>
  );
}
