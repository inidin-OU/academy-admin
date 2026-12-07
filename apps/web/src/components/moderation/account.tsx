"use client";

/** A person's measures with restricting, suspending and lifting; apart, as only Support → People shows them. */
import { useCallback, useState, type FormEvent } from "react";
import { purposeBody, purposeHeaders, type AccessPurpose } from "@/components/access-purpose";
import { FormDialog, useConfirm, useDialog } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { Alert, danger, field, quiet, useMay, useData, when } from "@/components/shell";
import { read } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { runJob } from "@/lib/jobs";
import { isoOf, type Measure, type NoticeSummary, type Statement } from "@/lib/moderation";
import { NoteLine, StatementCard, type Note } from "@/components/moderation-statement";
import { ZonedInput } from "@/components/zone-hint";
import { failed, label } from "./common";

interface AccountView {
  account: { id: string; name: string; email: string };
  inForce: Measure | null;
  measures: Measure[];
  statements: Statement[];
  notices: NoticeSummary[];
}

/**
 * A person's measures (Support → People): the platform's restriction or suspension in force, its
 * history, the statements of reasons they received and the notices about their content; for support,
 * restricting, suspending (in a pop-up) or lifting, each a platform job the portal carries out and mails.
 */
export function AccountModeration({ accountId, access: current }: { accountId: string; access: AccessPurpose }) {
  const [access] = useState(current);
  const load = useCallback(
    () => read<AccountView>(`/accounts/${accountId}/moderation`, purposeHeaders(access)),
    [accountId, access],
  );
  const { data, error, reload } = useData(load);
  const write = useMay("people");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const [problem, setProblem] = useState<Note>(null);
  const taking = useDialog();
  const ask = useConfirm();

  async function run(fn: () => Promise<unknown>, done: string) {
    setBusy(true);
    setNote(null);
    try {
      await fn();
      setNote({ ok: true, text: done });
      await reload();
    } catch (err) {
      setNote({ ok: false, text: failed(err) });
    } finally {
      setBusy(false);
    }
  }
  async function moderate(f: FormData) {
    const kind = String(f.get("kind") ?? "restricted");
    if (
      !(await ask.confirm({
        title: t("moderation.account.submit"),
        body: t(`moderation.account.confirm.${kind}` as MessageKey, { email: data!.account.email }),
        danger: true,
      }))
    )
      return false;
    setProblem(null);
    try {
      await runJob(`/accounts/${accountId}/moderation`, {
        ...purposeBody(access),
        kind,
        facts: String(f.get("facts") ?? ""),
        ground: String(f.get("ground") ?? "terms"),
        rule: String(f.get("rule") ?? ""),
        until: isoOf(String(f.get("until") ?? "")),
      });
    } catch (err) {
      setProblem({ ok: false, text: failed(err) });
      return false;
    }
    setNote({ ok: true, text: t("moderation.account.done") });
    await reload();
  }
  function lift(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void run(
      () =>
        runJob(`/accounts/${accountId}/moderation`, undefined, "DELETE", {
          ...purposeBody(access),
          note: String(f.get("note") ?? ""),
        }),
      t("moderation.account.lifted"),
    );
  }

  if (error) return <Alert text={error} />;
  if (!data) return <p className="text-xs text-slate-500">{t("moderation.loading")}</p>;
  return (
    <div className="space-y-2 rounded-xl bg-slate-50 p-3 text-sm">
      {ask.element}
      <h3 className="font-semibold">{t("moderation.account.title")}</h3>
      <p className="flex flex-wrap items-center gap-2">
        <span className="flex-1">
          {data.inForce
            ? t("moderation.account.inForce", {
                kind: t(`moderation.measures.${data.inForce.kind}` as MessageKey),
                until: data.inForce.until ? when(data.inForce.until) : t("moderation.account.noEnd"),
              })
            : t("moderation.account.none")}
        </span>
        {write && (
          <button
            type="button"
            className={danger}
            disabled={busy}
            onClick={() => {
              setProblem(null);
              taking.show();
            }}
          >
            {t("moderation.account.submit")}
          </button>
        )}
      </p>
      {data.measures.length > 0 && (
        <Fold title={t("moderation.account.history")} meta={String(data.measures.length)}>
          <ul className="space-y-1 text-xs">
            {data.measures.map((m) => (
              <li key={m.id} className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                <p className="font-semibold">
                  {t(`moderation.measures.${m.kind}` as MessageKey)} · {when(m.createdAt)} · {m.operator}
                  {m.noticeRef ? ` · #${m.noticeRef}` : ""}
                </p>
                <p>{m.facts}</p>
                <p className="text-slate-600">
                  {t(`moderation.grounds.${m.ground}` as MessageKey)}: {m.rule}
                  {m.until ? ` · ${t("moderation.until", { at: when(m.until) })}` : ""}
                  {m.liftedAt
                    ? ` · ${t("moderation.account.liftedAt", { at: when(m.liftedAt), by: m.liftedBy ?? "" })}`
                    : ""}
                </p>
              </li>
            ))}
          </ul>
        </Fold>
      )}
      {data.statements.length > 0 && (
        <Fold title={t("moderation.detail.statements")} meta={String(data.statements.length)}>
          {data.statements.map((s) => (
            <StatementCard key={s.id} s={s} />
          ))}
        </Fold>
      )}
      {data.notices.length > 0 && (
        <p className="text-xs text-slate-600">
          {t("moderation.account.notices", { refs: data.notices.map((n) => `#${n.ref}`).join(", ") })}
        </p>
      )}
      {write && (
        <>
          <FormDialog
            {...taking.props}
            title={t("moderation.account.submit")}
            description={data.account.email}
            size="lg"
            danger
            submitLabel={t("moderation.account.submit")}
            busyLabel={t("moderation.working")}
            onSubmit={moderate}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={label}>
                {t("moderation.account.kind")}
                <select name="kind" className={field} defaultValue="restricted">
                  <option value="restricted">{t("moderation.measures.restricted")}</option>
                  <option value="suspended">{t("moderation.measures.suspended")}</option>
                </select>
              </label>
              <label className={label}>
                {t("moderation.decide.ground")}
                <select name="ground" className={field} defaultValue="terms">
                  <option value="law">{t("moderation.grounds.law")}</option>
                  <option value="terms">{t("moderation.grounds.terms")}</option>
                </select>
              </label>
              <label className={label}>
                {t("moderation.decide.rule")}
                <input
                  name="rule"
                  className={field}
                  required
                  minLength={3}
                  maxLength={500}
                  placeholder={t("moderation.decide.ruleHint")}
                />
              </label>
              <label className={label}>
                {t("moderation.decide.until")}
                <ZonedInput name="until" />
              </label>
            </div>
            <label className={label}>
              {t("moderation.decide.facts")}
              <textarea
                name="facts"
                className={field}
                rows={3}
                required
                minLength={10}
                maxLength={3000}
                placeholder={t("moderation.decide.factsHint")}
              />
            </label>
            <NoteLine note={problem} />
          </FormDialog>
          {data.inForce && (
            <form onSubmit={lift} className="flex flex-wrap items-end gap-2">
              <label className={`${label} min-w-64 flex-1`}>
                {t("moderation.account.liftNote")}
                <input name="note" className={field} required minLength={5} maxLength={2000} />
              </label>
              <button className={quiet} disabled={busy}>
                {t("moderation.account.lift")}
              </button>
            </form>
          )}
        </>
      )}
      {busy && (
        <p role="status" className="text-xs text-slate-500">
          {t("moderation.working")}
        </p>
      )}
      <NoteLine note={note} />
    </div>
  );
}
