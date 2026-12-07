"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { Count, Stats } from "@/components/parts";
import { Alert, card, heading, number, quiet, Shell, Title, useMay, useData, when } from "@/components/shell";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";

interface FailingFile {
  kind: string;
  attempts: number;
  firstTriedAt: string;
  lastTriedAt: string | null;
  nextTryAt: string;
  stuck: boolean;
  ticketed: boolean;
}
interface Replay {
  erasureId: string;
  kind: string;
  status: "pending" | "failed" | "queued";
  attempts: number;
  firstTriedAt: string;
  lastTriedAt: string | null;
  nextTryAt: string;
  error: string | null;
  job: { id: string; status: string | null } | null;
  ticketed: boolean;
}
interface Stuck {
  stuckAfter: number;
  files: { queued: number; failing: FailingFile[] };
  replays: Replay[];
}
const TABS = ["files", "replays"] as const;
interface Group {
  kind: string;
  count: number;
  attempts: number;
  firstTriedAt: string;
  lastTriedAt: string | null;
  nextTryAt: string;
  stuck: number;
  ticketed: boolean;
}

/** The failing files by kind: how many, the most attempts, the earliest first and next try, the latest last try. */
function byKind(files: FailingFile[]): Group[] {
  const groups = new Map<string, Group>();
  for (const f of files) {
    const g = groups.get(f.kind);
    if (!g) {
      groups.set(f.kind, {
        kind: f.kind,
        count: 1,
        attempts: f.attempts,
        firstTriedAt: f.firstTriedAt,
        lastTriedAt: f.lastTriedAt,
        nextTryAt: f.nextTryAt,
        stuck: f.stuck ? 1 : 0,
        ticketed: f.ticketed,
      });
      continue;
    }
    g.count++;
    g.attempts = Math.max(g.attempts, f.attempts);
    if (f.firstTriedAt < g.firstTriedAt) g.firstTriedAt = f.firstTriedAt;
    if (f.lastTriedAt && (!g.lastTriedAt || f.lastTriedAt > g.lastTriedAt)) g.lastTriedAt = f.lastTriedAt;
    if (f.nextTryAt < g.nextTryAt) g.nextTryAt = f.nextTryAt;
    if (f.stuck) g.stuck++;
    g.ticketed ||= f.ticketed;
  }
  return [...groups.values()].sort((a, b) => b.stuck - a.stuck || b.count - a.count);
}

/**
 * Deletions the portal couldn't finish yet (its ADR 0316, 0330): files of erased people the store
 * refused, and erasures a restored backup undid, one tab each. Read-only but for "Retry now", which sets them due again.
 */
export default function StuckErasuresPage() {
  return (
    <Shell>
      <StuckBody />
    </Shell>
  );
}

function StuckBody() {
  const load = useCallback(() => api<Stuck>("/privacy/erasures"), []);
  const { data, error, busy, act } = useData(load);
  const write = useMay("privacyErasures");
  const [note, setNote] = useState<string | null>(null);
  const retry = (body: { what: "files" | "replays"; kind?: string }) =>
    void act(async () => {
      const r = await api<{ count: number }>("/privacy/erasures/retry", body);
      setNote(t("stuckErasures.retried", { count: number.format(r.count) }));
    });
  const cell = "px-3 py-1.5 align-top";
  const groups = data ? byKind(data.files.failing) : [];
  const [tab, setTab] = useTab(TABS);
  const stuck = data ? data.files.failing.filter((f) => f.stuck).length : 0;
  return (
    <>
      <Title title={t("stuckErasures.title")} intro={t("stuckErasures.intro")} />
      <Alert text={error} />
      {note && (
        <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          {note}
        </p>
      )}
      {data && (
        <>
          <Tabs
            tabs={TABS}
            value={tab}
            onPick={setTab}
            label={(k) => t(`stuckErasures.tabs.${k}`)}
            badge={(k) =>
              k === "files" ? (
                <Count n={data.files.failing.length} warn={stuck > 0} />
              ) : (
                <Count n={data.replays.length} warn />
              )
            }
          />
          {tab === "files" && (
            <Panel id="files">
              <section>
                <h2 className={heading}>{t("stuckErasures.files")}</h2>
                <div className="pb-2">
                  <Stats
                    items={[
                      { label: t("stuckErasures.stats.queued"), value: number.format(data.files.queued) },
                      { label: t("stuckErasures.stats.failing"), value: number.format(data.files.failing.length) },
                      {
                        label: t("stuckErasures.stats.stuck", { after: data.stuckAfter }),
                        value: number.format(stuck),
                        hint: t("stuckErasures.stats.stuckHint"),
                        warn: stuck > 0,
                      },
                    ]}
                  />
                </div>
                <div className={`${card} overflow-x-auto`}>
                  {groups.length === 0 ? (
                    <p className="px-4 py-3 text-sm text-slate-500">{t("stuckErasures.noFiles")}</p>
                  ) : (
                    <table className="w-full text-sm">
                      <thead className="text-left text-xs text-slate-500">
                        <tr>
                          <th className={cell}>{t("stuckErasures.kind")}</th>
                          <th className={cell}>{t("stuckErasures.count")}</th>
                          <th className={cell}>{t("stuckErasures.attempts")}</th>
                          <th className={cell}>{t("stuckErasures.firstTry")}</th>
                          <th className={cell}>{t("stuckErasures.lastTry")}</th>
                          <th className={cell}>{t("stuckErasures.nextTry")}</th>
                          {write && <th className={cell} />}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {groups.map((g) => (
                          <tr key={g.kind}>
                            <td className={cell}>
                              {t(`stuckErasures.fileKinds.${g.kind}` as MessageKey)}
                              {g.ticketed && (
                                <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">
                                  {t("stuckErasures.ticketed")}
                                </span>
                              )}
                            </td>
                            <td className={cell}>
                              {number.format(g.count)}
                              {g.stuck > 0 && <span className="text-red-700"> ({number.format(g.stuck)})</span>}
                            </td>
                            <td className={cell}>{number.format(g.attempts)}</td>
                            <td className={`${cell} whitespace-nowrap`}>{when(g.firstTriedAt)}</td>
                            <td className={`${cell} whitespace-nowrap`}>{when(g.lastTriedAt)}</td>
                            <td className={`${cell} whitespace-nowrap`}>{when(g.nextTryAt)}</td>
                            {write && (
                              <td className={cell}>
                                {g.kind !== "other" && (
                                  <button
                                    type="button"
                                    className={quiet}
                                    disabled={busy}
                                    onClick={() => retry({ what: "files", kind: g.kind })}
                                  >
                                    {t("stuckErasures.retry")}
                                  </button>
                                )}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
                {write && groups.length > 1 && (
                  <button
                    type="button"
                    className={`${quiet} mt-2`}
                    disabled={busy}
                    onClick={() => retry({ what: "files" })}
                  >
                    {t("stuckErasures.retryAll")}
                  </button>
                )}
              </section>
            </Panel>
          )}

          {tab === "replays" && (
            <Panel id="replays">
              <section>
                <h2 className={heading}>{t("stuckErasures.replays")}</h2>
                <p className="pb-2 text-sm text-slate-600">{t("stuckErasures.replaysHint")}</p>
                <div className={`${card} overflow-x-auto`}>
                  {data.replays.length === 0 ? (
                    <p className="px-4 py-3 text-sm text-slate-500">{t("stuckErasures.noReplays")}</p>
                  ) : (
                    <table className="w-full text-sm">
                      <thead className="text-left text-xs text-slate-500">
                        <tr>
                          <th className={cell}>{t("stuckErasures.erasure")}</th>
                          <th className={cell}>{t("stuckErasures.status")}</th>
                          <th className={cell}>{t("stuckErasures.attempts")}</th>
                          <th className={cell}>{t("stuckErasures.firstTry")}</th>
                          <th className={cell}>{t("stuckErasures.lastTry")}</th>
                          <th className={cell}>{t("stuckErasures.nextTry")}</th>
                          <th className={cell}>{t("stuckErasures.error")}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.replays.map((r) => (
                          <tr key={r.erasureId}>
                            <td className={cell}>
                              <p>{t(`stuckErasures.kinds.${r.kind}` as MessageKey)}</p>
                              <p className="font-mono text-xs text-slate-500">{r.erasureId}</p>
                            </td>
                            <td className={cell}>
                              {t(`stuckErasures.statuses.${r.status}` as MessageKey)}
                              {r.job && (
                                <p className="text-xs">
                                  <Link className="text-brand-600 underline" href={`/jobs/${r.job.id}`}>
                                    {t("stuckErasures.job")}
                                  </Link>
                                </p>
                              )}
                              {r.ticketed && <p className="text-xs text-amber-900">{t("stuckErasures.ticketed")}</p>}
                            </td>
                            <td className={cell}>{number.format(r.attempts)}</td>
                            <td className={`${cell} whitespace-nowrap`}>{when(r.firstTriedAt)}</td>
                            <td className={`${cell} whitespace-nowrap`}>{when(r.lastTriedAt)}</td>
                            <td className={`${cell} whitespace-nowrap`}>
                              {r.status === "queued" ? "—" : when(r.nextTryAt)}
                            </td>
                            <td className={`${cell} font-mono text-xs`}>{r.error ?? "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
                {write && data.replays.some((r) => r.status !== "queued") && (
                  <button
                    type="button"
                    className={`${quiet} mt-2`}
                    disabled={busy}
                    onClick={() => retry({ what: "replays" })}
                  >
                    {t("stuckErasures.retry")}
                  </button>
                )}
              </section>
            </Panel>
          )}
        </>
      )}
    </>
  );
}
