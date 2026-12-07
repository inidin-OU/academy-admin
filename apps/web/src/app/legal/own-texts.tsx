"use client";

/** A document's own texts per language with their edit, remove and translate buttons, apart from the source settings. */
import { useState } from "react";
import { useConfirm, useDialog } from "@/components/dialog";
import { field, quiet, when } from "@/components/shell";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { EditText } from "./edit-text";
import { languageLabel, languageName, type Act, type Editing, type Key, type OwnTextRow, type Reload } from "./model";
import { Translate } from "./translate";

/** A document's own texts: one per language, each written in a pop-up in Markdown with a preview, and DeepL in another. */
export function OwnTexts({
  doc,
  rows,
  deepl,
  busy,
  write,
  act,
  reload,
}: {
  doc: Key;
  rows: OwnTextRow[];
  deepl: boolean;
  busy: boolean;
  write: boolean;
  act: Act;
  reload: Reload;
}) {
  const editor = useDialog<Editing>();
  const translate = useDialog();
  const ask = useConfirm();
  const [newLanguage, setNewLanguage] = useState("");

  async function open(language: string) {
    setNewLanguage("");
    const existing = rows.find((r) => r.language === language);
    if (!existing) {
      editor.show({ language, title: "", markdown: "" });
      return;
    }
    const r = await act(() => api<{ title: string | null; markdown: string }>(`/legal/texts/${doc}/${language}`));
    if (r) editor.show({ language, title: r.title ?? "", markdown: r.markdown });
  }
  async function remove(language: string) {
    if (
      !(await ask.confirm({
        title: t("legal.own.removeTitle", { language: languageLabel(language) }),
        body: t("legal.own.confirmRemove"),
        confirmLabel: t("legal.own.remove"),
        danger: true,
      }))
    )
      return;
    void act(() => api(`/legal/texts/${doc}/${language}`, undefined, "DELETE"));
  }

  return (
    <div className="space-y-3">
      {ask.element}
      {rows.length === 0 && <p className="text-slate-500">{t("legal.own.none")}</p>}
      <ul className="divide-y divide-slate-100">
        {rows.map((x) => (
          <li key={x.language} className="flex flex-wrap items-center gap-3 py-2">
            <span className="w-28 font-medium">
              {languageName(x.language)} <span className="font-mono text-xs text-slate-500">{x.language}</span>
            </span>
            <span className="flex-1">
              {x.title ?? t(`legal.keys.${doc}` as MessageKey)}
              {x.translatedFrom && (
                <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                  {t("legal.own.translatedFrom", { language: languageName(x.translatedFrom) })}
                </span>
              )}
            </span>
            <span className="text-slate-500">{when(x.updatedAt)}</span>
            {write && (
              <button type="button" className={quiet} disabled={busy} onClick={() => void open(x.language)}>
                {t("legal.own.edit")}
              </button>
            )}
            {write && (
              <button type="button" className={quiet} disabled={busy} onClick={() => void remove(x.language)}>
                {t("legal.own.remove")}
              </button>
            )}
          </li>
        ))}
      </ul>
      {write && (
        <div className="flex flex-wrap items-center gap-2">
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const l = newLanguage.trim().toLowerCase();
              if (/^[a-z]{2}$/.test(l)) void open(l);
            }}
          >
            <input
              className={`${field} w-20 font-mono`}
              value={newLanguage}
              maxLength={2}
              onChange={(e) => setNewLanguage(e.target.value)}
              placeholder={rows.some((r) => r.language === "en") ? "de" : "en"}
              aria-label={t("legal.own.language")}
            />
            <button className={quiet} disabled={!/^[a-zA-Z]{2}$/.test(newLanguage.trim())}>
              {t("legal.own.add")}
            </button>
          </form>
          {rows.length > 0 && (
            <button type="button" className={`${quiet} ml-auto`} disabled={busy} onClick={() => translate.show()}>
              {t("legal.translate.title")}
            </button>
          )}
        </div>
      )}
      {editor.value && <EditText doc={doc} start={editor.value} onClose={editor.close} reload={reload} />}
      {translate.open && <Translate doc={doc} rows={rows} deepl={deepl} onClose={translate.close} reload={reload} />}
    </div>
  );
}
