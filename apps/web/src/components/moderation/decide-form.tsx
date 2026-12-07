"use client";

/** The platform's decision on a notice, the form under a notice in full; a part of its own for its size. */
import { useState, type FormEvent } from "react";
import { purposeBody, purposeReady, type AccessPurpose } from "@/components/access-purpose";
import { useConfirm } from "@/components/dialog";
import { button, danger, field, heading } from "@/components/shell";
import { t, type MessageKey } from "@/lib/i18n";
import { runJob } from "@/lib/jobs";
import { isoOf, onAccount, type NoticeDecision, type NoticeDetail } from "@/lib/moderation";
import { NoteLine, type Note } from "@/components/moderation-statement";
import { ZonedInput } from "@/components/zone-hint";
import { failed, label } from "./common";

/** The platform's decision on a notice: only what fits the kind; a measure names its ground and rule. */
export function DecideForm({
  notice,
  access,
  onDone,
}: {
  notice: NoticeDetail;
  access: AccessPurpose;
  onDone: () => void;
}) {
  const [decision, setDecision] = useState<NoticeDecision>(
    notice.allowed.includes("no_action") ? "no_action" : notice.allowed[0]!,
  );
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const ask = useConfirm();
  const measure = decision !== "no_action";

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (
      !(await ask.confirm({
        title: t(notice.status === "decided" ? "moderation.decide.again" : "moderation.decide.title"),
        body: t("moderation.decide.confirm", {
          decision: t(`moderation.decisions.${decision}` as MessageKey),
          ref: notice.ref,
        }),
        confirmLabel: t("moderation.decide.submit"),
        danger: measure,
      }))
    )
      return;
    setBusy(true);
    setNote(null);
    try {
      const { result } = await runJob<{ reporterTold?: boolean; statementSent?: boolean | null }>(
        `/notices/${notice.id}/decide`,
        {
          ...purposeBody(access),
          decision,
          facts: String(f.get("facts") ?? ""),
          ground: measure ? String(f.get("ground") ?? "terms") : f.get("ground") ? String(f.get("ground")) : null,
          rule: String(f.get("rule") ?? ""),
          automated: f.get("automated") === "on",
          until: onAccount(decision) ? isoOf(String(f.get("until") ?? "")) : null,
        },
      );
      setNote({
        ok: true,
        text: [
          t("moderation.decide.done"),
          result.reporterTold ? t("moderation.decisionMailSent") : t("moderation.decisionMailPending"),
          result.statementSent === null || result.statementSent === undefined
            ? null
            : result.statementSent
              ? t("moderation.decide.statementSent")
              : t("moderation.decide.statementPending"),
        ]
          .filter(Boolean)
          .join(" "),
      });
      onDone();
    } catch (err) {
      setNote({ ok: false, text: failed(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {ask.element}
      <form onSubmit={(e) => void submit(e)} className="space-y-2 border-t border-slate-100 pt-3">
        <h3 className={heading}>
          {t(notice.status === "decided" ? "moderation.decide.again" : "moderation.decide.title")}
        </h3>
        {!purposeReady(access) && <p className="text-xs text-slate-500">{t("moderation.purposeFirst")}</p>}
        <fieldset className="flex flex-wrap gap-3 text-sm">
          <legend className="sr-only">{t("moderation.decide.decision")}</legend>
          {notice.allowed.map((d) => (
            <label key={d} className="flex items-center gap-1.5">
              <input type="radio" name="decision" checked={decision === d} onChange={() => setDecision(d)} />
              {t(`moderation.decisions.${d}` as MessageKey)}
            </label>
          ))}
        </fieldset>
        <label className={label}>
          {t("moderation.decide.facts")}
          <textarea
            name="facts"
            className={field}
            required
            minLength={10}
            maxLength={3000}
            rows={4}
            placeholder={t("moderation.decide.factsHint")}
          />
        </label>
        <div className="flex flex-wrap gap-3">
          <label className={label}>
            {t("moderation.decide.ground")}
            <select
              name="ground"
              className={field}
              defaultValue={measure ? (notice.ground === "illegal" ? "law" : "terms") : ""}
              required={measure}
            >
              {!measure && <option value="">{t("moderation.decide.noGround")}</option>}
              <option value="law">{t("moderation.grounds.law")}</option>
              <option value="terms">{t("moderation.grounds.terms")}</option>
            </select>
          </label>
          <label className={`${label} min-w-64 flex-1`}>
            {t("moderation.decide.rule")}
            <input
              name="rule"
              className={field}
              maxLength={500}
              required={measure}
              minLength={measure ? 3 : undefined}
              placeholder={t("moderation.decide.ruleHint")}
            />
          </label>
          {onAccount(decision) && (
            <label className={label}>
              {t("moderation.decide.until")}
              <ZonedInput name="until" />
            </label>
          )}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="automated" />
          {t("moderation.decide.automated")}
        </label>
        <p className="text-xs text-slate-500">{t("moderation.decide.hint")}</p>
        <button className={measure ? danger : button} disabled={busy || !purposeReady(access)}>
          {t("moderation.decide.submit")}
        </button>
        {busy && (
          <p role="status" className="text-xs text-slate-500">
            {t("moderation.working")}
          </p>
        )}
        <NoteLine note={note} />
      </form>
    </>
  );
}
