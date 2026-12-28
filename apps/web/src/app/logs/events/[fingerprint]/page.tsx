"use client";

// Logs → Errors and events, one kind: its stack, last occurrences and organisations, and its state.
import Link from "next/link";
import { useCallback } from "react";
import { useParams } from "next/navigation";
import { Alert, card, quiet, Shell, Title, useData, useMay, when } from "@/components/shell";
import { RequestLines } from "@/components/log-fetch";
import { AlertTable } from "@/components/ops-event-alarm";
import { LevelBadge, SampleTable } from "@/components/ops-events";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { EVENT_STATES, type EventDetail, type EventState } from "@/lib/ops-events";

/**
 * One kind of error (Logs → Errors and events, ADR 0049): where in the code, how often and since when, its stack, its
 * last occurrences (their jobs link to where they are shown), the organisations it touched and the alerts it raised
 * (ADR 0053). Global administrators mark it known or resolved.
 */
export default function OpsEventPage() {
  return (
    <Shell>
      <OpsEvent />
    </Shell>
  );
}

function OpsEvent() {
  const { fingerprint } = useParams<{ fingerprint: string }>();
  const load = useCallback(
    () => api<{ kind: EventDetail }>(`/logs/events/${fingerprint}`).then((r) => r.kind),
    [fingerprint],
  );
  const { data: kind, error, busy, act } = useData(load);
  const mayChange = useMay("logs");
  const row = "grid grid-cols-[10rem_1fr] gap-2 px-4 py-1.5";
  const mark = (state: EventState) => act(() => api(`/logs/events/${fingerprint}/state`, { state }));
  return (
    <>
      <Title title={t("opsEvents.detail.title")} intro={t("opsEvents.detail.intro")} />
      <Link href="/logs/events" className="text-sm text-sky-800 hover:underline">
        {t("opsEvents.detail.back")}
      </Link>
      <Alert text={error} />
      {kind && (
        <>
          <dl className={`${card} divide-y divide-slate-100 text-sm`}>
            <div className={row}>
              <dt className="text-slate-500">{t("opsEvents.detail.message")}</dt>
              <dd>
                {kind.msg ?? "—"} <LevelBadge level={kind.level} />
              </dd>
            </div>
            <div className={row}>
              <dt className="text-slate-500">{t("opsEvents.component")}</dt>
              <dd className="font-mono text-xs">{kind.component}</dd>
            </div>
            <div className={row}>
              <dt className="text-slate-500">{t("opsEvents.detail.code")}</dt>
              <dd className="font-mono text-xs">{kind.code ?? "—"}</dd>
            </div>
            <div className={row}>
              <dt className="text-slate-500">{t("opsEvents.detail.frame")}</dt>
              <dd className="font-mono text-xs">{kind.frame ?? "—"}</dd>
            </div>
            <div className={row}>
              <dt className="text-slate-500">{t("opsEvents.times")}</dt>
              <dd>
                {kind.count} · {t("opsEvents.firstSeen")} {when(kind.firstSeen)} · {t("opsEvents.lastSeen")}{" "}
                {when(kind.lastSeen)}
              </dd>
            </div>
            <div className={row}>
              <dt className="text-slate-500">{t("opsEvents.state")}</dt>
              <dd className="flex flex-wrap items-center gap-2">
                {t(`opsEvents.states.${kind.state}` as MessageKey)}
                {kind.stateAt && (
                  <span className="text-xs text-slate-400">
                    {t("opsEvents.detail.stateAt", { at: when(kind.stateAt) })}
                  </span>
                )}
                {mayChange &&
                  EVENT_STATES.filter((s) => s !== kind.state).map((s) => (
                    <button key={s} type="button" className={quiet} disabled={busy} onClick={() => void mark(s)}>
                      {t(`opsEvents.detail.mark${s[0]?.toUpperCase()}${s.slice(1)}` as MessageKey)}
                    </button>
                  ))}
              </dd>
            </div>
          </dl>
          {kind.reducedAt && (
            <p className="text-sm text-slate-500">{t("opsEvents.detail.reduced", { at: when(kind.reducedAt) })}</p>
          )}
          <h2 className="text-base font-semibold">{t("opsEvents.detail.stack")}</h2>
          {kind.stack ? (
            <pre className={`${card} overflow-x-auto p-3 font-mono text-xs`}>{kind.stack}</pre>
          ) : (
            <p className="text-sm text-slate-500">{t("opsEvents.detail.noStack")}</p>
          )}
          <Alerts alerts={kind.alerts} />
          <h2 className="text-base font-semibold">{t("opsEvents.detail.samples")}</h2>
          {kind.samples.length ? (
            <SampleTable samples={kind.samples} jobs={kind.jobs} />
          ) : (
            <p className="text-sm text-slate-500">{t("opsEvents.detail.noSamples")}</p>
          )}
          <Affected tenants={kind.tenants} />
          <LastRequest samples={kind.samples} />
        </>
      )}
    </>
  );
}

/** The alerts the kind raised (a new kind, a spike), each with the ticket it went to. */
function Alerts({ alerts }: { alerts: EventDetail["alerts"] }) {
  if (!alerts.length) return null;
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold">{t("opsEvents.alerts.ofKind")}</h2>
      <AlertTable alerts={alerts} withKind={false} />
    </section>
  );
}

/** The lines of the last sample's request from every server (ADR 0052), where a sample has one. */
function LastRequest({ samples }: { samples: EventDetail["samples"] }) {
  const requestId = samples.find((s) => s.requestId)?.requestId;
  return requestId ? <RequestLines requestId={requestId} /> : null;
}

/** The organisations a kind touched: how many, their ids and how often, and their names for administrators. */
function Affected({ tenants }: { tenants: EventDetail["tenants"] }) {
  const named = tenants.some((x) => x.name !== undefined);
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold">
        {t("opsEvents.detail.affected")} · {t("opsEvents.organisations", { n: tenants.length })}
      </h2>
      {tenants.length === 0 ? (
        <p className="text-sm text-slate-500">{t("opsEvents.detail.noneAffected")}</p>
      ) : (
        <ul className={`${card} divide-y divide-slate-100 text-sm`}>
          {tenants.map((x) => (
            <li key={x.id} className="flex flex-wrap gap-3 px-4 py-1.5">
              {x.name && (
                <Link href={`/organisations?id=${x.id}`} className="text-sky-800 hover:underline">
                  {x.name}
                </Link>
              )}
              <span className="font-mono text-xs">{x.id}</span>
              <span className="text-xs text-slate-500">
                {t("opsEvents.detail.count")}: {x.count} · {when(x.lastSeen)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {!named && tenants.length > 0 && <p className="text-xs text-slate-500">{t("opsEvents.detail.idsOnly")}</p>}
    </section>
  );
}
