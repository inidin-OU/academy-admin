"use client";

/** Erasing a due organisation: the button and its pop-up with purpose, name and the outcome, a dialog of its own. */
import { useRef, useState } from "react";
import Link from "next/link";
import { noPurpose, PurposeBar, purposeBody, purposeReady, type AccessPurpose } from "@/components/access-purpose";
import { FormDialog, useDialog } from "@/components/dialog";
import { field, number } from "@/components/shell";
import { api, ApiError } from "@/lib/api";
import { errorText, t } from "@/lib/i18n";
import type { Job } from "@/lib/jobs";
import { follow } from "@/lib/jobs";
import { archivedOf, type Leaving, type Result } from "./model";

/**
 * The button, then a pop-up: the purpose, the confirmation with the name typed in, and the job's
 * outcome with a link to the job, shown until Done.
 */
export function EraseNow({ org, onDone }: { org: Leaving; onDone: () => Promise<void> | void }) {
  const dialog = useDialog();
  const [access, setAccess] = useState<AccessPurpose>(noPurpose);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const ready = purposeReady(access);
  // The list is read again once the outcome was seen: an erased organisation leaves it, and this row with it.
  const changed = useRef(false);
  const close = () => {
    setName("");
    setFailed(null);
    dialog.close();
    if (changed.current) {
      changed.current = false;
      void onDone();
    }
  };
  const outcome = (ok: boolean, text: string, job?: string) => (
    <p
      role={ok ? "status" : "alert"}
      className={`rounded-lg px-3 py-2 text-sm ${ok ? "bg-emerald-50 text-emerald-900" : "bg-red-50 text-red-800"}`}
    >
      {text}{" "}
      {job && (
        <Link className="underline" href={`/jobs/${job}`}>
          {t("erasures.showJob")}
        </Link>
      )}
    </p>
  );

  async function erase() {
    setBusy(true);
    setFailed(null);
    let jobId: string | undefined;
    try {
      const answer = await api<{ job: Job | { id: string; status: "queued" | "running" } }>(
        `/organisations/${org.tenantId}/erase`,
        { ...purposeBody(access), confirmName: name },
      );
      jobId = answer.job.id;
      const r = await follow<Result>(answer.job);
      setName("");
      changed.current = true;
      return outcome(
        true,
        t("erasures.done", {
          name: org.name,
          members: number.format(r.members ?? 0),
          files: number.format(r.files ?? 0),
          archived: number.format(archivedOf(r)),
        }),
        jobId,
      );
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "error";
      if (code === "job_pending") {
        changed.current = true;
        return outcome(true, t("erasures.pending"), jobId);
      }
      const text = t("erasures.failed", { error: errorText(code) });
      // Refused before a job began (a wrong name, a purpose): the dialog stays open to correct it.
      if (!jobId) {
        setFailed(text);
        return false;
      }
      changed.current = true;
      return outcome(false, text, jobId);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2">
      <button
        type="button"
        className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-sm font-medium text-red-800 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
        onClick={() => dialog.show()}
      >
        {t("erasures.eraseNow")}
      </button>
      <FormDialog
        open={dialog.open}
        onClose={close}
        title={t("erasures.dialogTitle", { name: org.name })}
        size="md"
        danger
        submitLabel={t("erasures.eraseForGood")}
        disabled={busy || !ready || name.trim() !== org.name.trim()}
        onSubmit={erase}
      >
        <PurposeBar value={access} onChange={setAccess} bare />
        <p className="text-slate-700">{t("erasures.confirmHint", { name: org.name })}</p>
        <label className="grid gap-1">
          {t("erasures.confirmName")}
          <input
            className={field}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            required
          />
        </label>
        {!ready && <p className="text-xs text-slate-500">{t("erasures.purposeFirst")}</p>}
        {busy && (
          <p role="status" className="text-xs text-slate-500">
            {t("erasures.working")}
          </p>
        )}
        {failed && outcome(false, failed)}
      </FormDialog>
    </div>
  );
}
