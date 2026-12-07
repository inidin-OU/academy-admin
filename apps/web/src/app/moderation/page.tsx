"use client";

import { useCallback, useState } from "react";
import { noPurpose, PurposeBar, type AccessPurpose } from "@/components/access-purpose";
import { Dialog, useDialog } from "@/components/dialog";
import { EnterNoticeDialog, NoticeView } from "@/components/moderation";
import { Count, More, Rows, SummaryRow } from "@/components/parts";
import { Alert, button, card, field, quiet, Shell, Title, useMay, useData, when } from "@/components/shell";
import { Tabs, useTab } from "@/components/tabs";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import {
  mailState,
  NOTICE_QUEUES,
  purposeFor,
  type NoticeQueue,
  type NoticeSummary,
  type StatementSummary,
} from "@/lib/moderation";

interface List {
  queue: string;
  notices: NoticeSummary[];
  counts: Record<string, number>;
  organisationDays: number;
}

/**
 * Content moderation (the portal's ADR 0332; DSA Art. 16 and 17): the notices the platform's team
 * decides, those of illegal content an organisation decides first, and the decided ones; entering a
 * notice that came by email; the statements of reasons. The lists carry no names or texts; opening a
 * notice states the purpose (the bar), and without another one the notice's number is the note.
 * A notice opens in a pop-up with its decision, so the queue stays in place.
 */
export default function ModerationPage() {
  return (
    <Shell>
      <ModerationBody />
    </Shell>
  );
}

function ModerationBody() {
  const [access, setAccess] = useState<AccessPurpose>({ ...noPurpose, accessPurpose: "legal_duty" });
  const [tab, setTab] = useTab(NOTICE_QUEUES);
  const [open, setOpen] = useState<{ id: string; ref: number; access: AccessPurpose } | null>(null);
  const entering = useDialog();
  const write = useMay("moderation");
  const settings = useMay("moderation.deadline");
  const load = useCallback(
    () => (tab === "statements" ? Promise.resolve(null) : api<List>(`/notices?queue=${tab}`)),
    [tab],
  );
  const { data, error, reload } = useData(load);
  const loadStatements = useCallback(
    () => (tab === "statements" ? api<{ statements: StatementSummary[] }>("/statements") : Promise.resolve(null)),
    [tab],
  );
  const statements = useData(loadStatements);

  const pick = (k: NoticeQueue) => {
    setOpen(null);
    setTab(k);
  };
  const counts = data?.counts;

  return (
    <>
      <Title
        title={t("moderation.title")}
        intro={t("moderation.intro")}
        actions={
          write && (
            <button type="button" className={button} onClick={() => entering.show()}>
              + {t("moderation.enter.open")}
            </button>
          )
        }
      />
      <PurposeBar value={access} onChange={setAccess} />
      <More text={t("moderation.purposeHint")} />
      {write && (
        <EnterNoticeDialog
          {...entering.props}
          access={access}
          onDone={(ref) => {
            void reload();
            if (ref) setTab("platform");
          }}
        />
      )}
      <Tabs
        tabs={NOTICE_QUEUES}
        value={tab}
        onPick={pick}
        label={(k) => t(`moderation.queues.${k}` as MessageKey)}
        badge={(k) =>
          counts && k !== "statements" && counts[k] ? <Count n={counts[k]} warn={k === "platform"} /> : null
        }
      />
      <Alert text={error ?? statements.error} />
      <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`} className="space-y-3">
        {tab !== "statements" && (
          <More text={t(`moderation.queueHints.${tab}` as MessageKey, { days: data?.organisationDays ?? 7 })} />
        )}
        {tab === "organisations" && data && settings && (
          <DeadlineEditor days={data.organisationDays} onSaved={() => void reload()} />
        )}
        {data && (
          <Rows empty={t("moderation.none")}>
            {data.notices.map((n) => (
              <SummaryRow
                key={n.id}
                selected={open?.id === n.id}
                title={
                  <>
                    #{n.ref} · {t(`moderation.kinds.${n.kind}` as MessageKey)}
                  </>
                }
                onOpen={() => setOpen({ id: n.id, ref: n.ref, access: purposeFor(access, n.ref) })}
                badges={
                  <>
                    <span
                      className={`rounded px-1.5 py-0.5 text-xs ${n.ground === "illegal" ? "bg-red-50 text-red-800" : "bg-slate-100"}`}
                    >
                      {t(`moderation.categories.${n.category}` as MessageKey)}
                    </span>
                    {n.source === "email" && (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">{t("moderation.byEmail")}</span>
                    )}
                  </>
                }
                meta={[
                  n.organisation ? n.organisation.name : t("moderation.platformContent"),
                  t("moderation.received", { at: when(n.receivedAt) }),
                  n.escalatedAt ? t("moderation.escalated", { at: when(n.escalatedAt) }) : null,
                  n.dueAt ? t("moderation.due", { at: when(n.dueAt) }) : null,
                  n.status === "decided"
                    ? t("moderation.decidedAs", {
                        decision: t(`moderation.decided.${n.decision ?? "no_action"}` as MessageKey),
                        at: when(n.decidedAt),
                      })
                    : t(`moderation.handler.${n.handler}` as MessageKey),
                  n.receiptSent ? null : t("moderation.receiptPending"),
                  n.reporterTold === false ? t("moderation.decisionMailPending") : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                aside={
                  <button
                    type="button"
                    className={quiet}
                    onClick={() => setOpen({ id: n.id, ref: n.ref, access: purposeFor(access, n.ref) })}
                  >
                    {t("moderation.openNotice")}
                  </button>
                }
              />
            ))}
          </Rows>
        )}
        {tab === "statements" && statements.data && (
          <>
            <More text={t("moderation.statements.intro")} />
            {statements.data.statements.length === 0 ? (
              <p className="text-sm text-slate-500">{t("moderation.statements.none")}</p>
            ) : (
              <div className={`${card} overflow-x-auto`}>
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-slate-500">
                    <tr>
                      <th className="px-3 py-1.5">#</th>
                      <th className="px-3 py-1.5">{t("moderation.statements.action")}</th>
                      <th className="px-3 py-1.5">{t("moderation.statements.by")}</th>
                      <th className="px-3 py-1.5">{t("moderation.statements.ground")}</th>
                      <th className="px-3 py-1.5">{t("moderation.statements.notice")}</th>
                      <th className="px-3 py-1.5">{t("moderation.statements.created")}</th>
                      <th className="px-3 py-1.5">{t("moderation.statements.mail")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {statements.data.statements.map((s) => (
                      <tr key={s.id}>
                        <td className="px-3 py-1.5 tabular-nums">{s.ref}</td>
                        <td className="px-3 py-1.5">
                          {t(`moderation.actions.${s.action}` as MessageKey)}
                          {s.automated ? ` · ${t("moderation.automatedShort")}` : ""}
                        </td>
                        <td className="px-3 py-1.5">
                          {s.decidedBy === "platform"
                            ? t("moderation.handler.platform")
                            : (s.organisation?.name ?? t("moderation.handler.organisation"))}
                        </td>
                        <td className="px-3 py-1.5">
                          {t(`moderation.grounds.${s.ground}` as MessageKey)}
                          {s.rule ? `: ${s.rule}` : ""}
                        </td>
                        <td className="px-3 py-1.5">{s.noticeRef ? `#${s.noticeRef}` : "—"}</td>
                        <td className="px-3 py-1.5">{when(s.createdAt)}</td>
                        <td className="px-3 py-1.5">
                          {t(`moderation.mail.${mailState(s)}` as MessageKey, { at: s.sentAt ? when(s.sentAt) : "" })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
      {!write && <p className="text-xs text-slate-500">{t("moderation.readOnly")}</p>}
      <Dialog
        open={!!open}
        onClose={() => setOpen(null)}
        title={open ? t("moderation.noticeTitle", { ref: open.ref }) : ""}
        size="lg"
      >
        {open && <NoticeView key={open.id} id={open.id} access={open.access} onDecided={() => void reload()} />}
      </Dialog>
    </>
  );
}

/** The organisations' deadline, for portal and console at once (the platform's setting; the portal escalates by it within a minute). */
function DeadlineEditor({ days, onSaved }: { days: number; onSaved: () => void }) {
  const [value, setValue] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = value ?? String(days);
  const n = Number(shown);
  const valid = Number.isInteger(n) && n >= 1 && n <= 60;
  const save = async () => {
    setError(null);
    try {
      await api("/notices/deadline", undefined, "PUT", { days: n });
      setValue(null);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <label className="flex items-center gap-2">
        {t("moderation.deadline.label")}
        <input
          className={`${field} w-20`}
          type="number"
          min={1}
          max={60}
          step={1}
          value={shown}
          onChange={(e) => setValue(e.target.value)}
        />
        {t("moderation.deadline.days")}
      </label>
      {value !== null && Number(value) !== days && (
        <button type="button" className={button} disabled={!valid} onClick={() => void save()}>
          {t("moderation.deadline.save")}
        </button>
      )}
      <Alert text={error} />
    </div>
  );
}
