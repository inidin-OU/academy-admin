"use client";

import { useEffect, useState } from "react";
import { Alert, field, quiet } from "@/components/shell";
import { FormDialog, type useDialog } from "@/components/dialog";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { Image, Images, RecipeFile } from "./types";

export function NewImageDialog({
  dialog,
  data,
  write,
  reload,
  onMade,
}: {
  dialog: ReturnType<typeof useDialog<{ template?: string }>>;
  data: Images;
  write: boolean;
  reload: () => Promise<unknown>;
  onMade: (id: string) => void;
}) {
  // The page gives each opening a key of its own: the choice starts from the template asked for.
  const preset = dialog.value?.template;
  const [source, setSource] = useState(() => (preset ? `template:${preset}` : "empty"));
  return (
    <FormDialog
      {...dialog.props}
      size="lg"
      title={t("labImages.new")}
      description={t("labImages.newHint")}
      submitLabel={t("labImages.make")}
      disabled={!write}
      onSubmit={async (f) => {
        const [kind, ref] = source.split(":");
        const body: Record<string, unknown> = { key: String(f.get("key")), title: String(f.get("title")) };
        if (kind === "template") body.template = ref;
        else if (kind === "copy") body.copyOf = ref;
        else
          body.recipe = {
            files: [{ path: "Dockerfile", text: String(f.get("dockerfile")) }],
            smoke: String(f.get("smoke") ?? "") || null,
          };
        const r = await api<{ id: string }>("/lab/images", body);
        await reload();
        onMade(r.id);
      }}
    >
      <label className="grid gap-1">
        {t("labImages.key")}
        <input className={field} name="key" required pattern="[a-z0-9][a-z0-9\-]{0,39}" defaultValue={preset ?? ""} />
        <span className="text-xs text-slate-500">{t("labImages.keyHint")}</span>
      </label>
      <label className="grid gap-1">
        {t("labImages.titleField")}
        <input className={field} name="title" required maxLength={120} defaultValue={preset ?? ""} />
      </label>
      <label className="grid gap-1">
        {t("labImages.source")}
        <select className={field} value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="empty">{t("labImages.sourceEmpty")}</option>
          {data.templates.map((tpl) => (
            <option key={tpl.key} value={`template:${tpl.key}`}>
              {t("labImages.sourceTemplate", { key: tpl.key })}
            </option>
          ))}
          {data.images.map((i) => (
            <option key={i.id} value={`copy:${i.id}`}>
              {t("labImages.sourceCopy", { key: i.key })}
            </option>
          ))}
        </select>
      </label>
      {source === "empty" && (
        <>
          <label className="grid gap-1">
            Dockerfile
            <textarea className={`${field} font-mono text-xs`} name="dockerfile" rows={10} required />
          </label>
          <label className="grid gap-1">
            {t("labImages.smoke")}
            <input className={`${field} font-mono text-xs`} name="smoke" maxLength={2000} />
            <span className="text-xs text-slate-500">{t("labImages.smokeHint")}</span>
          </label>
        </>
      )}
    </FormDialog>
  );
}

/**
 * A new version: the files of the version it is based on (text ones in a field each; others kept as
 * they are), files added or taken out, and the smoke test. The version it came from stays as it was.
 */
export function VersionDialog({
  dialog,
  write,
  reload,
}: {
  dialog: ReturnType<typeof useDialog<{ image: Image; from: number | null }>>;
  write: boolean;
  reload: () => Promise<unknown>;
}) {
  const image = dialog.value?.image;
  const from = dialog.value?.from ?? null;
  // Each opening has a key of its own (the page's): a version's files are fetched once, an empty one starts with a Dockerfile.
  const [files, setFiles] = useState<RecipeFile[] | null>(() =>
    from === null ? [{ path: "Dockerfile", text: "" }] : null,
  );
  const [smoke, setSmoke] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!dialog.open || !image || from === null) return;
    let gone = false;
    api<{ files: RecipeFile[]; smoke: string | null }>(`/lab/images/${image.id}/versions/${from}`).then(
      (v) => {
        if (gone) return;
        setFiles(v.files);
        setSmoke(v.smoke ?? "");
      },
      () => !gone && setError(t("labImages.loadFailed")),
    );
    return () => {
      gone = true;
    };
  }, [dialog.open, image, from]);
  const readOnly = !write || !!image?.archivedAt;
  const set = (n: number, patch: Partial<{ path: string; text: string }>) =>
    setFiles((fs) => fs?.map((f, i) => (i === n ? ({ ...f, ...patch } as RecipeFile) : f)) ?? null);
  return (
    <FormDialog
      {...dialog.props}
      size="xl"
      title={image ? t("labImages.versionTitle", { key: image.key }) : ""}
      description={from ? t("labImages.versionHint", { v: from }) : t("labImages.versionHintEmpty")}
      submitLabel={t("labImages.saveVersion")}
      disabled={readOnly || !files}
      onSubmit={async () => {
        if (!image || !files) return false;
        await api(`/lab/images/${image.id}/versions`, { files, smoke: smoke || null });
        await reload();
      }}
    >
      <Alert text={error} />
      {!files && !error && <p className="text-sm text-slate-500">{t("labImages.loading")}</p>}
      {files?.map((f, n) => (
        <fieldset key={n} className="grid gap-1 rounded-lg border border-slate-200 p-2" disabled={readOnly}>
          <div className="flex items-center gap-2">
            <input
              className={`${field} flex-1 font-mono text-xs`}
              aria-label={t("labImages.path")}
              value={f.path}
              required
              pattern="[A-Za-z0-9_][A-Za-z0-9._\-]*(/[A-Za-z0-9_][A-Za-z0-9._\-]*)*"
              onChange={(e) => set(n, { path: e.target.value })}
            />
            {f.path !== "Dockerfile" && (
              <button
                type="button"
                className={quiet}
                onClick={() => setFiles((fs) => fs?.filter((_, i) => i !== n) ?? null)}
              >
                {t("labImages.removeFile")}
              </button>
            )}
          </div>
          {"text" in f ? (
            <textarea
              className={`${field} font-mono text-xs`}
              rows={f.path === "Dockerfile" ? 14 : 6}
              aria-label={f.path}
              value={f.text}
              onChange={(e) => set(n, { text: e.target.value })}
            />
          ) : (
            <p className="text-xs text-slate-500">{t("labImages.binaryKept")}</p>
          )}
        </fieldset>
      ))}
      {files && !readOnly && (
        <button
          type="button"
          className={quiet}
          onClick={() => setFiles((fs) => [...(fs ?? []), { path: "", text: "" }])}
        >
          {t("labImages.addFile")}
        </button>
      )}
      <label className="grid gap-1">
        {t("labImages.smoke")}
        <input
          className={`${field} font-mono text-xs`}
          value={smoke}
          maxLength={2000}
          disabled={readOnly}
          onChange={(e) => setSmoke(e.target.value)}
        />
        <span className="text-xs text-slate-500">{t("labImages.smokeHint")}</span>
      </label>
    </FormDialog>
  );
}
