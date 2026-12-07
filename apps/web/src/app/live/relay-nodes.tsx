"use client";

import { useCallback, useState } from "react";
import { Alert, button, quiet, useMay, useData, when } from "@/components/shell";
import { useConfirm } from "@/components/dialog";
import { Rows, SummaryRow } from "@/components/parts";
import { Panel } from "@/components/tabs";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

/** A relay node as the API lists it (live-relay.ts). */
export interface RelayNode {
  id: string;
  name: string;
  region: string;
  publicUrl: string;
  capacity: number;
  version: string | null;
  enabled: boolean;
  fresh: boolean;
  lastSeenAt: string;
  reportAgeSeconds: number;
  createdAt: string;
  activeSessions: number;
  sessions: { open: number; day: number; dayMinutes: number; dayFailed: number } | null;
}
interface RelaySession {
  id: string;
  provider: string;
  mode: string;
  organisation: string | null;
  createdAt: string;
  connectedAt: string | null;
  endedAt: string | null;
  seconds: number | null;
  endReason: string | null;
}

const load = () => api<{ nodes: RelayNode[] }>("/live/relay-nodes").then((r) => r.nodes);

/** How long ago, in the largest whole unit. */
export function age(seconds: number): string {
  if (seconds < 120) return t("live.relay.ago.s", { n: seconds });
  if (seconds < 7200) return t("live.relay.ago.m", { n: Math.round(seconds / 60) });
  if (seconds < 172800) return t("live.relay.ago.h", { n: Math.round(seconds / 3600) });
  return t("live.relay.ago.d", { n: Math.round(seconds / 86400) });
}

/** The relay nodes: on or off, how fresh each report is, and its sessions. */
export function RelayNodes() {
  const { data, error, busy, act } = useData(load);
  const write = useMay("liveServers");
  const [open, setOpen] = useState<string | null>(null);
  const ask = useConfirm();

  async function toggle(n: RelayNode) {
    if (
      n.enabled &&
      !(await ask.confirm({
        title: t("live.relay.switchOff"),
        body: t("live.relay.offConfirm", { name: n.name }),
        confirmLabel: t("live.relay.switchOff"),
      }))
    )
      return;
    void act(() => api(`/live/relay-nodes/${n.id}/enabled`, undefined, "PUT", { enabled: !n.enabled }));
  }

  return (
    <Panel id="relay">
      <Alert text={error} />
      {data && (
        <Rows empty={t("live.relay.none")}>
          {data.map((n) => (
            <SummaryRow
              key={n.id}
              title={n.name}
              selected={open === n.id}
              badges={
                <>
                  <span
                    className={`rounded px-1.5 py-0.5 text-xs ${n.enabled ? "bg-emerald-50 text-emerald-800" : "bg-slate-100"}`}
                  >
                    {n.enabled ? t("live.relay.on") : t("live.relay.off")}
                  </span>
                  <span
                    className={`text-xs ${n.fresh ? "text-emerald-700" : "text-amber-800"}`}
                    title={when(n.lastSeenAt)}
                  >
                    {n.fresh ? t("live.relay.fresh") : t("live.relay.stale", { age: age(n.reportAgeSeconds) })}
                  </span>
                </>
              }
              meta={
                <>
                  {t("live.relay.line", {
                    region: n.region,
                    url: n.publicUrl,
                    active: n.activeSessions,
                    capacity: n.capacity,
                  })}
                  {n.version && ` · ${n.version}`}
                  <span className="block tabular-nums">
                    {n.sessions
                      ? t("live.relay.day", {
                          sessions: n.sessions.day,
                          minutes: n.sessions.dayMinutes,
                          failed: n.sessions.dayFailed,
                          open: n.sessions.open,
                        })
                      : t("live.relay.noPortal")}
                  </span>
                </>
              }
              aside={
                <>
                  <button
                    type="button"
                    className={quiet}
                    aria-expanded={open === n.id}
                    onClick={() => setOpen(open === n.id ? null : n.id)}
                  >
                    {open === n.id ? t("live.relay.hide") : t("live.relay.sessions")}
                  </button>
                  {write && (
                    <button type="button" className={button} disabled={busy} onClick={() => void toggle(n)}>
                      {n.enabled ? t("live.relay.switchOff") : t("live.relay.switchOn")}
                    </button>
                  )}
                </>
              }
            >
              {open === n.id && <NodeSessions id={n.id} />}
            </SummaryRow>
          ))}
        </Rows>
      )}
      {ask.element}
    </Panel>
  );
}

function NodeSessions({ id }: { id: string }) {
  const load = useCallback(
    () => api<{ sessions: RelaySession[] }>(`/live/relay-nodes/${id}/sessions`).then((r) => r.sessions),
    [id],
  );
  const { data, error } = useData(load);
  return (
    <div className="mt-2 space-y-1 text-sm">
      <Alert text={error} />
      {data && data.length === 0 && <p className="text-slate-500">{t("live.relay.noSessions")}</p>}
      {data?.map((s) => (
        <p key={s.id} className="tabular-nums">
          {t("live.relay.session", {
            provider: s.provider,
            mode: s.mode.replace("live_", ""),
            organisation: s.organisation ?? t("live.relay.platformLearner"),
          })}
          <span className="block text-xs text-slate-500">
            {t("live.relay.sessionLine", {
              start: when(s.createdAt),
              seconds: s.seconds === null ? "—" : age(s.seconds),
              end: s.endedAt ? (s.endReason ?? "—") : s.connectedAt ? t("live.relay.running") : t("live.relay.waiting"),
            })}
          </span>
        </p>
      ))}
    </div>
  );
}
