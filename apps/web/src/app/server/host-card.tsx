"use client";

/** One server's card on the "now" tab: its facts, whether it answers, its measures, data folders, certificates, updates, logs and services. */
import { Fold } from "@/components/fold";
import { More } from "@/components/parts";
import { bytes, card, number, quiet, when } from "@/components/shell";
import { t, type MessageKey } from "@/lib/i18n";
import { HostCerts } from "./host-certs";
import { HostLogs } from "./host-logs";
import { HostUpdates } from "./host-updates";
import { Chip, Meter } from "./meter";
import { percent, show, type Host, type Metric } from "./model";

/** A text of a fixed list, or the word itself where the list has none (a role or state named elsewhere). */
const known = (key: string, word: string) => {
  const x = t(key as MessageKey);
  return x === key ? word : x;
};
const SERVICE_TONE: Record<string, string> = {
  active: "text-emerald-700",
  failed: "text-red-700 font-semibold",
  activating: "text-amber-700",
  deactivating: "text-amber-700",
};

/** A server as one card: its state and facts, the measures against their limits, and what runs on it. */
export function HostCard({
  host: h,
  warnShare,
  diskLimit,
  onAcceptCert,
  busy,
}: {
  host: Host;
  warnShare: number;
  diskLimit: number;
  onAcceptCert?: () => void;
  busy: boolean;
}) {
  const check = (metric: Metric, detail: string | null = null) =>
    h.checks.find((c) => c.metric === metric && c.detail === detail);
  const load = check("load");
  const memory = check("memory");
  const down = h.reachable === false;
  return (
    <li className={`${card} space-y-3 px-4 py-3 text-sm`}>
      <HostHead h={h} />
      <HostFacts h={h} />
      <HostReach h={h} down={down} onAcceptCert={onAcceptCert} busy={busy} />
      {load && h.load && (
        <Meter
          label={t("server.metrics.load")}
          value={load.value}
          limit={load.limit}
          warnShare={warnShare}
          level={load.level}
          text={`${show("load", load.value)} (${h.load.map((l) => l.toFixed(2)).join(" · ")})`}
        />
      )}
      {memory && h.memory && (
        <Meter
          label={t("server.metrics.memory")}
          value={memory.value}
          limit={memory.limit}
          warnShare={warnShare}
          level={memory.level}
          text={t("server.usedOf", { used: percent(memory.value), total: bytes(h.memory.totalBytes) })}
        />
      )}
      {h.disks.map((d) => {
        const c = check("disk", d.path);
        return c ? (
          <Meter
            key={d.path}
            label={`${t("server.metrics.disk")} ${d.path}`}
            value={c.value}
            limit={c.limit}
            warnShare={warnShare}
            level={c.level}
            text={t("server.freeOf", { free: bytes(d.freeBytes), total: bytes(d.totalBytes) })}
          />
        ) : null;
      })}
      {h.dataDirs.map((x) => (
        <Meter
          key={`data-${x.path}`}
          label={t("server.dataDir", { dir: x.path })}
          value={x.usedShare}
          limit={diskLimit}
          warnShare={warnShare}
          level={x.level}
          text={t("server.freeOf", { free: bytes(x.freeBytes), total: bytes(x.sizeBytes) })}
        />
      ))}
      {h.dataFolders.length > 0 && <DataFolders folders={h.dataFolders} />}
      <HostCerts h={h} />
      <HostUpdates h={h} />
      <HostLogs h={h} />
      <HostTail h={h} />
    </li>
  );
}

/** The card's first line: the name, the state, the roles and when the probe last reported. */
function HostHead({ h }: { h: Host }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p className="font-semibold">{h.host}</p>
      <Chip level={h.level} />
      {h.roles.map((r) => (
        <span key={r} className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
          {known(`server.roles.${r}`, r)}
        </span>
      ))}
      <span className="flex-1" />
      <span className={`text-xs ${h.stale ? "text-red-700" : "text-slate-400"}`}>
        {t(h.stale ? "server.stale" : "server.sampled", { at: when(h.sampledAt) })}
      </span>
    </div>
  );
}

/** The server's facts in one line: address, lab node, platform, CPUs, memory and uptime, where known. */
function HostFacts({ h }: { h: Host }) {
  return (
    <p className="text-xs text-slate-500">
      {[
        h.address,
        h.labNode ? t("server.labNode", { name: h.labNode }) : null,
        h.platform,
        h.cpus !== null ? t("server.cpus", { cpus: h.cpus }) : null,
        h.memory ? t("server.ram", { total: bytes(h.memory.totalBytes) }) : null,
        h.uptimeSeconds !== null
          ? t("server.upFor", { days: number.format(Math.floor(h.uptimeSeconds / 86400)) })
          : null,
      ]
        .filter(Boolean)
        .join(" · ")}
    </p>
  );
}

/** Whether the probe reaches the server; when not, why, and a changed certificate to accept. */
function HostReach({
  h,
  down,
  onAcceptCert,
  busy,
}: {
  h: Host;
  down: boolean;
  onAcceptCert?: () => void;
  busy: boolean;
}) {
  return (
    <>
      {
        <p className={`text-xs ${down ? "text-red-700" : "text-emerald-700"}`}>
          {down
            ? t("server.unreachable", { since: when(h.unreachableSince), error: h.error ?? "" })
            : t("server.reachable")}
          {down && h.lastOkAt && (
            <span className="text-slate-500"> · {t("server.lastAnswer", { at: when(h.lastOkAt) })}</span>
          )}
        </p>
      }
      {down && h.errorKind === "certificate" && (
        <div className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <p>{t("server.certChanged")}</p>
          {onAcceptCert && (
            <button type="button" className={`${quiet} mt-1`} disabled={busy} onClick={onAcceptCert}>
              {t("server.acceptCert")}
            </button>
          )}
        </div>
      )}
      {down && h.errorKind !== "certificate" && (
        <More text={t("server.probeHint")} className="text-xs text-slate-500" />
      )}
      {!down && h.cpuBusy !== null && (
        <p className="text-xs text-slate-500">{t("server.cpuBusy", { busy: percent(h.cpuBusy) })}</p>
      )}
    </>
  );
}

/** The folders under the data folder, folded: each one's size and whether it lies on the data disk. */
function DataFolders({ folders }: { folders: Host["dataFolders"] }) {
  return (
    <Fold
      title={t("server.dataFolders")}
      tone={folders.some((f) => !f.onDataDir) ? "warn" : "default"}
      meta={t("server.dataFoldersMeta", {
        count: folders.length,
        off: folders.filter((f) => !f.onDataDir).length,
      })}
    >
      <table className="w-full text-xs">
        <tbody>
          {folders.map((f) => (
            <tr key={f.folder} className="border-t border-slate-100">
              <td className="py-1 font-mono">{f.folder}</td>
              <td className="py-1 text-right tabular-nums">{bytes(f.bytes)}</td>
              <td className={`py-1 text-right ${f.onDataDir ? "text-emerald-700" : "font-semibold text-amber-800"}`}>
                {t(f.onDataDir ? "server.onDataDir" : "server.notOnDataDir")}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Fold>
  );
}

/** The card's last lines: the database and Redis on the server, its services and the releases installed. */
function HostTail({ h }: { h: Host }) {
  return (
    <>
      {h.database && (
        <p className="text-xs text-slate-600">
          {t("server.dbFacts", {
            version: h.database.version,
            size: bytes(h.database.sizeBytes),
            connections: h.database.connections,
            max: h.database.maxConnections,
          })}
        </p>
      )}
      {h.redis && (
        <p className={`text-xs ${h.redis.reachable ? "text-slate-600" : "text-red-700"}`}>
          {h.redis.reachable ? t("server.redisUp") : t("server.redisDown", { error: h.redis.error ?? "" })}
        </p>
      )}
      {h.services.length > 0 && (
        <div>
          <p className="text-xs text-slate-500">{t("server.services")}</p>
          <ul className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
            {h.services.map((s) => (
              <li key={s.name} className={SERVICE_TONE[s.state] ?? "text-slate-400"} title={s.state}>
                {s.name} <span className="opacity-75">({known(`server.unitStates.${s.state}`, s.state)})</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {h.releases.length > 0 && (
        <p className="text-xs text-slate-600">
          {t("server.releases")} {h.releases.map((r) => `${r.repo} ${r.commit.slice(0, 10)}`).join(" · ")}
        </p>
      )}
    </>
  );
}
