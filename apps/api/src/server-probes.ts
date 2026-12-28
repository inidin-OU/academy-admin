/**
 * Every server of the installation in the server status (ADR 0001). Each server runs the host probe
 * (node_exporter, the pinned upstream build of deploy/host-probe/install.sh) on its private address, TLS 1.3
 * only, answering only the console's client certificate. Every five minutes the console reads every
 * probe and keeps what it read in its own schema: admin.server_samples, admin.server_history and
 * admin.server_alerts. The probe's certificate is pinned at first contact. A limit passed, a server
 * that doesn't answer or a failed unit opens a platform ticket (the portal's support_tickets, through
 * the core role, as the console's other tickets).
 *
 * The parts are in server-probes/: the shared types (shared.ts), the connections to a server (connect.ts) and the
 * alerts with their tickets (alerts.ts), the pins (pins.ts) and the certificates' ends (cert-ends.ts). Reading a probe's answer and recording it stay here.
 */
import { readFileSync } from "node:fs";
import type postgres from "postgres";
import type { Db, Sql } from "./db.js";
import { probeAlerts, type AlertDeps } from "./server-probes/alerts.js";
import { shipperAlert } from "./server-probes/shipper-alert.js";
import { bundleBehind, certAlerts, certEndsOf, clientBundle, ownCertAlert } from "./server-probes/cert-ends.js";
import { ProbeError, fetchProbe, redisAnswers } from "./server-probes/connect.js";
import { pinFirst, pinMatches, probePin, settlePin, type ProbePin } from "./server-probes/pins.js";
import {
  dropStaleHostPackages,
  packagesOf,
  recordHostPackages,
  updatesOf,
  type HostPackages,
} from "./server-packages.js";
import {
  sshKexOf,
  used,
  type Metric_,
  type ProbeConfig,
  type ProbeData,
  type ProbeTarget,
} from "./server-probes/shared.js";

export { UNREACHABLE_ALERT_MS, alert, openTicket, probeAlerts, type AlertDeps } from "./server-probes/alerts.js";
export { ProbeError, fetchProbe, redisAnswers } from "./server-probes/connect.js";
export type { ProbeConfig, ProbeData, ProbeTarget } from "./server-probes/shared.js";

/** The Prometheus text format, the lines this code reads; anything it doesn't understand is skipped. */
export function parseMetrics(text: string): Metric_[] {
  const out: Metric_[] = [];
  for (const line of text.split("\n")) {
    if (!line || line.startsWith("#")) continue;
    const m = /^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{(.*)\})?\s+(\S+)/.exec(line);
    if (!m) continue;
    const labels: Record<string, string> = {};
    for (const l of (m[2] ?? "").matchAll(/([a-zA-Z_][a-zA-Z0-9_]*)="((?:[^"\\]|\\.)*)"/g)) {
      labels[l[1]!] = l[2]!.replace(/\\n/g, "\n").replace(/\\(.)/g, "$1");
    }
    const value = Number(m[3]);
    if (Number.isFinite(value)) out.push({ name: m[1]!, labels, value });
  }
  return out;
}

/** File systems that are no disk of their own, and mount points that belong to containers or the system. */
const NOT_A_DISK = /^(tmpfs|devtmpfs|overlay|squashfs|ramfs|efivarfs|fuse\..*|nsfs|proc|sysfs)$/;
const NOT_A_MOUNT = /^\/(dev|proc|run|sys|snap|boot\/efi|var\/lib\/docker|var\/lib\/containers)($|\/)/;
type Machine = Omit<
  ProbeData,
  | "source"
  | "address"
  | "roles"
  | "labNode"
  | "reachable"
  | "error"
  | "errorKind"
  | "checkedAt"
  | "lastOkAt"
  | "unreachableSince"
  | "cert"
  | "database"
  | "redis"
>;

/** The CPUs: how many, the seconds counted (all, idle) and how busy since the previous read (null on the first). */
function cpuOf(metrics: Metric_[], previous: ProbeData | null) {
  const cpuRows = metrics.filter((m) => m.name === "node_cpu_seconds_total");
  const cpus = new Set(cpuRows.map((m) => m.labels.cpu)).size;
  const totalSeconds = cpuRows.reduce((s, m) => s + m.value, 0);
  const idleSeconds = cpuRows
    .filter((m) => m.labels.mode === "idle" || m.labels.mode === "iowait")
    .reduce((s, m) => s + m.value, 0);
  const prev = previous?.cpu;
  const dTotal = prev ? totalSeconds - prev.totalSeconds : 0;
  const busy = prev && dTotal > 0 ? Math.min(1, Math.max(0, 1 - (idleSeconds - prev.idleSeconds) / dTotal)) : null;
  return { cpus, totalSeconds, idleSeconds, busy };
}

/** The disks: one entry per device, the shortest mount point (a bind mount of /data shows as /data). */
function disksOf(metrics: Metric_[]): Machine["disks"] {
  const byDevice = new Map<string, { path: string; totalBytes: number; freeBytes: number; fstype: string }>();
  for (const s of metrics.filter((m) => m.name === "node_filesystem_size_bytes")) {
    const { mountpoint, device, fstype } = s.labels;
    if (!mountpoint || !fstype || NOT_A_DISK.test(fstype) || NOT_A_MOUNT.test(mountpoint) || s.value <= 0) continue;
    const avail =
      metrics.find(
        (m) =>
          m.name === "node_filesystem_avail_bytes" && m.labels.mountpoint === mountpoint && m.labels.device === device,
      )?.value ?? 0;
    const key = device || mountpoint;
    const had = byDevice.get(key);
    if (!had || mountpoint.length < had.path.length)
      byDevice.set(key, { path: mountpoint, totalBytes: s.value, freeBytes: avail, fstype });
  }
  return [...byDevice.values()].sort((a, b) => a.path.localeCompare(b.path));
}

/** The units running and the repositories' commits the probe reports. */
function unitsOf(metrics: Metric_[]): Pick<Machine, "services" | "releases"> {
  const services = metrics
    .filter((m) => m.name === "node_systemd_unit_state" && m.value === 1 && m.labels.name)
    .map((m) => ({ name: m.labels.name!.replace(/\.service$/, ""), state: m.labels.state ?? "unknown" }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const releases = metrics
    .filter(
      (m) =>
        m.name === "academy_release_info" &&
        /^[a-z0-9-]{1,40}$/.test(m.labels.repo ?? "") &&
        /^[0-9a-f]{7,64}$/.test(m.labels.commit ?? ""),
    )
    .map((m) => ({ repo: m.labels.repo!, commit: m.labels.commit! }))
    .sort((a, b) => a.repo.localeCompare(b.repo));
  return { services, releases };
}

/** The data folders the probe reports: the data directories with their free space, and each folder's size. */
function dataOf(metrics: Metric_[]): Pick<Machine, "dataDirs" | "dataFolders"> {
  const path = (p: string | undefined) => (p && /^\/[A-Za-z0-9._@/-]{0,200}$/.test(p) && !p.includes("..") ? p : null);
  const dataDirs = metrics
    .filter((m) => m.name === "academy_data_dir_size_bytes" && path(m.labels.data_dir))
    .map((m) => ({
      path: m.labels.data_dir!,
      sizeBytes: m.value,
      freeBytes:
        metrics.find((f) => f.name === "academy_data_dir_free_bytes" && f.labels.data_dir === m.labels.data_dir)
          ?.value ?? 0,
    }))
    .sort((a, b) => a.path.localeCompare(b.path));
  const dataFolders = metrics
    .filter((m) => m.name === "academy_data_folder_bytes" && path(m.labels.folder))
    .map((m) => ({
      folder: m.labels.folder!,
      bytes: m.value,
      onDataDir:
        metrics.find((f) => f.name === "academy_data_folder_on_data_dir" && f.labels.folder === m.labels.folder)
          ?.value === 1,
    }))
    .sort((a, b) => a.folder.localeCompare(b.folder));
  return { dataDirs, dataFolders };
}

/** What a probe's answer says: the machine, its mounts, units, commits and data folders. */
export function machineOf(metrics: Metric_[], previous: ProbeData | null): Machine {
  const one = (name: string) => metrics.find((m) => m.name === name)?.value;
  const uname = metrics.find((m) => m.name === "node_uname_info")?.labels ?? {};
  const { cpus, totalSeconds, idleSeconds, busy } = cpuOf(metrics, previous);
  const disks = disksOf(metrics);
  const { services, releases } = unitsOf(metrics);
  const { dataDirs, dataFolders } = dataOf(metrics);
  const boot = one("node_boot_time_seconds");
  const now = one("node_time_seconds");
  return {
    host: uname.nodename || previous?.host || "",
    platform: [uname.sysname, uname.release].filter(Boolean).join(" "),
    cpus,
    load: [one("node_load1") ?? 0, one("node_load5") ?? 0, one("node_load15") ?? 0],
    memory: {
      totalBytes: one("node_memory_MemTotal_bytes") ?? 0,
      freeBytes: one("node_memory_MemAvailable_bytes") ?? 0,
    },
    disks,
    uptimeSeconds: boot && now ? Math.round(now - boot) : 0,
    cpu: { busy, idleSeconds, totalSeconds },
    services,
    releases,
    dataDirs,
    dataFolders,
  };
}

/** The servers to read: those of HOST_PROBES and every lab node with an address (the portal's lab_nodes), once each. */
export async function probeTargets(core: Sql, servers: ProbeConfig["servers"]): Promise<ProbeTarget[]> {
  const targets = new Map<string, ProbeTarget>(
    servers.map((s) => [s.address, { address: s.address, roles: [...s.roles] }]),
  );
  const nodes = await core<
    { name: string; address: string | null }[]
  >`select name, address from lab_nodes where status <> 'removed' and address is not null order by name`;
  for (const n of nodes) {
    let host: string;
    try {
      host = new URL(n.address!).hostname;
    } catch {
      continue;
    }
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith("127.")) continue;
    const t = targets.get(host) ?? { address: host, roles: [] };
    if (!t.roles.includes("lab")) t.roles.push("lab");
    t.labNode = n.name;
    targets.set(host, t);
  }
  return [...targets.values()];
}

/** What the console sees of the database through its own connection. */
async function databaseFacts(core: Sql): Promise<NonNullable<ProbeData["database"]>> {
  const [db] = await core<{ version: string; sizeBytes: string; connections: number; maxConnections: string }[]>`
    select current_setting('server_version') as version, pg_database_size(current_database())::text as size_bytes,
      (select count(*)::int from pg_stat_activity where datname = current_database()) as connections, current_setting('max_connections') as max_connections`;
  return {
    version: db!.version,
    sizeBytes: Number(db!.sizeBytes),
    connections: db!.connections,
    maxConnections: Number(db!.maxConnections),
  };
}

/** The history keeps a year and a month, so the page can show a year. */
const HISTORY_DAYS = 400;

/** How the console reaches a probe: its port, the client certificate and key, Redis's TLS port and the CA. */
type ProbeTls = {
  port: number;
  cert: string;
  key: string;
  redisTlsPort: number;
  ca: string | null;
  bundle?: ReturnType<typeof clientBundle>;
};

/**
 * The probe's answer; at first contact its key is pinned, after that it must show the pinned key or the next one its
 * helper announced (server-probes/pins.ts, ADR 0031), and the pin follows what it showed.
 */
async function pinnedAnswer(
  db: Db,
  target: ProbeTarget,
  probe: ProbeTls,
  pin: ProbePin | undefined,
): Promise<{ text: string; cert: string }> {
  const answer = await fetchProbe(target.address, probe.port, probe, pin ? (peer) => pinMatches(pin, peer) : null);
  if (!pin) {
    if (!(await pinFirst(db, target.address, answer)))
      throw new ProbeError("certificate", "the probe showed another certificate than the one pinned");
  } else await settlePin(db, target.address, pin, answer);
  return answer;
}

/** The fields every sample has: the source, the server, its roles and lab node, and when it was checked. */
type SampleBase = Pick<ProbeData, "address" | "roles" | "labNode" | "checkedAt"> & { source: "probe" };

/** A server whose probe can't be read: what was read last stays, marked as old. */
function unreadData(
  previous: ProbeData | null,
  base: SampleBase,
  target: ProbeTarget,
  err: unknown,
  now: Date,
): ProbeData {
  return {
    ...previous,
    ...base,
    host: previous?.host || target.labNode || target.address,
    reachable: false,
    error: err instanceof ProbeError ? err.message : "the probe could not be read",
    errorKind: err instanceof ProbeError ? err.kind : "unreachable",
    unreachableSince: previous?.unreachableSince ?? now.toISOString(),
    lastOkAt: previous?.lastOkAt ?? null,
    cert: previous?.cert ?? null,
  } as ProbeData;
}

/** Records a sample, and for a server that answered its line in the history. */
async function recordSample(db: Db, target: ProbeTarget, data: ProbeData, now: Date): Promise<void> {
  await db.admin`
    insert into admin.server_samples (address, sampled_at, data) values (${target.address}, ${now}, ${db.admin.json(data as unknown as postgres.JSONValue)})
    on conflict (address) do update set sampled_at = excluded.sampled_at, data = excluded.data`;
  if (data.reachable && data.load && data.memory && data.cpus) {
    await db.admin`
      insert into admin.server_history (address, host, sampled_at, load, memory, disk, db_size_bytes)
      values (${target.address}, ${data.host}, ${now}, ${data.load[1] / Math.max(1, data.cpus)}, ${used(data.memory)}, ${Math.max(0, ...(data.disks ?? []).map(used))},
        ${data.database?.sizeBytes ?? null})`;
  }
}

/** Reads one probe and records it (sample, history); returns what it wrote. */
export async function readProbe(db: Db, target: ProbeTarget, probe: ProbeTls, now = new Date()): Promise<ProbeData> {
  const [row] = await db.admin<
    { data: ProbeData }[]
  >`select data from admin.server_samples where address = ${target.address}`;
  const previous = row?.data?.source === "probe" ? row.data : null;
  const pin = await probePin(db, target.address);
  const base: SampleBase = {
    source: "probe" as const,
    address: target.address,
    roles: target.roles,
    labNode: target.labNode ?? null,
    checkedAt: now.toISOString(),
  };
  let data: ProbeData;
  let packages: HostPackages | null = null;
  try {
    const answer = await pinnedAnswer(db, target, probe, pin);
    const metrics = parseMetrics(answer.text);
    const machine = machineOf(metrics, previous);
    packages = packagesOf(metrics);
    data = {
      ...base,
      ...machine,
      updates: packages ? updatesOf(packages) : null,
      host: machine.host || target.labNode || target.address,
      reachable: true,
      error: null,
      errorKind: null,
      lastOkAt: now.toISOString(),
      unreachableSince: null,
      cert: answer.cert,
      certs: certEndsOf(metrics),
      sshKexMlkem: sshKexOf(metrics),
      clientCaBehind: await bundleBehind(db, target.address, probe.bundle ?? null),
    };
  } catch (err) {
    data = unreadData(previous, base, target, err, now);
  }
  if (target.roles.includes("db")) {
    try {
      data.database = await databaseFacts(db.core);
    } catch {
      data.database = null;
    }
    data.redis = await redisAnswers(target.address, probe.redisTlsPort, probe.ca);
  }
  await recordSample(db, target, data, now);
  if (packages) await recordHostPackages(db, target, data.host, packages);
  return data;
}

/** One round: every probe, then its alerts, then what is too old goes. Nothing without a client certificate. */
export async function readServerProbes(
  db: Db,
  probe: ProbeConfig,
  opts: { alerts: boolean; page: string; ca: string | null; log: AlertDeps["log"] },
): Promise<ProbeData[]> {
  if (!probe.certFile || !probe.keyFile) return [];
  const targets = await probeTargets(db.core, probe.servers);
  const tls = {
    port: probe.port,
    redisTlsPort: probe.redisTlsPort,
    ca: opts.ca,
    cert: readFileSync(probe.certFile, "utf8"),
    key: readFileSync(probe.keyFile, "utf8"),
    bundle: clientBundle(probe.certFile),
  };
  const results = await Promise.all(
    targets.map((t) =>
      readProbe(db, t, tls).catch((err) => {
        opts.log.warn({ err, address: t.address }, "host probe could not be recorded");
        return null;
      }),
    ),
  );
  const written = results.filter((r): r is ProbeData => r !== null);
  if (opts.alerts) {
    const deps = { db, page: opts.page, log: opts.log };
    for (const data of written)
      await probeAlerts(deps, data)
        .then(() => (data.reachable ? certAlerts(deps, data) : undefined))
        .then(() => shipperAlert(deps, data))
        .catch((err) => opts.log.warn({ err, address: data.address }, "server alerts failed"));
    await ownCertAlert(deps, probe.certFile).catch((err) => opts.log.warn({ err }, "certificate alert failed"));
  }
  // A server no longer named and silent for a day goes from the list; the history stays its time.
  await db.admin`delete from admin.server_samples where sampled_at < now() - interval '1 day'`;
  await dropStaleHostPackages(db);
  await db.admin`delete from admin.server_history where sampled_at < now() - make_interval(days => ${HISTORY_DAYS})`;
  return written;
}

/** Every five minutes, the first after a minute; returns the stop. */
export function startServerProbes(
  db: Db,
  probe: ProbeConfig,
  opts: { page: string; ca: string | null; log: AlertDeps["log"] & { error(obj: unknown, msg?: string): void } },
  everyMs = 5 * 60_000,
): () => void {
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    void readServerProbes(db, probe, { alerts: true, ...opts })
      .catch((err) => opts.log.error({ err }, "server probes failed"))
      .finally(() => {
        running = false;
      });
  };
  const first = setTimeout(tick, 60_000);
  const timer = setInterval(tick, everyMs);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
