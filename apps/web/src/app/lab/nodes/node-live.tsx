"use client";

import { useState } from "react";
import { number, quiet, when } from "@/components/shell";
import { More } from "@/components/parts";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import type { Node, NodeImage } from "./node-images";

/*
 * What is on a node: its images as the image builder has them (the portal's ADR 0493), and its host
 * read now through its host probe (ADR 0001) instead of at the next five-minute round.
 */

interface Live {
  checkedAt: string;
  reachable: boolean;
  error: string | null;
  host: string;
  cpus: number | null;
  load: [number, number, number] | null;
  memory: { totalBytes: number; freeBytes: number } | null;
  disks: { path: string; totalBytes: number; freeBytes: number }[];
  uptimeSeconds: number | null;
  services: { name: string; state: string }[];
  releases: { repo: string; commit: string }[];
}
interface Refreshed {
  images: NodeImage[];
  live: Live | null;
  why: "no_probe_certificate" | "no_address" | null;
}

const GB = 1024 ** 3;
const gb = (bytes: number) => number.format(Math.round((bytes / GB) * 10) / 10);
const pct = (m: { totalBytes: number; freeBytes: number }) =>
  m.totalBytes ? Math.round((100 * (m.totalBytes - m.freeBytes)) / m.totalBytes) : 0;
function duration(seconds: number) {
  const d = Math.floor(seconds / 86_400);
  const h = Math.floor((seconds % 86_400) / 3600);
  return d ? `${d} d ${h} h` : `${h} h ${Math.floor((seconds % 3600) / 60)} min`;
}
const badge = (state: NodeImage["state"]) =>
  state === "active"
    ? "bg-emerald-50 text-emerald-800"
    : state === "failed"
      ? "bg-amber-100 text-amber-900"
      : "bg-slate-100 text-slate-700";

/** The node's images, and "Read the host now" with what its host probe says. */
export function NodeLive({ n, reload }: { n: Node; reload: () => Promise<unknown> }) {
  const [got, setGot] = useState<Refreshed | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A node from an older answer (a status change) may come without its list.
  const images = got?.images ?? n.imageList ?? [];
  async function refresh() {
    setBusy(true);
    setError(null);
    try {
      setGot(await api<Refreshed>(`/lab/nodes/${n.id}/refresh`, {}));
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2 border-t border-slate-100 pt-3 text-xs">
      <h3 className="text-sm font-semibold">{t("lab.live.images")}</h3>
      {images.length === 0 ? (
        <p className="text-slate-500">{t("lab.live.noImages")}</p>
      ) : (
        <ul className="space-y-1">
          {images.map((i) => (
            <li key={`${i.own}-${i.key}`} className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{i.key}</span>
              {i.own && <span className="text-slate-500">({t("lab.live.own")})</span>}
              <span className={`rounded px-1.5 py-0.5 ${badge(i.state)}`}>
                {t(`lab.live.states.${i.state}` as MessageKey)}
              </span>
              {i.active !== null && <span className="text-slate-600">{t("lab.live.runs", { v: i.active })}</span>}
              {i.wanted !== null && i.wanted !== i.active && (
                <span className="text-slate-600">{t("lab.live.wants", { v: i.wanted })}</span>
              )}
              {i.builtAt && (
                <span className="text-slate-500">
                  {t("lab.live.built", {
                    at: when(i.builtAt),
                    size: i.sizeMb === null ? "–" : number.format(i.sizeMb),
                  })}
                </span>
              )}
              {i.held && i.held.length > 0 && (
                <span className={i.held.some((h) => h.state === "failed") ? "text-amber-900" : "text-slate-600"}>
                  {t("lab.live.held", {
                    versions: i.held
                      .map((h) => (h.state === "failed" ? t("lab.live.heldFailed", { v: h.number }) : `v${h.number}`))
                      .join(", "),
                  })}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button type="button" className={quiet} disabled={busy} onClick={() => void refresh()}>
          {busy ? t("lab.live.reading") : t("lab.live.refresh")}
        </button>
      </div>
      <More text={t("lab.live.refreshHint")} className="text-slate-500" />
      {error && <p className="text-amber-900">{error}</p>}
      {got?.why === "no_probe_certificate" && <p className="text-amber-900">{t("lab.live.noProbe")}</p>}
      {got?.why === "no_address" && <p className="text-amber-900">{t("lab.live.noAddress")}</p>}
      {got?.live && <HostNow live={got.live} />}
    </div>
  );
}

function HostNow({ live: l }: { live: Live }) {
  return (
    <div className="space-y-1 rounded bg-slate-50 px-3 py-2">
      <p className="text-slate-500">{t("lab.live.readAt", { at: when(l.checkedAt) })}</p>
      {!l.reachable && <p className="text-amber-900">{t("lab.live.unreachable", { error: l.error ?? "" })}</p>}
      {l.cpus !== null && l.load && l.memory && (
        <p className="tabular-nums">
          {t("lab.live.machine", {
            cpus: l.cpus,
            l1: number.format(l.load[0]),
            l5: number.format(l.load[1]),
            l15: number.format(l.load[2]),
            mem: pct(l.memory),
            memTotal: gb(l.memory.totalBytes),
            uptime: l.uptimeSeconds === null ? "–" : duration(l.uptimeSeconds),
          })}
        </p>
      )}
      {l.disks.map((d) => (
        <p key={d.path} className="tabular-nums">
          {t("lab.live.disk", { path: d.path, free: gb(d.freeBytes), total: gb(d.totalBytes) })}
        </p>
      ))}
      {l.services.length > 0 && (
        <p>
          {t("lab.live.services")}:{" "}
          {l.services.map((s, i) => (
            <span key={s.name} className={s.state === "active" ? "" : "text-amber-900"}>
              {i > 0 && ", "}
              {s.name} ({s.state})
            </span>
          ))}
        </p>
      )}
      {l.releases.map((r) => (
        <p key={r.repo} className="text-slate-500">
          {t("lab.live.commit", { repo: r.repo, commit: r.commit.slice(0, 9) })}
        </p>
      ))}
    </div>
  );
}
