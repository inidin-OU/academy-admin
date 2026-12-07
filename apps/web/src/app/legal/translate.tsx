"use client";

/** The DeepL pop-up of a document's own texts, a dialog of its own. */
import { useState } from "react";
import { FormDialog } from "@/components/dialog";
import { field } from "@/components/shell";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { LANGUAGES, languageLabel, type Key, type OwnTextRow, type Reload } from "./model";

/** DeepL in a pop-up: a text and its title from one language into others; hand-written texts stay unless asked. */
export function Translate({
  doc,
  rows,
  deepl,
  onClose,
  reload,
}: {
  doc: Key;
  rows: OwnTextRow[];
  deepl: boolean;
  onClose: () => void;
  reload: Reload;
}) {
  const written = rows.filter((r) => !r.translatedFrom);
  const [from, setFrom] = useState((written[0] ?? rows[0])!.language);
  const [to, setTo] = useState<string[]>([]);
  const [overwrite, setOverwrite] = useState(false);
  const targets = [...new Set([...LANGUAGES, ...rows.map((r) => r.language)])].filter((l) => l !== from);

  return (
    <FormDialog
      open
      onClose={onClose}
      title={t("legal.translate.title")}
      description={t(`legal.keys.${doc}` as MessageKey)}
      submitLabel={t("legal.translate.run")}
      disabled={!deepl || !to.length}
      onSubmit={async () => {
        const r = await api<{ outcome: { ok: boolean; skipped?: boolean }[] }>(`/legal/texts/${doc}/translate`, {
          from,
          to,
          overwrite,
        });
        await reload();
        return (
          <p className="text-slate-700">
            {t("legal.translate.done", {
              ok: String(r.outcome.filter((o) => o.ok).length),
              skipped: String(r.outcome.filter((o) => o.skipped).length),
              failed: String(r.outcome.filter((o) => !o.ok && !o.skipped).length),
            })}
          </p>
        );
      }}
    >
      {!deepl ? (
        <p className="text-slate-500">{t("legal.translate.noDeepl")}</p>
      ) : (
        <>
          <p className="text-xs text-slate-500">{t("legal.translate.note")}</p>
          <label className="flex items-center gap-2">
            <span className="text-slate-500">{t("legal.translate.from")}</span>
            <select
              className={field}
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
                setTo([]);
              }}
            >
              {rows.map((r) => (
                <option key={r.language} value={r.language}>
                  {languageLabel(r.language)}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="flex flex-wrap items-center gap-3">
            <legend className="mb-1 text-slate-500">{t("legal.translate.to")}</legend>
            {targets.map((l) => {
              const handWritten = rows.some((r) => r.language === l && !r.translatedFrom);
              return (
                <label key={l} className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={to.includes(l)}
                    onChange={(e) => setTo(e.target.checked ? [...to, l] : to.filter((x) => x !== l))}
                  />
                  <span className={handWritten && !overwrite ? "text-slate-400" : ""}>{l}</span>
                </label>
              );
            })}
          </fieldset>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />
            <span>{t("legal.translate.overwrite")}</span>
          </label>
        </>
      )}
    </FormDialog>
  );
}
