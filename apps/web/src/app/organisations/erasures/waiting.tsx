"use client";

/** A waiting instruction with the second person's confirm and the withdraw pop-up, apart from the page's table. */
import { useRef, useState } from "react";
import Link from "next/link";
import { noPurpose, PurposeBar, purposeBody, purposeReady, type AccessPurpose } from "@/components/access-purpose";
import { ConfirmAgain } from "@/components/confirm-again";
import { FormDialog, useDialog } from "@/components/dialog";
import { field, number, when } from "@/components/shell";
import { api, ApiError } from "@/lib/api";
import { errorText, t } from "@/lib/i18n";
import type { Job } from "@/lib/jobs";
import { follow } from "@/lib/jobs";
import { archivedOf, danger, quietButton, type Instruction, type Result } from "./model";

/**
 * An instruction waiting for a second person: who entered it, its ticket and reference, until when it
 * waits. Someone else of the team confirms it (and the erasure runs) or either withdraws it.
 */
export function Waiting({
  instruction: i,
  write,
  onDone,
}: {
  instruction: Instruction;
  write: boolean;
  onDone: () => Promise<void> | void;
}) {
  const by = i.requestedBy ? (i.requestedBy.name ?? i.requestedBy.email) : t("erasures.instruction.someone");
  return (
    <div className="mt-2 rounded-lg bg-amber-50 px-2 py-1.5 text-xs text-amber-950">
      <p className="font-medium">{i.expired ? t("erasures.instruction.expired") : t("erasures.instruction.waiting")}</p>
      <p>
        {t("erasures.instruction.line", {
          ticket: String(i.ticket),
          by,
          at: when(i.requestedAt),
          until: when(i.expiresAt),
        })}
      </p>
      <p className="whitespace-pre-wrap text-amber-900">{i.reference}</p>
      {i.mine && !i.expired && <p className="mt-1">{t("erasures.instruction.mine")}</p>}
      {write && (
        <div className="mt-1 flex flex-wrap gap-2">
          {!i.mine && !i.expired && <ConfirmInstruction instruction={i} onDone={onDone} />}
          <WithdrawInstruction instruction={i} onDone={onDone} />
        </div>
      )}
    </div>
  );
}

/** The second person: a fresh second step, their purpose with the same ticket, the name typed again; then the job runs. */
function ConfirmInstruction({
  instruction: i,
  onDone,
}: {
  instruction: Instruction;
  onDone: () => Promise<void> | void;
}) {
  const dialog = useDialog();
  const [access, setAccess] = useState<AccessPurpose>({
    ...noPurpose,
    accessPurpose: "data_request",
    ticket: String(i.ticket),
  });
  const [name, setName] = useState("");
  const changed = useRef(false);
  const ready =
    purposeReady(access) &&
    access.accessPurpose === "data_request" &&
    access.ticket === String(i.ticket) &&
    name.trim() === i.organisation.trim();
  const close = () => {
    setName("");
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
  async function confirm() {
    let jobId: string | undefined;
    try {
      const answer = await api<{ job: Job | { id: string; status: "queued" | "running" } }>(
        `/organisations/erasure-instructions/${i.id}/confirm`,
        { ...purposeBody(access), confirmName: name },
      );
      jobId = answer.job.id;
      changed.current = true;
      const r = await follow<Result>(answer.job);
      return outcome(
        true,
        t("erasures.done", {
          name: i.organisation,
          members: number.format(r.members ?? 0),
          files: number.format(r.files ?? 0),
          archived: number.format(archivedOf(r)),
        }),
        jobId,
      );
    } catch (err) {
      // Refused before a job began: the dialog shows why and stays open.
      if (!jobId) throw err;
      const code = err instanceof ApiError ? err.code : "error";
      if (code === "job_pending") return outcome(true, t("erasures.pending"), jobId);
      return outcome(false, t("erasures.failed", { error: errorText(code) }), jobId);
    }
  }
  return (
    <>
      <button type="button" className={danger} onClick={() => dialog.show()}>
        {t("erasures.instruction.confirm")}
      </button>
      <FormDialog
        open={dialog.open}
        onClose={close}
        title={t("erasures.instruction.confirmTitle", { name: i.organisation })}
        size="md"
        danger
        submitLabel={t("erasures.eraseForGood")}
        disabled={!ready}
        onSubmit={confirm}
      >
        <p className="text-slate-700">
          {t("erasures.instruction.confirmIntro", {
            ticket: String(i.ticket),
            by: i.requestedBy ? (i.requestedBy.name ?? i.requestedBy.email) : t("erasures.instruction.someone"),
          })}
        </p>
        <p className="whitespace-pre-wrap rounded-lg bg-slate-50 px-3 py-2 text-slate-800">{i.reference}</p>
        <PurposeBar value={access} onChange={setAccess} bare />
        <ConfirmAgain hint={t("erasures.instruction.confirmHint")} mode="nested" titled={false} />
        <p className="text-slate-700">{t("erasures.confirmHint", { name: i.organisation })}</p>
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
      </FormDialog>
    </>
  );
}

/** Withdraws a waiting instruction, with why. Nothing is erased. */
function WithdrawInstruction({
  instruction: i,
  onDone,
}: {
  instruction: Instruction;
  onDone: () => Promise<void> | void;
}) {
  const dialog = useDialog();
  const [note, setNote] = useState("");
  const close = () => {
    setNote("");
    dialog.close();
  };
  async function withdraw() {
    await api(`/organisations/erasure-instructions/${i.id}/withdraw`, { note });
    close();
    await onDone();
  }
  return (
    <>
      <button type="button" className={quietButton} onClick={() => dialog.show()}>
        {t("erasures.instruction.withdraw")}
      </button>
      <FormDialog
        open={dialog.open}
        onClose={close}
        title={t("erasures.instruction.withdrawTitle", { name: i.organisation })}
        size="sm"
        submitLabel={t("erasures.instruction.withdraw")}
        disabled={note.trim().length < 5}
        onSubmit={withdraw}
      >
        <label className="grid gap-1">
          {t("erasures.instruction.withdrawWhy")}
          <textarea
            className={field}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            maxLength={1000}
            required
          />
        </label>
      </FormDialog>
    </>
  );
}
