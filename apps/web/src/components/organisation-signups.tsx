"use client";

import { useState } from "react";
import { Alert, field, quiet, danger as dangerButton, useMay, when } from "@/components/shell";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { runJob } from "@/lib/jobs";
import { ConfirmAgain } from "@/components/confirm-again";
import { ConfirmDialog, Dialog, FormDialog, useDialog } from "@/components/dialog";
import { Fact, Facts, ListToolbar, matches, More, Rows, SummaryRow } from "@/components/parts";

/*
 * Organisations' sign-ups that wait for their confirmed email (the portal's ADR 0422 and 0453), on
 * the Organisations page's own tab: when the email didn't arrive, the team sends it again, gives the
 * request more time, activates it after checking the person, or rejects it. Each is a job the portal
 * does; the dialog shows its result.
 */

export type SignupState = "waiting" | "expiring" | "expired" | "confirming" | "stuck";
export interface Signup {
  id: string;
  email: string;
  organisationName: string | null;
  slug: string | null;
  kind: string | null;
  region: string | null;
  locale: string | null;
  createdAt: string;
  expiresAt: string;
  claimedAt: string | null;
  betaCodeUsed: boolean;
  state: SignupState;
  openJob: string | null;
}
export interface SignupList {
  available: boolean;
  signups: Signup[];
}
export const loadSignups = () => api<SignupList>("/organisation-signups");

/** Signed-up requests that wait: those that still need someone (not the ones confirmed right now). */
export const waitingCount = (list: SignupList | null | undefined) =>
  list?.signups.filter((s) => s.state !== "confirming").length;

/** "3 h 20 min", "2 d 4 h", "12 min": the time between now and then, either way. */
export function span(ms: number): string {
  const min = Math.max(1, Math.round(Math.abs(ms) / 60_000));
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  const m = min % 60;
  if (d) return h ? `${d} d ${h} h` : `${d} d`;
  if (h) return m ? `${h} h ${m} min` : `${h} h`;
  return `${m} min`;
}
export function timeLeft(expiresAt: string, now = Date.now()): string {
  const ms = new Date(expiresAt).getTime() - now;
  return ms > 0
    ? t("organisationSignups.left", { time: span(ms) })
    : t("organisationSignups.leftNone", { ago: span(ms) });
}

const BADGE: Record<SignupState, string> = {
  waiting: "bg-slate-100 text-slate-700",
  expiring: "bg-amber-100 text-amber-800",
  expired: "bg-red-100 text-red-800",
  confirming: "bg-sky-100 text-sky-800",
  stuck: "bg-red-100 text-red-800",
};

export function OrganisationSignups({
  data,
  error,
  reload,
}: {
  data: SignupList | null;
  error: string | null;
  reload: () => Promise<void>;
}) {
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  if (data && !data.available)
    return (
      <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{t("organisationSignups.unavailable")}</p>
    );
  const shown = data?.signups.filter((s) => matches(filter, s.email, s.organisationName ?? "", s.slug ?? ""));
  const signup = data?.signups.find((s) => s.id === open);
  return (
    <div className="space-y-4">
      <More text={t("organisationSignups.intro")} />
      <Alert text={error} />
      <ListToolbar
        search={{ value: filter, onChange: setFilter, placeholder: t("organisationSignups.search") }}
        count={shown?.length}
      />
      {shown && (
        <Rows empty={t("organisationSignups.none")}>
          {shown.map((s) => (
            <SummaryRow
              key={s.id}
              title={s.organisationName ?? s.slug ?? s.email}
              onOpen={() => setOpen(s.id)}
              badges={
                <>
                  <span className={`rounded px-1.5 py-0.5 text-xs ${BADGE[s.state]}`}>
                    {t(`organisationSignups.states.${s.state}` as MessageKey)}
                  </span>
                  {s.betaCodeUsed && (
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">
                      {t("organisationSignups.betaCode")}
                    </span>
                  )}
                  {s.openJob && (
                    <span className="rounded bg-sky-100 px-1.5 py-0.5 text-xs text-sky-800">
                      {t("organisationSignups.openJob")}
                    </span>
                  )}
                </>
              }
              meta={`${t("organisationSignups.meta", { email: s.email, slug: s.slug ?? "—", created: when(s.createdAt) })} · ${timeLeft(s.expiresAt)}`}
            />
          ))}
        </Rows>
      )}
      <Dialog
        open={!!signup}
        onClose={() => setOpen(null)}
        title={signup?.organisationName ?? signup?.slug ?? ""}
        description={signup && `${signup.email} · ${t(`organisationSignups.states.${signup.state}` as MessageKey)}`}
        size="lg"
      >
        {signup && <SignupDetails key={signup.id} s={signup} onChanged={reload} onGone={() => setOpen(null)} />}
      </Dialog>
    </div>
  );
}

function SignupDetails({ s, onChanged, onGone }: { s: Signup; onChanged: () => Promise<void>; onGone: () => void }) {
  const write = useMay("organisationSignups");
  const resend = useDialog();
  const extend = useDialog();
  const activate = useDialog();
  const reject = useDialog();
  const base = `/organisation-signups/${s.id}`;
  const open = s.state === "waiting" || s.state === "expiring" || s.state === "expired";
  const done = (text: string) => <p className="rounded-lg bg-emerald-50 px-3 py-2 text-emerald-900">{text}</p>;
  const yes = (b: boolean) => t(b ? "organisationSignups.yes" : "organisationSignups.no");

  return (
    <div className="space-y-4">
      {s.state === "stuck" && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{t("organisationSignups.stuckHint")}</p>
      )}
      {s.state === "confirming" && (
        <p className="rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">{t("organisationSignups.confirmingHint")}</p>
      )}
      {s.state === "expired" && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {t("organisationSignups.expiredHint")}
        </p>
      )}
      <Facts>
        <Fact label={t("organisationSignups.facts.email")}>{s.email}</Fact>
        <Fact label={t("organisationSignups.facts.organisation")}>{s.organisationName ?? "—"}</Fact>
        <Fact label={t("organisationSignups.facts.slug")}>{s.slug ?? "—"}</Fact>
        <Fact label={t("organisationSignups.facts.kind")}>
          {[s.kind, s.region, s.locale].filter(Boolean).join(" · ") || "—"}
        </Fact>
        <Fact label={t("organisationSignups.facts.created")}>{when(s.createdAt)}</Fact>
        <Fact label={t("organisationSignups.facts.expires")}>
          {when(s.expiresAt)} · {timeLeft(s.expiresAt)}
        </Fact>
        {s.claimedAt && <Fact label={t("organisationSignups.facts.claimed")}>{when(s.claimedAt)}</Fact>}
        <Fact label={t("organisationSignups.facts.betaCode")}>{yes(s.betaCodeUsed)}</Fact>
      </Facts>

      {write && !s.openJob && (
        <div className="flex flex-wrap gap-2">
          {open && (
            <button type="button" className={quiet} onClick={() => resend.show()}>
              {t("organisationSignups.resend")}
            </button>
          )}
          {open && (
            <button type="button" className={quiet} onClick={() => extend.show()}>
              {t("organisationSignups.extend")}
            </button>
          )}
          {(s.state === "waiting" || s.state === "expiring") && (
            <button type="button" className={quiet} onClick={() => activate.show()}>
              {t("organisationSignups.activate")}
            </button>
          )}
          {s.state !== "confirming" && (
            <button type="button" className={`${dangerButton} ml-auto`} onClick={() => reject.show()}>
              {t("organisationSignups.reject")}
            </button>
          )}
        </div>
      )}

      <ConfirmDialog
        {...resend.props}
        title={t("organisationSignups.resendTitle")}
        body={t("organisationSignups.resendBody")}
        confirmLabel={t("organisationSignups.resend")}
        onConfirm={async () => {
          const { result } = await runJob<{ expiresAt: string }>(`${base}/resend`, {});
          await onChanged();
          return done(t("organisationSignups.resendDone", { until: when(result.expiresAt) }));
        }}
      />
      <ConfirmDialog
        {...extend.props}
        title={t("organisationSignups.extendTitle")}
        body={t("organisationSignups.extendBody")}
        confirmLabel={t("organisationSignups.extend")}
        onConfirm={async () => {
          const { result } = await runJob<{ expiresAt: string }>(`${base}/extend`, {});
          await onChanged();
          return done(t("organisationSignups.extendDone", { until: when(result.expiresAt) }));
        }}
      />
      <ConfirmDialog
        {...reject.props}
        danger
        title={t("organisationSignups.rejectTitle")}
        body={t("organisationSignups.rejectBody")}
        confirmLabel={t("organisationSignups.reject")}
        onConfirm={async () => {
          await runJob(base, undefined, "DELETE");
          onGone();
          await onChanged();
        }}
      />
      <FormDialog
        {...activate.props}
        title={t("organisationSignups.activateTitle", { name: s.organisationName ?? s.slug ?? s.email })}
        size="lg"
        submitLabel={t("organisationSignups.activateSubmit")}
        busyLabel={t("organisationSignups.activateBusy")}
        danger
        onSubmit={async (f) => {
          const { result } = await runJob<{ slug: string; password: boolean; invited: boolean }>(`${base}/activate`, {
            reason: String(f.get("reason") ?? "").trim(),
            checked: f.get("checked") === "on",
          });
          await onChanged();
          const how = result.password
            ? "activateDonePassword"
            : result.invited
              ? "activateDoneInvited"
              : "activateDoneNoMail";
          return done(
            `${t("organisationSignups.activateDone", { slug: result.slug })} ${t(`organisationSignups.${how}` as MessageKey)}`,
          );
        }}
      >
        <p role="alert" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {t("organisationSignups.activateWarning", { email: s.email })}
        </p>
        <More text={t("organisationSignups.activateWhat")} />
        <ConfirmAgain hint={t("organisationSignups.confirmHint")} mode="nested" titled={false} />
        <label className="grid gap-1">
          {t("organisationSignups.reason")}
          <textarea className={field} name="reason" rows={3} required minLength={10} maxLength={2000} autoFocus />
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="checked" required className="mt-1" />
          <span>{t("organisationSignups.checked", { email: s.email })}</span>
        </label>
      </FormDialog>
    </div>
  );
}
