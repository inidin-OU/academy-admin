"use client";

import { useCallback } from "react";
import { Fold } from "@/components/fold";
import { Count, Fact, Facts, Stats } from "@/components/parts";
import { Alert, card, heading, number, Shell, Title, useData, when } from "@/components/shell";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { mediumDate as day } from "@/lib/dates";

interface Next {
  dueNow: number;
  within30Days: number;
  nextAt: string | null;
  notified?: number;
  toNotify30Days?: number;
}
interface Kind {
  kind: string;
  period: { months?: number; days?: number; hours?: number } | null;
  countedFrom: string | null;
  noticeDays: number | null;
  action: string;
  doneBy: string;
  basis: string;
  next: Next | null;
  lastCount: number | null;
}
interface Run {
  startedAt: string;
  finishedAt: string | null;
  scheduled: boolean;
  counts: Record<string, number>;
  failed: string[];
}
interface Plan {
  plan: Kind[];
  lastRun: Run | null;
  runs: Run[];
  archive: { records: number; oldest: string | null };
}

const TABS = ["plan", "runs"] as const;
const period = (p: Kind["period"]) => {
  if (!p) return t("retention.noPeriod");
  if (p.months)
    return p.months % 12 === 0 ? t("retention.years", { n: p.months / 12 }) : t("retention.months", { n: p.months });
  if (p.days) return t("retention.days", { n: p.days });
  return t("retention.hours", { n: p.hours ?? 0 });
};

/**
 * The platform's retention plan (the portal's ADR 0324): key figures on top, then the plan (one folded
 * row per kind of data: period, what goes next and when) and the last runs, a tab each. Counts only.
 */
export default function RetentionPage() {
  return (
    <Shell>
      <RetentionBody />
    </Shell>
  );
}

function RetentionBody() {
  const load = useCallback(() => api<Plan>("/privacy/retention"), []);
  const { data, error } = useData(load);
  const [tab, setTab] = useTab(TABS);
  const dueNow = data ? data.plan.reduce((n, k) => n + (k.next?.dueNow ?? 0), 0) : 0;
  const notSwept = (k: Kind) => (k.doneBy === "sweep" ? t("retention.noRunYet") : t("retention.notSwept"));
  return (
    <>
      <Title title={t("retention.title")} intro={t("retention.intro")} />
      <Alert text={error} />
      {data && (
        <>
          <Stats
            items={[
              {
                label: t("retention.stats.lastRun"),
                value: data.lastRun ? day(data.lastRun.finishedAt) : "—",
                warn: !!data.lastRun?.failed.length,
                hint: data.lastRun
                  ? data.lastRun.scheduled
                    ? t("retention.scheduled")
                    : t("retention.manual")
                  : t("retention.noRun"),
              },
              {
                label: t("retention.stats.archive"),
                value: number.format(data.archive.records),
                hint: data.archive.oldest ? t("retention.stats.oldest", { date: day(data.archive.oldest) }) : undefined,
              },
              { label: t("retention.stats.dueNow"), value: number.format(dueNow) },
            ]}
          />
          <Tabs
            tabs={TABS}
            value={tab}
            onPick={setTab}
            label={(k) => t(`retention.tabs.${k}`)}
            badge={(k) => (k === "runs" ? <Count n={data.runs.length} /> : null)}
          />

          {tab === "plan" && (
            <Panel id="plan">
              <section className="space-y-2">
                <h2 className={heading}>{t("retention.plan")}</h2>
                {data.plan.map((k) => (
                  <Fold
                    key={k.kind}
                    id={k.kind}
                    title={t(`retention.kinds.${k.kind}` as MessageKey)}
                    meta={
                      <>
                        {t("retention.period")}: {period(k.period)} · {t("retention.then")}:{" "}
                        {t(`retention.actions.${k.action}` as MessageKey)} ·{" "}
                        {k.next ? (
                          <>
                            {t("retention.dueNow", { n: number.format(k.next.dueNow) })} ·{" "}
                            {t("retention.within30", { n: number.format(k.next.within30Days) })}
                          </>
                        ) : (
                          notSwept(k)
                        )}
                      </>
                    }
                  >
                    <Facts>
                      <Fact label={t("retention.facts.basis")}>
                        <span className="text-slate-600">{k.basis}</span>
                      </Fact>
                      <Fact label={t("retention.period")}>
                        {period(k.period)}
                        {k.countedFrom && (
                          <span className="block text-xs text-slate-500">
                            {t(`retention.from.${k.countedFrom}` as MessageKey)}
                          </span>
                        )}
                        {k.noticeDays && (
                          <span className="block text-xs text-slate-500">
                            {t("retention.notice", { n: k.noticeDays })}
                          </span>
                        )}
                      </Fact>
                      <Fact label={t("retention.then")}>{t(`retention.actions.${k.action}` as MessageKey)}</Fact>
                      <Fact label={t("retention.by")}>{t(`retention.doneBy.${k.doneBy}` as MessageKey)}</Fact>
                      <Fact label={t("retention.next")}>
                        {k.next ? (
                          <>
                            <span className="block">
                              {t("retention.dueNow", { n: number.format(k.next.dueNow) })} ·{" "}
                              {t("retention.within30", { n: number.format(k.next.within30Days) })}
                            </span>
                            <span className="block text-xs text-slate-500">
                              {t("retention.nextAt", { date: day(k.next.nextAt) })}
                            </span>
                            {k.next.notified !== undefined && (
                              <span className="block text-xs text-slate-500">
                                {t("retention.notified", {
                                  n: number.format(k.next.notified),
                                  soon: number.format(k.next.toNotify30Days ?? 0),
                                })}
                              </span>
                            )}
                            {k.lastCount !== null && (
                              <span className="block text-xs text-slate-500">
                                {t("retention.lastCount", { n: number.format(k.lastCount) })}
                              </span>
                            )}
                          </>
                        ) : (
                          <span className="text-slate-500">{notSwept(k)}</span>
                        )}
                      </Fact>
                    </Facts>
                  </Fold>
                ))}
              </section>
            </Panel>
          )}

          {tab === "runs" && (
            <Panel id="runs">
              <section>
                <h2 className={heading}>{t("retention.lastRun")}</h2>
                <div className={`${card} space-y-1 px-4 py-3 text-sm`}>
                  {data.lastRun ? (
                    <>
                      <p>
                        {t("retention.ranAt", {
                          at: when(data.lastRun.finishedAt),
                          how: data.lastRun.scheduled ? t("retention.scheduled") : t("retention.manual"),
                        })}
                      </p>
                      <p className="text-slate-600">
                        {Object.entries(data.lastRun.counts)
                          .map(([k, n]) => `${t(`retention.counts.${k}` as MessageKey)}: ${number.format(n)}`)
                          .join(" · ")}
                      </p>
                      {data.lastRun.failed.length > 0 && (
                        <p className="text-red-700">
                          {t("retention.failed", {
                            kinds: data.lastRun.failed.map((k) => t(`retention.kinds.${k}` as MessageKey)).join(", "),
                          })}
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="text-slate-500">{t("retention.noRun")}</p>
                  )}
                  <p className="text-slate-600">
                    {t("retention.archive", {
                      n: number.format(data.archive.records),
                      oldest: day(data.archive.oldest),
                    })}
                  </p>
                </div>
              </section>

              {data.runs.length > 1 && (
                <section>
                  <h2 className={heading}>{t("retention.runs")}</h2>
                  <div className={`${card} overflow-x-auto`}>
                    <table className="w-full text-sm">
                      <tbody className="divide-y divide-slate-100">
                        {data.runs.map((r) => (
                          <tr key={r.startedAt}>
                            <td className="px-3 py-1.5 whitespace-nowrap">{when(r.startedAt)}</td>
                            <td className="px-3 py-1.5 text-xs text-slate-600">
                              {Object.entries(r.counts)
                                .filter(([, n]) => n > 0)
                                .map(([k, n]) => `${t(`retention.counts.${k}` as MessageKey)}: ${number.format(n)}`)
                                .join(" · ") || t("retention.nothing")}
                              {r.failed.length > 0 && (
                                <span className="text-red-700">
                                  {" "}
                                  · {t("retention.failedShort", { n: r.failed.length })}
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
            </Panel>
          )}
        </>
      )}
    </>
  );
}
