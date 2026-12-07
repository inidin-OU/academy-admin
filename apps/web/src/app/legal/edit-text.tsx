"use client";

/** The pop-up that writes one own text in Markdown with its preview, a dialog of its own. */
import { useState } from "react";
import { FormDialog } from "@/components/dialog";
import { Alert, field, quiet } from "@/components/shell";
import { api, ApiError } from "@/lib/api";
import { errorText, t, type MessageKey } from "@/lib/i18n";
import { withdrawalStart } from "@/lib/legal-blocks";
import { languageLabel, type Editing, type Key, type Reload } from "./model";

/** The editor in a pop-up over the whole page: heading, the Markdown, and its preview beside it. */
export function EditText({
  doc,
  start,
  onClose,
  reload,
}: {
  doc: Key;
  start: Editing;
  onClose: () => void;
  reload: Reload;
}) {
  const [editing, setEditing] = useState(start);
  const [preview, setPreview] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);

  async function togglePreview() {
    if (preview !== null) {
      setPreview(null);
      return;
    }
    setPreviewing(true);
    setPreviewError(null);
    try {
      setPreview((await api<{ html: string }>("/legal/preview", { markdown: editing.markdown })).html);
    } catch (err) {
      setPreviewError(errorText(err instanceof ApiError ? err.code : "error"));
    } finally {
      setPreviewing(false);
    }
  }

  return (
    <FormDialog
      open
      onClose={onClose}
      size="full"
      title={t("legal.own.editing", { language: languageLabel(editing.language) })}
      description={t(`legal.keys.${doc}` as MessageKey)}
      submitLabel={t("legal.save")}
      disabled={!editing.markdown.trim()}
      footerStart={
        <button
          type="button"
          className={quiet}
          disabled={previewing || !editing.markdown.trim()}
          onClick={() => void togglePreview()}
        >
          {preview === null ? t("legal.own.preview") : t("legal.own.hidePreview")}
        </button>
      }
      onSubmit={async () => {
        await api(`/legal/texts/${doc}/${editing.language}`, undefined, "PUT", {
          title: editing.title.trim() || null,
          markdown: editing.markdown,
        });
        await reload();
      }}
    >
      <label className="grid gap-1">
        <span className="font-medium">{t("legal.own.heading")}</span>
        <input
          className={field}
          value={editing.title}
          maxLength={200}
          onChange={(e) => setEditing({ ...editing, title: e.target.value })}
        />
      </label>
      <div className={`grid gap-3 ${preview !== null ? "lg:grid-cols-2" : ""}`}>
        <label className="grid content-start gap-1">
          <span className="font-medium">{t("legal.own.body")}</span>
          <span className="text-xs text-slate-500">{t("legal.own.format")}</span>
          <textarea
            className={`${field} font-mono`}
            rows={24}
            value={editing.markdown}
            onChange={(e) => {
              setEditing({ ...editing, markdown: e.target.value });
            }}
          />
        </label>
        {preview !== null && (
          <div
            className="legal-preview max-h-[70dvh] overflow-auto rounded-lg border border-slate-200 bg-white p-4"
            dangerouslySetInnerHTML={{ __html: preview }}
          />
        )}
      </div>
      {doc === "withdrawal" && !editing.markdown.trim() && (
        <button
          type="button"
          className={quiet}
          onClick={() => setEditing({ ...editing, ...withdrawalStart(editing.language, editing.title) })}
        >
          {t("legal.own.template")}
        </button>
      )}
      <Alert text={previewError} />
    </FormDialog>
  );
}
