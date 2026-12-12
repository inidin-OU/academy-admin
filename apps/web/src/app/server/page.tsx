"use client";

/** Operations → Server: the page and its tabs; the hosts, the history and the database tabs share its one load. */
import { useCallback, useState } from "react";
import { Fold } from "@/components/fold";
import { Count, More } from "@/components/parts";
import { Alert, card, heading, Shell, Title, useMay, useData, when } from "@/components/shell";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { api } from "@/lib/api";
import { SERVER_TABS } from "@/lib/menu";
import { Installed } from "./installed";
import { PortalWarnings } from "./portal-warnings";
import { PostQuantum } from "./post-quantum";
import { Database } from "./database";
import { HostCard } from "./host-card";
import { PERIODS, show, type History, type Metric, type Period, type Status } from "./model";
import { RestoreChecks } from "./restore-checks";
import { Trend } from "./trend";
import { ServerUpdates } from "./updates";
import { Verdict } from "./verdict";
import { t, type MessageKey } from "@/lib/i18n";

/**
 * Every server as the console reads its host probe: one entry per server, its state against the limits, and how it
 * went over a day, week, month or year.
 */
export default function ServerPage() {
  return (
    <Shell>
      <ServerBody />
    </Shell>
  );
}

const TABS = SERVER_TABS;

function ServerBody() {
  const [tab, setTab] = useTab(TABS);
  const [period, setPeriod] = useState<Period>("day");
  const load = useCallback(
    () => Promise.all([api<Status>("/server"), api<History>(`/server/history?period=${period}`)]),
    [period],
  );
  const { data, error, busy, act } = useData(load);
  const [status, history] = data ?? [null, null];
  const write = useMay("serverProbes");
  const acceptCert = (address: string) =>
    act(() => api(`/server/probe-pins/${encodeURIComponent(address)}`, undefined, "DELETE"));

  return (
    <>
      <Title title={t("server.title")} intro={t("server.intro", { minutes: status?.staleAfterMinutes ?? 15 })} />
      <Alert text={error} />
      {status && (
        <>
          <Verdict status={status} />
          <PortalWarnings status={status} />
          {status.alerts.length > 0 && (
            <ul className="space-y-1">
              {status.alerts.map((a) => (
                <li key={a.key} role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
                  {a.metric === "service" ? (
                    t("server.serviceAlert", { service: a.detail ?? "", host: a.host, since: when(a.since) })
                  ) : (
                    <>
                      {t("server.alert", {
                        metric: t(`server.metrics.${a.metric}` as MessageKey),
                        host: a.host,
                        value: show(a.metric as Metric, a.value),
                        limit: show(a.metric as Metric, a.limit),
                        since: when(a.since),
                      })}
                      {a.detail && ` · ${a.detail}`}
                    </>
                  )}
                  {a.ticket?.number && ` · ${t("server.ticket", { number: a.ticket.number })}`}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <Tabs
        tabs={TABS}
        value={tab}
        onPick={setTab}
        label={(k) => t(`server.tabs.${k}`)}
        badge={(k) =>
          k === "now" && status ? (
            <Count n={status.hosts.length} warn={status.hosts.some((h) => h.level !== "ok")} />
          ) : null
        }
      />
      {tab === "now" && status && (
        <Panel id="now">
          <section>
            <h2 className={heading}>{t("server.hosts", { count: status.hosts.length })}</h2>
            {status.probes.unwatchedDatabase && (
              <p className="mb-2 rounded border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">
                {t("server.updates.unwatchedDatabase", { host: status.probes.unwatchedDatabase })}
              </p>
            )}
            {status.hosts.length === 0 && (
              <More
                text={t(status.probes.configured ? "server.noHosts" : "server.noProbeCert")}
                className="text-sm text-slate-500"
              />
            )}
            <ul className="grid gap-3 lg:grid-cols-2">
              {status.hosts.map((h) => (
                <HostCard
                  key={h.address}
                  host={h}
                  warnShare={status.warnShare}
                  diskLimit={status.limits.disk}
                  onAcceptCert={
                    write && h.address && h.errorKind === "certificate" ? () => void acceptCert(h.address!) : undefined
                  }
                  busy={busy}
                />
              ))}
            </ul>
          </section>
        </Panel>
      )}
      {tab === "history" && history && (
        <Panel id="history">
          <section>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className={heading}>{t("server.history")}</h2>
              <div
                role="radiogroup"
                aria-label={t("server.period")}
                className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-sm"
              >
                {PERIODS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    role="radio"
                    aria-checked={period === p}
                    onClick={() => setPeriod(p)}
                    className={`rounded-md px-3 py-1 ${period === p ? "bg-brand-600 font-semibold text-white" : "text-slate-600 hover:bg-slate-50"}`}
                  >
                    {t(`server.periods.${p}` as MessageKey)}
                  </button>
                ))}
              </div>
            </div>
            {history.since && Date.now() - new Date(history.since).getTime() < history.hours * 3600_000 && (
              <p className="mb-2 text-xs text-slate-500">{t("server.since", { at: when(history.since) })}</p>
            )}
            {history.hosts.length === 0 && <p className="text-sm text-slate-500">{t("server.noHistory")}</p>}
            {history.hosts.length === 1 &&
              history.hosts.map((h) => (
                <div key={h.host} className={`${card} mb-3 space-y-3 px-4 py-3 text-sm`}>
                  <p className="font-medium">{h.host}</p>
                  {(["load", "memory", "disk"] as const).map((m) => (
                    <Trend
                      key={m}
                      metric={m}
                      points={h.points}
                      summary={h.summary[m]}
                      warnShare={status?.warnShare ?? 0.8}
                      long={history.bucketSeconds >= 3600}
                    />
                  ))}
                </div>
              ))}
            {history.hosts.length > 1 && (
              <div className="space-y-2">
                {history.hosts.map((h) => {
                  const worst = (["load", "memory", "disk"] as const)
                    .map((m) => h.summary[m]?.level)
                    .find((l) => l === "critical" || l === "stale")
                    ? "danger"
                    : (["load", "memory", "disk"] as const).some((m) => h.summary[m]?.level === "warning")
                      ? "warn"
                      : "default";
                  return (
                    <Fold
                      key={h.host}
                      id={h.host}
                      title={h.host}
                      tone={worst}
                      meta={(["load", "memory", "disk"] as const)
                        .map((m) =>
                          h.summary[m]
                            ? `${t(`server.metrics.${m}` as MessageKey)} ${show(m, h.summary[m]!.last)}`
                            : null,
                        )
                        .filter(Boolean)
                        .join(" · ")}
                    >
                      {(["load", "memory", "disk"] as const).map((m) => (
                        <Trend
                          key={m}
                          metric={m}
                          points={h.points}
                          summary={h.summary[m]}
                          warnShare={status?.warnShare ?? 0.8}
                          long={history.bucketSeconds >= 3600}
                        />
                      ))}
                    </Fold>
                  );
                })}
              </div>
            )}
          </section>
        </Panel>
      )}
      {tab === "database" && status && (
        <Panel id="database">
          <Database db={status.database} limit={status.limits.connections} warnShare={status.warnShare} />
        </Panel>
      )}
      <QuietTab tab={tab} />
    </>
  );
}

/** The tabs that load their own data: the restore checks, what is installed where, the updates (ADR 0029), post-quantum (ADR 0035). */
function QuietTab({ tab }: { tab: (typeof TABS)[number] }) {
  const body =
    tab === "restore" ? (
      <RestoreChecks />
    ) : tab === "installed" ? (
      <Installed />
    ) : tab === "updates" ? (
      <ServerUpdates />
    ) : tab === "pq" ? (
      <PostQuantum />
    ) : null;
  return body && <Panel id={tab}>{body}</Panel>;
}
