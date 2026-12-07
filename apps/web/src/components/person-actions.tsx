"use client";

/** Support's actions on a person or account, and the organisation's instruction they need for a member. */
import { useState } from "react";
import { purposeBody, purposeReady, ticketReady, type AccessPurpose } from "@/components/access-purpose";
import { field, quiet } from "@/components/shell";
import { ConfirmAgain } from "@/components/confirm-again";
import { useConfirm } from "@/components/dialog";
import { ApiError } from "@/lib/api";
import { errorText, t, type MessageKey } from "@/lib/i18n";
import { runJob } from "@/lib/jobs";

type Action = "sign-out" | "reset-two-factor" | "access-link" | "unlock" | "erase";

/** Each action's name in its message keys (personActions.<name>, .confirm.<name>, .done.<name>). */
const ACTION_KEY: Record<Action, string> = {
  "sign-out": "signOut",
  "reset-two-factor": "resetTwoFactor",
  "access-link": "accessLink",
  unlock: "unlock",
  erase: "erase",
};

/** What a finished action says: the access link by the kind of link sent, erasure by whether the account went. */
function doneText(action: Action, result: Record<string, unknown>, vars: Record<string, string>): string {
  if (action === "access-link")
    return t(`personActions.done.accessLink.${String(result.purpose ?? "reset")}` as MessageKey, vars);
  if (action === "erase")
    return t(result.accountGone ? "personActions.done.erasedWithAccount" : "personActions.done.erased", vars);
  return t(`personActions.done.${ACTION_KEY[action]}` as MessageKey, vars);
}

/**
 * Who the buttons act on: a membership (people), a platform account by support from its ticket
 * (learners), or a platform account by an administrator, without a purpose (accounts; ADR 0022).
 */
export interface Target {
  kind: "people" | "learners" | "accounts";
  id: string;
  name: string;
  email: string;
  /** The organisation of a membership. */
  organisation?: string;
  /** Has a portal account (not only their learning platform), so a second step to reset. */
  account: boolean;
  twoFactor: boolean;
  erased: boolean;
}

/**
 * A member of an organisation is acted on only on the organisation's instruction (the portal's ADR
 * 0433): the purpose's ticket, which the portal checks, or, when no administrator can be reached, a
 * note how support checked it may act; with a fresh second step.
 */
export function useInstruction(member: boolean, access: AccessPurpose, mode: "bare" | "nested" = "bare") {
  const [noAdmin, setNoAdmin] = useState(false);
  const [verification, setVerification] = useState("");
  const ticket = /^\d{1,10}$/.test(access.ticket.trim());
  const ready = !member || ticket || (noAdmin && verification.trim().length >= 30);
  const body = member && !ticket && noAdmin ? { noReachableAdmin: true, verification: verification.trim() } : {};
  const fields = member ? (
    <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
      <p>{t("personActions.instruction")}</p>
      {!ticket && (
        <>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={noAdmin} onChange={(e) => setNoAdmin(e.target.checked)} />
            {t("personActions.noReachableAdmin")}
          </label>
          {noAdmin && (
            <label className="grid gap-1">
              {t("personActions.verification")}
              <textarea
                className={field}
                rows={2}
                maxLength={2000}
                value={verification}
                onChange={(e) => setVerification(e.target.value)}
              />
            </label>
          )}
        </>
      )}
      <ConfirmAgain hint={t("personActions.confirmHint")} mode={mode} titled={false} />
    </div>
  ) : null;
  return { ready, body, fields };
}

/**
 * Support's actions on a person, each a platform job the portal carries out: sign out everywhere,
 * reset the second step, email an access link (never shown here), lift a sign-in lockout, and for
 * memberships erasure from the organisation. Each asks first; the outcome shows beside the person.
 * Each sends the page's stated purpose (access-purpose.tsx); without one the buttons wait. The portal
 * emails the person what was done; the second step and the lockout only change once that email went out.
 */
export function PersonActions({
  target,
  access,
  onDone,
}: {
  target: Target;
  access: AccessPurpose;
  onDone?: () => void;
}) {
  const instruction = useInstruction(target.kind === "people", access);
  // An administrator's basic administration needs no purpose; support on a platform account its ticket.
  const stated =
    target.kind === "accounts" ? true : target.kind === "learners" ? ticketReady(access) : purposeReady(access);
  const ready = stated && instruction.ready;
  const body = target.kind === "accounts" ? {} : { ...purposeBody(access), ...instruction.body };
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const vars = { name: target.name, email: target.email, organisation: target.organisation ?? "" };
  const ask = useConfirm();

  async function run(action: Action) {
    const confirmKey = `personActions.confirm.${ACTION_KEY[action]}` as MessageKey;
    const label = t(`personActions.${ACTION_KEY[action]}` as MessageKey);
    if (
      !(await ask.confirm({ title: label, body: t(confirmKey, vars), confirmLabel: label, danger: action === "erase" }))
    )
      return;
    setBusy(true);
    setNote(null);
    try {
      const { result } =
        action === "erase"
          ? await runJob<Record<string, unknown>>(`/people/${target.id}`, undefined, "DELETE", {
              ...purposeBody(access),
              ...instruction.body,
            })
          : await runJob<Record<string, unknown>>(`/${target.kind}/${target.id}/${action}`, body);
      const text = doneText(action, result, vars);
      // Signing out and erasing don't wait for the person's email; say when it didn't go out.
      setNote({ ok: true, text: result.told === false ? `${text} ${t("personActions.notTold")}` : text });
      onDone?.();
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "error";
      setNote({ ok: false, text: t("personActions.failed", { error: errorText(code) }) });
    } finally {
      setBusy(false);
    }
  }

  if (target.erased) return null;
  const off = busy || !ready;
  return (
    <div className="space-y-1">
      {ask.element}
      {instruction.fields}
      {!stated && (
        <p className="text-xs text-slate-500">
          {t(target.kind === "learners" ? "personActions.ticketFirst" : "personActions.purposeFirst")}
        </p>
      )}
      {stated && !instruction.ready && <p className="text-xs text-slate-500">{t("personActions.instructionFirst")}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={quiet} disabled={off} onClick={() => void run("sign-out")}>
          {t("personActions.signOut")}
        </button>
        <button type="button" className={quiet} disabled={off} onClick={() => void run("unlock")}>
          {t("personActions.unlock")}
        </button>
        <button type="button" className={quiet} disabled={off} onClick={() => void run("access-link")}>
          {t("personActions.accessLink")}
        </button>
        {target.account && target.twoFactor && (
          <button type="button" className={quiet} disabled={off} onClick={() => void run("reset-two-factor")}>
            {t("personActions.resetTwoFactor")}
          </button>
        )}
        {target.kind === "people" && (
          <button
            type="button"
            className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-sm font-medium text-red-800 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={off}
            onClick={() => void run("erase")}
          >
            {t("personActions.erase")}
          </button>
        )}
      </div>
      {busy && (
        <p role="status" className="text-xs text-slate-500">
          {t("personActions.working")}
        </p>
      )}
      {note && (
        <p
          role={note.ok ? "status" : "alert"}
          className={`rounded-lg px-3 py-2 text-xs ${note.ok ? "bg-emerald-50 text-emerald-900" : "bg-red-50 text-red-800"}`}
        >
          {note.text}
        </p>
      )}
    </div>
  );
}
