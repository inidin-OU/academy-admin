"use client";

/** Review and approval of kit source files in the console. */

import { useCallback, useState } from "react";
import { Alert, field, number, quiet, Shell, Title, useMay, useData, when } from "@/components/shell";
import { Dialog, FormDialog, useConfirm, useDialog } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { Chips, ListToolbar, matches } from "@/components/parts";
import { KitFileUpload, State } from "@/components/kits";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { REGISTER_STATUSES } from "@/lib/kits";

interface Source {
  id: string;
  url: string;
  host: string;
  title: string | null;
  license: string;
  use: string;
  status: string;
  approval: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  basis: string | null;
  note: string | null;
  nextCheckAt: string;
  statements: number;
  /** A file of the platform's (portal ADR 0404). */
  kind: "web" | "file";
  origin: string;
  fileName: string | null;
  fileBytes: number | null;
  declaration: string | null;
  licenceProof: string | null;
  textKept: boolean;
  textExpiresAt: string | null;
}
interface Register {
  sources: Source[];
  counts: Record<(typeof REGISTER_STATUSES)[number], number>;
}

/**
 * The course factory's shared source register: what the factory may read, under which licence, who
 * let it in and why. A person lets a source in on their word (and answers for it) or takes one out.
 * The filter and the search sit above the list; letting a source in and uploading files open a
 * dialog; each source is one folded line with its details inside.
 */
export default function KitSourcesPage() {
  return (
    <Shell>
      <KitSourcesBody />
    </Shell>
  );
}

function KitSourcesBody() {
  const [status, setStatus] = useState<(typeof REGISTER_STATUSES)[number] | "">("");
  const [q, setQ] = useState("");
  const load = useCallback(() => api<Register>(`/kits/sources${status ? `?status=${status}` : ""}`), [status]);
  const { data, error, busy, act, reload } = useData(load);
  const write = useMay("kits");
  const letting = useDialog();
  const uploading = useDialog();
  const ask = useConfirm();

  async function approve(f: FormData) {
    // The same question as before, asked inside the dialog before anything is sent.
    if (
      !(await ask.confirm({
        title: t("kits.register.approve"),
        body: <p>{t("kits.sources.answerFor")}</p>,
        confirmLabel: t("kits.register.letIn"),
      }))
    )
      return false;
    await api("/kits/sources", {
      url: String(f.get("url")),
      title: String(f.get("title") ?? "").trim() || undefined,
      basis: String(f.get("basis")),
      confirm: true,
    });
    await reload();
  }

  const shown = data?.sources.filter((s) => matches(q, s.title, s.url, s.fileName)) ?? [];
  return (
    <>
      <Title title={t("kits.register.title")} intro={t("kits.register.intro")} />
      <Alert text={error} />
      {ask.element}
      {data && (
        <ListToolbar
          search={{ value: q, onChange: setQ }}
          count={q ? shown.length : undefined}
          filters={
            <Chips
              value={status}
              onChange={setStatus}
              label={t("kits.jobs.filter")}
              options={[
                { key: "" as const, label: t("kits.jobs.all") },
                ...REGISTER_STATUSES.map((s) => ({ key: s, label: t(`kits.states.${s}`), count: data.counts[s] })),
              ]}
            />
          }
          add={write && { label: t("kits.register.approve"), onClick: () => letting.show() }}
        >
          {write && (
            <button type="button" className={quiet} onClick={() => uploading.show()}>
              + {t("kits.files.uploadButton")}
            </button>
          )}
        </ListToolbar>
      )}
      {write && (
        <FormDialog
          {...letting.props}
          title={t("kits.register.approve")}
          submitLabel={t("kits.register.letIn")}
          onSubmit={approve}
        >
          <label className="grid gap-1">
            {t("kits.sources.url")}
            <input className={field} name="url" type="url" required />
          </label>
          <label className="grid gap-1">
            {t("kits.register.name")}
            <input className={field} name="title" maxLength={300} />
          </label>
          <label className="grid gap-1">
            {t("kits.sources.basis")}
            <input className={field} name="basis" required maxLength={1000} />
          </label>
        </FormDialog>
      )}
      {write && (
        <Dialog
          {...uploading.props}
          title={t("kits.files.title")}
          size="lg"
          footer={
            <button type="button" className={quiet} onClick={uploading.close}>
              {t("ui.close")}
            </button>
          }
        >
          <KitFileUpload onDone={() => void reload()} />
        </Dialog>
      )}
      {data && shown.length === 0 && <p className="text-sm text-slate-500">{t("kits.register.none")}</p>}
      {shown.length > 0 && (
        <div className="space-y-2">
          {shown.map((s) => (
            <Fold
              key={s.id}
              id={s.id}
              title={
                s.kind === "file" ? (
                  <>
                    {t("kits.files.file")}: {s.title ?? s.fileName}
                  </>
                ) : (
                  <a className="underline" href={s.url} rel="noreferrer noopener" target="_blank">
                    {s.title ?? s.url}
                  </a>
                )
              }
              meta={
                <>
                  {s.kind === "file" ? t(`kits.files.origins.${s.origin}` as MessageKey) : s.license} ·{" "}
                  {t(`kits.sources.uses.${s.use}` as MessageKey)}
                  {s.approval && ` · ${t(`kits.sources.approvals.${s.approval}` as MessageKey)}`} ·{" "}
                  {t("kits.sources.statements", { count: s.statements })}
                </>
              }
              aside={sourceDetails(s, write, busy, act)}
            >
              {(s.basis || s.note) && (
                <p className="text-xs text-slate-600">{[s.basis, s.note].filter(Boolean).join(" · ")}</p>
              )}
              {s.kind === "file" && sourceDescription(s)}
              {s.kind !== "file" && (
                <p className="text-xs text-slate-500">
                  {t("kits.register.nextCheck", { at: when(s.nextCheckAt) })}
                  {s.approvedAt &&
                    ` · ${t("kits.register.letInAt", { at: when(s.approvedAt), by: s.approvedBy ?? t("kits.version.platformTeam") })}`}
                </p>
              )}
              {s.kind === "file" && write && s.status !== "withdrawn" && (
                <div className="space-y-1">
                  <p className="text-xs font-medium text-slate-700">{t("kits.files.newVersion")}</p>
                  <KitFileUpload replaces={s.id} onDone={() => void reload()} />
                </div>
              )}
            </Fold>
          ))}
        </div>
      )}
    </>
  );
}

function sourceDescription(s: Source) {
  return (
    <p className="text-xs text-slate-600">
      {s.fileName}
      {s.fileBytes ? ` · ${number.format(Math.round(s.fileBytes / 1024))} KB` : ""} ·{" "}
      {s.textKept
        ? s.textExpiresAt
          ? t("kits.files.keptUntil", { at: when(s.textExpiresAt) })
          : t("kits.files.kept")
        : t("kits.files.notKept")}
      {s.licenceProof && ` · ${t("kits.files.proof")}: ${s.licenceProof}`}
      {s.declaration && ` · ${t("kits.files.declared")}: „${s.declaration}“`}
    </p>
  );
}

function sourceDetails(
  s: Source,
  write: boolean,
  busy: boolean,
  act: <R>(fn: () => Promise<R>) => Promise<R | undefined>,
) {
  return (
    <>
      <State value={s.status} />
      {write && s.status !== "withdrawn" && (
        <button
          type="button"
          className="text-xs underline"
          disabled={busy}
          onClick={() => void act(() => api(`/kits/sources/${s.id}/withdraw`, {}))}
        >
          {t("kits.sources.withdraw")}
        </button>
      )}
    </>
  );
}
