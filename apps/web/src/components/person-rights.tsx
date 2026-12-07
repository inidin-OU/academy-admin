"use client";

/** A person's data protection view: restriction and its decisions, profiling, consents, notices and history. */
import { useCallback, useState } from "react";
import { purposeBody, purposeHeaders, type AccessPurpose } from "@/components/access-purpose";
import { Alert, field, quiet, useMay, useData, when } from "@/components/shell";
import { FormDialog, useConfirm, useDialog, type DialogState } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { ApiError, read } from "@/lib/api";
import { errorText, t, type MessageKey } from "@/lib/i18n";
import { runJob } from "@/lib/jobs";
import {
  AccountLine,
  badge,
  ConsentsFold,
  HistoryFold,
  NoticesFold,
  ProfilingFold,
  purposeName,
  type Exception,
  type Lift,
  type Rights,
} from "@/components/person-rights-parts";

const PURPOSES = ["ai", "evaluation", "reminders", "coursework", "communications"] as const;
const BASES = ["consent", "legal_claims", "protection_of_others", "public_interest"] as const;

/** The restricted purposes the platform has no exception for yet: those support can record one for. */
function openPurposes(r: Rights["restriction"]): string[] {
  const p = r?.platform ?? null;
  return p ? PURPOSES.filter((x) => r!.purposes.includes(x) && !p.exceptions.some((e) => e.purpose === x)) : [];
}
/** An exception in one line: purpose, basis, since when and by whom. */
const exceptionLine = (x: Exception) =>
  `${purposeName(x.purpose)} · ${t(`rights.bases.${x.basis}` as MessageKey)} · ${t("rights.since", { at: when(x.since) })}${x.byOperator ? ` · ${x.byOperator}` : ""}`;
/** A lifting in one line: announced, and effective (or to be) on its date. */
const liftLine = (l: Lift) =>
  t(l.effective ? "rights.liftEffective" : "rights.liftAnnounced", {
    at: when(l.announcedAt),
    effective: when(l.effectiveAt),
  });

/**
 * A person's data protection view (Support → People): their restriction with its purposes, ground and
 * date, the decisions on it, the objection to profiling, the consents with their text version, and the
 * recipients told, each folded to one line. For a platform account the platform decides: support
 * records or ends an exception under Art. 18(2) and announces or takes back a lifting (each in a
 * dialog that asks the same question as before it acts); the portal mails the person each time.
 * Opening it is recorded with the page's purpose, as it was when the view was opened: changing the
 * purpose afterwards doesn't reload it (close and open it again for a new purpose).
 */
export function PersonRights({ accountId, access: current }: { accountId: string; access: AccessPurpose }) {
  const [access] = useState(current);
  const load = useCallback(
    () => read<Rights>(`/accounts/${accountId}/rights`, purposeHeaders(access)),
    [accountId, access],
  );
  const { data, error, reload } = useData(load);
  const write = useMay("privacy");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const ask = useConfirm();
  const grantOne = useDialog();
  const liftOne = useDialog();

  async function run(fn: () => Promise<unknown>, done: string) {
    setBusy(true);
    setNote(null);
    try {
      await fn();
      setNote({ ok: true, text: done });
      await reload();
    } catch (err) {
      setNote({
        ok: false,
        text: t("rights.failed", { error: errorText(err instanceof ApiError ? err.code : "error") }),
      });
    } finally {
      setBusy(false);
    }
  }

  async function grant(f: FormData) {
    const purpose = String(f.get("purpose") ?? "");
    if (
      !(await ask.confirm({
        title: t("rights.newException"),
        body: t("rights.exceptionConfirm", { purpose: purposeName(purpose), email: data!.account.email }),
      }))
    )
      return false;
    setNote(null);
    await runJob(`/accounts/${accountId}/restriction/exceptions`, {
      ...purposeBody(access),
      purpose,
      basis: String(f.get("basis") ?? ""),
      reason: String(f.get("reason") ?? ""),
    });
    setNote({ ok: true, text: t("rights.exceptionDone") });
    await reload();
  }
  async function endException(x: Exception) {
    if (
      !(await ask.confirm({
        title: t("rights.endException"),
        body: t("rights.endExceptionConfirm", { purpose: purposeName(x.purpose) }),
      }))
    )
      return;
    void run(
      () => runJob(`/accounts/${accountId}/restriction/exceptions/${x.id}`, undefined, "DELETE", purposeBody(access)),
      t("rights.endExceptionDone"),
    );
  }
  async function lift(f: FormData) {
    const reason = String(f.get("reason") ?? "");
    if (
      !(await ask.confirm({
        title: t("rights.liftTitle"),
        danger: true,
        confirmLabel: t("rights.lift"),
        body: t("rights.liftConfirm", { email: data!.account.email, days: data!.noticeDays }),
      }))
    )
      return false;
    setNote(null);
    await runJob(`/accounts/${accountId}/restriction/lift`, { ...purposeBody(access), reason });
    setNote({ ok: true, text: t("rights.liftDone") });
    await reload();
  }
  async function cancelLift() {
    if (!(await ask.confirm({ title: t("rights.cancelLift"), body: t("rights.cancelLiftConfirm") }))) return;
    void run(
      () => runJob(`/accounts/${accountId}/restriction/lift`, undefined, "DELETE", purposeBody(access)),
      t("rights.cancelLiftDone"),
    );
  }

  if (!data)
    return (
      <div className="px-1 py-2 text-sm">
        <Alert text={error} />
        {!error && <p className="text-slate-500">{t("rights.loading")}</p>}
      </div>
    );
  const open = openPurposes(data.restriction);
  const decides = write && data.platformDecides;

  return (
    <section className="space-y-3 text-sm" aria-label={t("rights.title")}>
      {ask.element}
      <Alert text={error} />
      {note && (
        <p
          role={note.ok ? "status" : "alert"}
          className={`rounded-lg px-3 py-2 text-xs ${note.ok ? "bg-emerald-50 text-emerald-900" : "bg-red-50 text-red-800"}`}
        >
          {note.text}
        </p>
      )}
      <AccountLine account={data.account} />

      <RestrictionFold
        data={data}
        open={open}
        decides={decides}
        busy={busy}
        endException={endException}
        cancelLift={cancelLift}
        grantOne={grantOne}
        liftOne={liftOne}
      />

      <GrantDialog open={open} grantOne={grantOne} grant={grant} />
      <LiftDialog noticeDays={data.noticeDays} liftOne={liftOne} lift={lift} />

      <ProfilingFold data={data} />

      <ConsentsFold data={data} />

      <NoticesFold data={data} />

      {data.events.length > 0 && <HistoryFold data={data} />}
    </section>
  );
}

/** Whether support decides here, the busy state, and the actions that end an exception or take back a lifting. */
interface Decide {
  decides: boolean;
  busy: boolean;
  endException: (x: Exception) => Promise<void>;
  cancelLift: () => Promise<void>;
}

/** The restriction folded: purposes, the platform's and organisations' decisions, and the buttons to decide. */
function RestrictionFold({
  data,
  open,
  decides,
  busy,
  endException,
  cancelLift,
  grantOne,
  liftOne,
}: Decide & { data: Rights; open: string[]; grantOne: DialogState; liftOne: DialogState }) {
  const r = data.restriction;
  const p = r?.platform ?? null;
  return (
    <Fold
      title={t("rights.restriction")}
      tone={r ? "warn" : "default"}
      open={!!r}
      meta={
        r
          ? `${t("rights.restrictedLine", { since: when(r.since), ground: t(`rights.grounds.${r.ground}` as MessageKey) })} ${r.purposes.map(purposeName).join(", ")}`
          : t("rights.notRestricted")
      }
    >
      {!r && <p className="text-slate-500">{t("rights.notRestricted")}</p>}
      {r && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1">
            {r.purposes.map((x) => (
              <span key={x} className={`${badge} bg-amber-100 text-amber-900`}>
                {purposeName(x)}
              </span>
            ))}
          </div>
          {p && (
            <PlatformDecisions
              p={p}
              decides={decides}
              busy={busy}
              endException={endException}
              cancelLift={cancelLift}
            />
          )}
          {r.organisations
            .filter((o) => o.exceptions.length || o.lift)
            .map((o) => (
              <div key={o.organisation} className="rounded-lg bg-slate-50 px-3 py-2">
                <p className="font-medium">{t("rights.organisationDecisions", { organisation: o.organisation })}</p>
                {o.exceptions.map((x) => (
                  <p key={x.id}>
                    {t("rights.exception")}: {exceptionLine(x)}
                  </p>
                ))}
                {o.lift && <p>{liftLine(o.lift)}</p>}
              </div>
            ))}
          {!data.platformDecides && <p className="text-xs text-slate-500">{t("rights.organisationDecides")}</p>}
          {decides && (open.length > 0 || (p && !p.lift)) && (
            <div className="flex flex-wrap gap-2">
              {open.length > 0 && (
                <button type="button" className={quiet} disabled={busy} onClick={() => grantOne.show()}>
                  {t("rights.newException")}
                </button>
              )}
              {p && !p.lift && (
                <button
                  type="button"
                  className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-sm font-medium text-red-800 hover:bg-red-50 disabled:opacity-50"
                  disabled={busy}
                  onClick={() => liftOne.show()}
                >
                  {t("rights.liftTitle")}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </Fold>
  );
}

/** The platform's decisions on the restriction: in effect, its exceptions and a lifting, each ended here. */
function PlatformDecisions({
  p,
  decides,
  busy,
  endException,
  cancelLift,
}: Decide & { p: NonNullable<NonNullable<Rights["restriction"]>["platform"]> }) {
  return (
    <div className="rounded-lg bg-slate-50 px-3 py-2">
      <p className="font-medium">{t("rights.platformDecisions")}</p>
      <p className="text-slate-600">
        {p.inEffect.length
          ? t("rights.inEffect", { list: p.inEffect.map(purposeName).join(", ") })
          : t("rights.noneInEffect")}
      </p>
      {p.exceptions.length > 0 && (
        <ul className="mt-1 space-y-1">
          {p.exceptions.map((x) => (
            <li key={x.id}>
              <span>
                {t("rights.exception")}: {exceptionLine(x)}
              </span>
              <p className="whitespace-pre-wrap text-xs text-slate-500">{x.reason}</p>
              {decides && (
                <button type="button" className={`${quiet} mt-1`} disabled={busy} onClick={() => void endException(x)}>
                  {t("rights.endException")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {p.lift && (
        <div className="mt-1">
          <p>{liftLine(p.lift)}</p>
          <p className="whitespace-pre-wrap text-xs text-slate-500">{p.lift.reason}</p>
          {decides && (
            <button type="button" className={`${quiet} mt-1`} disabled={busy} onClick={() => void cancelLift()}>
              {t("rights.cancelLift")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** The form that records an exception for one of the open purposes, with its basis and reason. */
function GrantDialog({
  open,
  grantOne,
  grant,
}: {
  open: string[];
  grantOne: DialogState;
  grant: (f: FormData) => Promise<false | undefined>;
}) {
  return (
    <FormDialog
      {...grantOne.props}
      title={t("rights.newException")}
      description={t("rights.exceptionHint")}
      submitLabel={t("rights.grant")}
      onSubmit={grant}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1">
          {t("rights.purpose")}
          <select className={field} name="purpose" required>
            {open.map((x) => (
              <option key={x} value={x}>
                {purposeName(x)}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          {t("rights.basis")}
          <select className={field} name="basis" required>
            {BASES.map((b) => (
              <option key={b} value={b}>
                {t(`rights.bases.${b}` as MessageKey)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="grid gap-1">
        {t("rights.reason")}
        <textarea className={field} name="reason" required minLength={10} maxLength={2000} rows={4} />
      </label>
    </FormDialog>
  );
}

/** The form that announces the platform's lifting with its reason and the days of notice. */
function LiftDialog({
  noticeDays,
  liftOne,
  lift,
}: {
  noticeDays: number;
  liftOne: DialogState;
  lift: (f: FormData) => Promise<false | undefined>;
}) {
  return (
    <FormDialog
      {...liftOne.props}
      title={t("rights.liftTitle")}
      description={t("rights.liftHint", { days: noticeDays })}
      submitLabel={t("rights.lift")}
      danger
      onSubmit={lift}
    >
      <label className="grid gap-1">
        {t("rights.reason")}
        <textarea className={field} name="reason" required minLength={10} maxLength={2000} rows={4} />
      </label>
    </FormDialog>
  );
}
