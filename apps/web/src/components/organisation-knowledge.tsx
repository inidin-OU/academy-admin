"use client";

import { bytes, field, number, quiet } from "@/components/shell";
import { FormDialog, useDialog } from "@/components/dialog";
import { Stats } from "@/components/parts";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

/** What the knowledge block needs of an organisation (GET /api/organisations). */
export interface KnowledgeOrg {
  id: string;
  knowledgeAllowed: boolean;
  knowledgeSources: boolean;
  knowledgeUsage: { documents: number; storageBytes: number; fileReadsToday: number };
  knowledgeLimits: { documents: number | null; storageMb: number | null; fileReadsPerDay: number | null };
}

/**
 * The organisation's knowledge sources in its AI tab: what it uses against its limits and whether it
 * may use them at all (operations'). The review model the platform runs for it is beside it (AI's).
 */
export function OrganisationKnowledge({
  org: o,
  busy,
  act,
  reload,
  canWrite,
}: {
  org: KnowledgeOrg;
  busy: boolean;
  act: <R>(fn: () => Promise<R>) => Promise<R | undefined>;
  reload: () => Promise<void>;
  canWrite: boolean;
}) {
  const limits = useDialog();
  const base = `/organisations/${o.id}`;
  const num = (f: FormData, k: string) => {
    const v = String(f.get(k) ?? "").trim();
    return v ? Number(v) : null;
  };
  const lim = (n: number | null, show: (n: number) => string = number.format) =>
    n === null ? t("organisations.noLimit") : show(n);
  return (
    <>
      <h3 className="pt-2 font-semibold">{t("organisations.knowledge")}</h3>
      <Stats
        items={[
          {
            label: t("organisations.documents"),
            value: number.format(o.knowledgeUsage.documents),
            hint: lim(o.knowledgeLimits.documents),
          },
          {
            label: t("organisations.storage"),
            value: bytes(o.knowledgeUsage.storageBytes),
            hint: lim(o.knowledgeLimits.storageMb, (n) => `${number.format(n)} MB`),
          },
          {
            label: t("organisations.readsToday"),
            value: number.format(o.knowledgeUsage.fileReadsToday),
            hint: lim(o.knowledgeLimits.fileReadsPerDay),
          },
        ]}
      />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={o.knowledgeAllowed}
            disabled={!canWrite || busy}
            onChange={(e) =>
              void act(() => api(`${base}/knowledge-sources`, undefined, "PUT", { enabled: e.target.checked }))
            }
          />
          {t("organisations.knowledgeAllowed")}
          {o.knowledgeAllowed && !o.knowledgeSources && (
            <span className="text-slate-500">· {t("organisations.knowledgeOff")}</span>
          )}
        </label>
        {canWrite && (
          <button type="button" className={`${quiet} ml-auto`} onClick={() => limits.show()}>
            {t("organisations.editLimits")}
          </button>
        )}
      </div>
      <FormDialog
        {...limits.props}
        title={t("organisations.limitsTitle")}
        onSubmit={async (f) => {
          await api(`${base}/knowledge-limits`, undefined, "PUT", {
            documents: num(f, "documents"),
            storageMb: num(f, "storageMb"),
            fileReadsPerDay: num(f, "fileReadsPerDay"),
          });
          await reload();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="grid gap-1">
            {t("organisations.maxDocuments")}
            <input
              className={field}
              name="documents"
              type="number"
              min={1}
              defaultValue={o.knowledgeLimits.documents ?? ""}
              autoFocus
            />
          </label>
          <label className="grid gap-1">
            {t("organisations.maxStorageMb")}
            <input
              className={field}
              name="storageMb"
              type="number"
              min={1}
              defaultValue={o.knowledgeLimits.storageMb ?? ""}
            />
          </label>
          <label className="grid gap-1">
            {t("organisations.maxFileReads")}
            <input
              className={field}
              name="fileReadsPerDay"
              type="number"
              min={1}
              defaultValue={o.knowledgeLimits.fileReadsPerDay ?? ""}
            />
          </label>
        </div>
      </FormDialog>
    </>
  );
}
