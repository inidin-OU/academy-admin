"use client";

/** The sources tab: pages and files given to the course, and the register's sources. */
import { useCallback } from "react";
import { card, field, quiet, when } from "@/components/shell";
import { KitFileUpload, State } from "@/components/kits";
import { Dialog, FormDialog, useConfirm, useDialog } from "@/components/dialog";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { type KitAct as Act } from "@/lib/kits";
import { useTabData, type Sources } from "./model";

/** Where the course's knowledge comes from: pages and files given to it, and the register's sources. */
export function SourcesTab({
  topicId,
  write,
  busy,
  act,
}: {
  topicId: string;
  write: boolean;
  busy: boolean;
  act: Act;
}) {
  const {
    data: sources,
    run,
    reload,
  } = useTabData(
    useCallback(() => api<Sources>(`/kits/${topicId}/sources`), [topicId]),
    act,
  );
  const give = useDialog();
  const upload = useDialog();
  const ask = useConfirm();
  if (!sources) return null;
  // Asks the same question as before it gives the source.
  const submit = async (f: FormData) => {
    if (!(await ask.confirm({ title: t("kits.sources.give"), body: t("kits.sources.answerFor") }))) return false;
    await api(`/kits/${topicId}/given`, {
      url: String(f.get("url")),
      scope: f.get("scope"),
      basis: String(f.get("basis")),
      confirm: true,
    });
    await reload();
  };
  return (
    <>
      <p className="text-sm text-slate-600">
        {t("kits.sources.scouted", { at: when(sources.scoutedAt) })}
        {write && (
          <>
            {" "}
            ·{" "}
            <label className="inline-flex items-center gap-1">
              <input
                type="checkbox"
                checked={sources.sourcesOnly}
                disabled={busy}
                onChange={(e) =>
                  run(() => api(`/kits/${topicId}`, undefined, "PATCH", { sourcesOnly: e.target.checked }))
                }
              />
              {t("kits.sources.only")}
            </label>
          </>
        )}
        {write && !sources.sourcesOnly && (
          <>
            {" "}
            ·{" "}
            <button
              type="button"
              className={quiet}
              disabled={busy}
              onClick={() => run(() => api(`/kits/${topicId}/scout`, { costCap: 0 }))}
            >
              {t("kits.sources.scout")}
            </button>
          </>
        )}
      </p>
      {sources.given.length > 0 && (
        <ul className="space-y-0.5 text-sm">
          {sources.given.map((g) => (
            <li key={g.sourceId}>
              {t("kits.sources.given")}{" "}
              {g.url.startsWith("file:") ? (
                <span>
                  {t("kits.files.file")}: {g.title ?? g.url}
                </span>
              ) : (
                <a className="underline" href={g.url} rel="noreferrer noopener" target="_blank">
                  {g.title ?? g.url}
                </a>
              )}{" "}
              · {t(`kits.sources.scopes.${g.scope}` as MessageKey)}
              {g.pages > 0 && ` · ${t("kits.sources.pages", { count: g.pages })}`} · <State value={g.status} />
              {write && (
                <>
                  {" "}
                  <button
                    type="button"
                    className="text-xs underline"
                    disabled={busy}
                    onClick={() => run(() => api(`/kits/${topicId}/given/${g.sourceId}`, undefined, "DELETE"))}
                  >
                    {t("kits.sources.remove")}
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {ask.element}
      {write && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={quiet} disabled={busy} onClick={() => give.show()}>
            + {t("kits.sources.give")}
          </button>
          <button type="button" className={quiet} disabled={busy} onClick={() => upload.show()}>
            + {t("kits.files.title")}
          </button>
        </div>
      )}
      {write && (
        <FormDialog
          {...give.props}
          title={t("kits.sources.give")}
          submitLabel={t("kits.sources.give")}
          onSubmit={submit}
        >
          <label className="grid gap-1">
            {t("kits.sources.url")}
            <input className={field} name="url" type="url" required />
          </label>
          <label className="grid gap-1">
            {t("kits.sources.scope")}
            <select className={field} name="scope">
              <option value="page">{t("kits.sources.scopes.page")}</option>
              <option value="section">{t("kits.sources.scopes.section")}</option>
            </select>
          </label>
          <label className="grid gap-1">
            {t("kits.sources.basis")}
            <input className={field} name="basis" required maxLength={1000} />
          </label>
        </FormDialog>
      )}
      {write && (
        <Dialog {...upload.props} title={t("kits.files.title")} size="lg">
          <KitFileUpload
            topicId={topicId}
            onDone={() => {
              upload.close();
              run(() => Promise.resolve());
            }}
          />
        </Dialog>
      )}
      {sources.sources.length > 0 && (
        <ul className={`${card} divide-y divide-slate-100 text-sm`}>
          {sources.sources.map((s) => (
            <li key={s.id} className="flex flex-wrap items-baseline gap-x-3 px-4 py-1.5">
              {s.url.startsWith("file:") ? (
                <span>
                  {t("kits.files.file")}: {s.title ?? s.url}
                </span>
              ) : (
                <a className="underline" href={s.url} rel="noreferrer noopener" target="_blank">
                  {s.title ?? s.url}
                </a>
              )}
              <State value={s.status} />
              <span className="text-slate-500">
                {s.license} · {t(`kits.sources.uses.${s.use}` as MessageKey)}
                {s.approval && ` · ${t(`kits.sources.approvals.${s.approval}` as MessageKey)}`}
                {s.statements ? ` · ${t("kits.sources.statements", { count: s.statements })}` : ""}
              </span>
              {write && s.status !== "withdrawn" && (
                <button
                  type="button"
                  className="ml-auto text-xs underline"
                  disabled={busy}
                  onClick={() => run(() => api(`/kits/sources/${s.id}/withdraw`, {}))}
                >
                  {t("kits.sources.withdraw")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {sources.catalog.length > 0 && (
        <p className="text-sm text-slate-600">
          {t("kits.sources.catalog", {
            count: sources.catalog.length,
            review: sources.catalog.flatMap((c) => c.basis).filter((b) => b.status === "review").length,
          })}
        </p>
      )}
    </>
  );
}
