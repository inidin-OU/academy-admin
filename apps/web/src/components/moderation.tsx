"use client";

/**
 * Content moderation's shared parts: a notice in full, opened from the queue. The decision form, the pop-up
 * that enters an emailed notice and a person's measures are parts of their own under components/moderation/.
 */
import { useCallback } from "react";
import { purposeHeaders, type AccessPurpose } from "@/components/access-purpose";
import { CopyLine } from "@/components/copy-line";
import { Alert, heading, useMay, useData, when } from "@/components/shell";
import { read } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { type NoticeDetail } from "@/lib/moderation";
import { StatementCard } from "@/components/moderation-statement";
import { DecideForm } from "./moderation/decide-form";

export { EnterNoticeDialog } from "./moderation/enter-notice";
export { AccountModeration } from "./moderation/account";

const badge = "rounded px-1.5 py-0.5 text-xs";

/**
 * A notice in full, opened with the page's purpose (the console's log keeps it): the reporter, the
 * item and the reported text, the person concerned, the decisions so far with their statements, and
 * for support the platform's decision, which the portal carries out and mails. Shown in the notice's
 * pop-up, so the queue stays where it was.
 */
export function NoticeView({ id, access, onDecided }: { id: string; access: AccessPurpose; onDecided: () => void }) {
  const load = useCallback(
    () => read<{ notice: NoticeDetail }>(`/notices/${id}`, purposeHeaders(access)),
    [id, access],
  );
  const { data, error, reload } = useData(load);
  const write = useMay("people");
  if (error) return <Alert text={error} />;
  if (!data) return <p className="text-xs text-slate-500">{t("moderation.loading")}</p>;
  const n = data.notice;
  return (
    <div className="space-y-3 text-sm">
      <NoticeFacts n={n} />
      {n.measuresInForce.length > 0 && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {t("moderation.detail.measureInForce", {
            kind: t(`moderation.measures.${n.measuresInForce[0]!.kind}` as MessageKey),
          })}
        </p>
      )}
      {n.decisions.length > 0 && (
        <section>
          <h3 className={heading}>{t("moderation.detail.decisions")}</h3>
          <ul className="space-y-1 text-xs">
            {n.decisions.map((d, i) => (
              <li key={i} className="rounded-lg border border-slate-200 px-3 py-2">
                <p className="font-semibold">
                  {t(`moderation.decided.${d.decision}` as MessageKey)} ·{" "}
                  {d.decidedBy === "platform" ? t("moderation.handler.platform") : t("moderation.handler.organisation")}
                  {d.operator || d.actorName ? ` (${d.operator ?? d.actorName})` : ""} · {when(d.createdAt)}
                </p>
                <p>{d.facts}</p>
                {d.ground && (
                  <p className="text-slate-600">
                    {t(`moderation.grounds.${d.ground}` as MessageKey)}
                    {d.rule ? `: ${d.rule}` : ""}
                    {d.automated ? ` · ${t("moderation.automatedShort")}` : ""}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {n.statements.length > 0 && (
        <section className="space-y-1">
          <h3 className={heading}>{t("moderation.detail.statements")}</h3>
          {n.statements.map((s) => (
            <StatementCard key={s.id} s={s} />
          ))}
        </section>
      )}
      {write && (
        <DecideForm
          notice={n}
          access={access}
          onDone={() => {
            void reload();
            onDecided();
          }}
        />
      )}
    </div>
  );
}

/** The notice's facts as a list: reporter, item, ground, explanation, the person concerned, who handles it, mails. */
function NoticeFacts({ n }: { n: NoticeDetail }) {
  return (
    <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[12rem_1fr]">
      <dt className="text-slate-500">{t("moderation.detail.reporter")}</dt>
      <dd>
        {n.reporter.name || "—"} {n.reporter.email ? `<${n.reporter.email}>` : ""}{" "}
        {n.source === "email" ? <span className={`${badge} bg-slate-100`}>{t("moderation.byEmail")}</span> : null}
      </dd>
      {n.enteredBy && (
        <>
          <dt className="text-slate-500">{t("moderation.detail.enteredBy")}</dt>
          <dd>{n.enteredBy}</dd>
        </>
      )}
      <dt className="text-slate-500">{t("moderation.detail.item")}</dt>
      <dd>
        {t(`moderation.kinds.${n.item.kind}` as MessageKey)}
        {n.item.label ? ` · ${n.item.label}` : ""}
        {n.item.id ? <span className="ml-2 font-mono text-xs text-slate-500">{n.item.id}</span> : null}
      </dd>
      {n.item.link && (
        <>
          <dt className="text-slate-500">{t("moderation.detail.link")}</dt>
          <dd>
            <CopyLine value={n.item.link} label={t("moderation.detail.link")} />
          </dd>
        </>
      )}
      <dt className="text-slate-500">{t("moderation.detail.why")}</dt>
      <dd>
        <span className={`${badge} ${n.ground === "illegal" ? "bg-red-50 text-red-800" : "bg-slate-100"}`}>
          {t(`moderation.categories.${n.category}` as MessageKey)}
        </span>
      </dd>
      <dt className="text-slate-500">{t("moderation.detail.explanation")}</dt>
      <dd className="whitespace-pre-wrap">{n.explanation}</dd>
      {n.item.excerpt && (
        <>
          <dt className="text-slate-500">{t("moderation.detail.excerpt")}</dt>
          <dd className="max-h-48 overflow-y-auto rounded bg-slate-50 px-2 py-1 whitespace-pre-wrap">
            {n.item.excerpt}
          </dd>
        </>
      )}
      <dt className="text-slate-500">{t("moderation.detail.affected")}</dt>
      <dd>
        {n.affected
          ? `${n.affected.name || "—"}${n.affected.email ? ` <${n.affected.email}>` : ""}`
          : t("moderation.detail.noAffected")}
      </dd>
      <dt className="text-slate-500">{t("moderation.detail.responsible")}</dt>
      <dd>
        {n.organisation ? n.organisation.name : t("moderation.platformContent")} ·{" "}
        {t(`moderation.handler.${n.handler}` as MessageKey)}
        {n.escalatedAt ? ` · ${t("moderation.escalated", { at: when(n.escalatedAt) })}` : ""}
      </dd>
      <dt className="text-slate-500">{t("moderation.detail.mails")}</dt>
      <dd>
        {[
          n.receiptSent ? t("moderation.receiptSent") : t("moderation.receiptPending"),
          n.reporterTold === null
            ? null
            : n.reporterTold
              ? t("moderation.decisionMailSent")
              : t("moderation.decisionMailPending"),
        ]
          .filter(Boolean)
          .join(" · ")}
      </dd>
    </dl>
  );
}
