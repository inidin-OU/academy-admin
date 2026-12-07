"use client";

/** The erasures page: its two tabs and the table of organisations leaving; the dialogs per row sit beside it. */
import { useCallback } from "react";
import Link from "next/link";
import { Count } from "@/components/parts";
import { Alert, card, heading, number, Shell, Title, useMay, useData, when } from "@/components/shell";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { api } from "@/lib/api";
import { errorText, t, type MessageKey } from "@/lib/i18n";
import { mediumDate as day } from "@/lib/dates";
import { EnterInstruction } from "./enter-instruction";
import { EraseNow } from "./erase-now";
import { archivedOf, type Leaving, type Result, type Schedule } from "./model";
import { Waiting } from "./waiting";

const TABS = ["leaving", "erased"] as const;
const TONE: Record<Leaving["state"], string> = {
  scheduled: "bg-slate-100 text-slate-700",
  notices_missing: "bg-amber-100 text-amber-900",
  lab_node: "bg-amber-100 text-amber-900",
  due: "bg-red-50 text-red-800",
};

/**
 * Organisations that left (the portal's ADR 0315): when and why each is erased, where it stands, and
 * erasing a due one (the platform job erase_organisation) in a pop-up, with a purpose and the name typed in.
 * Earlier, on the controller's instruction (ADR 0374, 0439): one person enters it, a second confirms it.
 * Two tabs: the ones leaving, and the ones erased lately.
 */
export default function ErasuresPage() {
  return (
    <Shell>
      <ErasuresBody />
    </Shell>
  );
}

function ErasuresBody() {
  const load = useCallback(() => api<Schedule>("/organisations/erasures"), []);
  const { data, error, reload } = useData(load);
  const write = useMay("organisations.erase");
  const [tab, setTab] = useTab(TABS);
  const cell = "px-3 py-1.5 align-top";
  const due = data ? data.organisations.filter((o) => o.state === "due").length : 0;
  return (
    <>
      <Title title={t("erasures.title")} intro={t("erasures.intro")} />
      <Alert text={error} />
      {data && !data.portalReady && (
        <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {t("erasures.outdated")}
        </p>
      )}
      {data && (
        <>
          <Tabs
            tabs={TABS}
            value={tab}
            onPick={setTab}
            label={(k) => t(`erasures.tabs.${k}`)}
            badge={(k) =>
              k === "leaving" ? (
                <>
                  <Count n={data.organisations.length} />
                  {due > 0 && (
                    <span className="rounded-full bg-red-50 px-1.5 text-xs font-semibold text-red-800">
                      {t("erasures.dueBadge", { n: due })}
                    </span>
                  )}
                </>
              ) : (
                <Count n={data.erased.length} />
              )
            }
          />

          {tab === "leaving" && (
            <Panel id="leaving">
              <section>
                <div className={`${card} overflow-x-auto`}>
                  {data.organisations.length === 0 ? (
                    <p className="px-4 py-3 text-sm text-slate-500">{t("erasures.none")}</p>
                  ) : (
                    <table className="w-full text-sm">
                      <thead className="text-left text-xs text-slate-500">
                        <tr>
                          <th className={cell}>{t("erasures.organisation")}</th>
                          <th className={cell}>{t("erasures.why")}</th>
                          <th className={cell}>{t("erasures.when")}</th>
                          <th className={cell}>{t("erasures.notices")}</th>
                          <th className={cell}>{t("erasures.state")}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.organisations.map((o) => (
                          <tr key={o.tenantId}>
                            <td className={cell}>
                              <p className="font-medium">{o.name}</p>
                              <p className="text-xs text-slate-500">{o.slug}</p>
                            </td>
                            <td className={`${cell} max-w-sm text-slate-600`}>
                              {t(`erasures.basis.${o.basis}` as MessageKey, { date: day(o.exportEndedAt) })}
                            </td>
                            <td className={`${cell} whitespace-nowrap`}>{day(o.eraseAt)}</td>
                            <td className={`${cell} text-xs text-slate-600`}>
                              {t("erasures.noticesLine", { first: day(o.firstNoticeAt), last: day(o.lastNoticeAt) })}
                            </td>
                            <td className={cell}>
                              <span className={`rounded px-1.5 py-0.5 text-xs ${TONE[o.state]}`}>
                                {t(`erasures.states.${o.state}` as MessageKey)}
                              </span>
                              {o.job && (
                                <p className="mt-1 text-xs text-slate-500">
                                  {t("erasures.lastJob")}:{" "}
                                  <Link className="text-brand-600 underline" href={`/jobs/${o.job.id}`}>
                                    {t(`log.jobStatus.${o.job.status}` as MessageKey)}
                                  </Link>
                                  {o.job.status === "failed" && <> · {errorText(o.job.code ?? "job_failed")}</>}
                                </p>
                              )}
                              {o.state === "due" && write && data.portalReady && <EraseNow org={o} onDone={reload} />}
                              {data.instructions
                                .filter((i) => i.tenantId === o.tenantId)
                                .map((i) => (
                                  <Waiting
                                    key={i.id}
                                    instruction={i}
                                    write={write && data.portalReady}
                                    onDone={reload}
                                  />
                                ))}
                              {o.state !== "due" &&
                                write &&
                                data.portalReady &&
                                !data.instructions.some((i) => i.tenantId === o.tenantId && !i.expired) && (
                                  <EnterInstruction org={o} days={data.instructionDays} onDone={reload} />
                                )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </section>
            </Panel>
          )}

          {tab === "erased" && (
            <Panel id="erased">
              <section>
                <h2 className={heading}>{t("erasures.erased")}</h2>
                {data.erased.length === 0 ? (
                  <p className="text-sm text-slate-500">{t("ui.none")}</p>
                ) : (
                  <ul className={`${card} divide-y divide-slate-100 text-sm`}>
                    {data.erased.map((j) => {
                      const r = (j.result ?? {}) as Result;
                      return (
                        <li key={j.id} className="flex flex-wrap items-baseline gap-x-3 px-3 py-1.5">
                          <span className="whitespace-nowrap text-slate-500">{when(j.finishedAt)}</span>
                          <span className="font-medium">{r.organisation ?? "—"}</span>
                          <span className="text-slate-600">
                            {t("erasures.erasedLine", {
                              members: number.format(r.members ?? 0),
                              accounts: number.format(r.accountsGone ?? 0),
                              files: number.format(r.files ?? 0),
                              archived: number.format(archivedOf(r)),
                            })}
                          </span>
                          {r.afterRestore && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">
                              {t("erasures.afterRestore")}
                            </span>
                          )}
                          <span className="text-slate-500">{j.requestedBy}</span>
                          <Link className="text-brand-600 underline" href={`/jobs/${j.id}`}>
                            {t("erasures.showJob")}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </Panel>
          )}
        </>
      )}
    </>
  );
}
