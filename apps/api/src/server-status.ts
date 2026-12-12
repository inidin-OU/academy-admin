/*
 * The servers' state as the console shows it (ADR 0001). Every five minutes the console reads each
 * server's host probe (server-probes.ts) and keeps the last answer in admin.server_samples: the
 * database server, every lab node, the portal's and the console's machine, the website's and the
 * live servers once they run apart. One entry per server with its roles, whether it answers, its
 * units, commits and data folders, and a state from the limits (a limit passed opens a ticket). Since ADR 0027
 * also the updates apt offers there and whether a restart is due.
 */
import type { HostUpdates } from "./server-packages.js";

/** The limits that open a ticket, as shares (load: per CPU); the portal's SERVER_LIMITS were the same. */
export const LIMITS = { load: 1.5, memory: 0.9, disk: 0.9, connections: 0.8 } as const;
/** A value that has a limit. */
export type Metric = keyof typeof LIMITS;
/** From this share of a limit on, a value wants watching. */
export const WARN_SHARE = 0.8;
/** A server whose newest sample is older than this: the console has stopped reading it. */
export const STALE_MINUTES = 15;

/** How a server or a value stands. */
export type Level = "ok" | "warning" | "critical" | "stale";
const RANK: Record<Level, number> = { ok: 0, warning: 1, stale: 2, critical: 3 };
/** The worst of the levels (ok when there are none). */
export const worst = (levels: Level[]): Level => levels.reduce<Level>((a, b) => (RANK[b] > RANK[a] ? b : a), "ok");
/** A value's level against its limit. */
export const levelOf = (value: number, limit: number): Level =>
  value >= limit ? "critical" : value >= limit * WARN_SHARE ? "warning" : "ok";

interface Disk {
  path: string;
  totalBytes: number;
  freeBytes: number;
  fstype?: string;
}
interface Machine {
  host?: string;
  platform?: string;
  cpus?: number;
  load?: [number, number, number];
  memory?: { totalBytes: number; freeBytes: number };
  disks?: Disk[];
  uptimeSeconds?: number;
}
/** What the console keeps of a server's probe (server-probes.ts ProbeData). */
interface SampleData extends Machine {
  source: "probe";
  address: string;
  roles?: string[];
  labNode?: string | null;
  reachable: boolean;
  error?: string | null;
  errorKind?: string | null;
  lastOkAt?: string | null;
  unreachableSince?: string | null;
  cpu?: { busy: number | null };
  services?: { name: string; state: string }[];
  releases?: { repo: string; commit: string }[];
  dataDirs?: { path: string; sizeBytes: number; freeBytes: number }[];
  certs?: { cert: string; notAfter: string }[];
  clientCaBehind?: boolean;
  dataFolders?: { folder: string; bytes: number; onDataDir: boolean }[];
  database?: { version: string; sizeBytes: number; connections: number; maxConnections: number } | null;
  redis?: { reachable: boolean; tls: boolean; error: string | null } | null;
  updates?: HostUpdates | null;
}
/** A server's newest sample as stored. */
export interface Sample {
  address: string;
  sampledAt: Date;
  data: SampleData;
}
/** One value of a sample against its limit. */
export interface Check {
  metric: Metric;
  detail: string | null;
  value: number;
  limit: number;
  level: Level;
}

const used = (d: { totalBytes: number; freeBytes: number }) =>
  d.totalBytes ? (d.totalBytes - d.freeBytes) / d.totalBytes : 0;

/** What a sample says against the limits: load per CPU (the 5-minute mean), memory, each disk. */
export function checksOf(s: Machine): Check[] {
  const checks: Omit<Check, "level">[] = [];
  if (s.load)
    checks.push({ metric: "load", detail: null, value: s.load[1] / Math.max(1, s.cpus ?? 1), limit: LIMITS.load });
  if (s.memory) checks.push({ metric: "memory", detail: null, value: used(s.memory), limit: LIMITS.memory });
  for (const d of s.disks ?? []) checks.push({ metric: "disk", detail: d.path, value: used(d), limit: LIMITS.disk });
  return checks.map((c) => ({ ...c, level: levelOf(c.value, c.limit) }));
}

/** The roles in the order the page shows them; a server's running units add the roles they belong to. */
export const ROLES = ["portal", "admin", "web", "db", "lab", "live"] as const;
const UNIT_ROLES: [RegExp, string][] = [
  [/^(Academy-api|academy-portal)$/, "portal"],
  [/^academy-admin/, "admin"],
  [/^Academy$/, "web"],
  [/^postgresql@/, "db"],
  [/^academy-lab-agent$/, "lab"],
  // LiveKit, the relay and our TURN server (coturn, the portal's ADR 0484).
  [/^(livekit|academy-relay|coturn)$/, "live"],
];
const rankOf = (r: string) => {
  const i = (ROLES as readonly string[]).indexOf(r);
  return i < 0 ? ROLES.length : i;
};
/** A server's roles: those configured and those its running units show, in the page's order. */
export function rolesOf(configured: string[], services: { name: string; state: string }[]): string[] {
  const roles = new Set(configured);
  for (const s of services)
    if (s.state === "active") for (const [re, role] of UNIT_ROLES) if (re.test(s.name)) roles.add(role);
  return [...roles].sort((a, b) => rankOf(a) - rankOf(b) || a.localeCompare(b));
}

/** A server's state from its sample: its units, checks against the limits, failed units, data folders and level. */
function stateOf(d: SampleData, stale: boolean) {
  const services = d.services ?? [];
  const checks = d.reachable ? checksOf(d) : [];
  const failed = services.filter((x) => x.state === "failed").map((x) => x.name);
  const redisDown = d.redis ? !d.redis.reachable : false;
  // The data disk (the portal's deploy/data-dir.sh): its free space against the disk limit, unless
  // it is a mount of its own and so already among the disks; a data folder not on it wants watching.
  const dataDirs = (d.dataDirs ?? []).map((x) => {
    const share = x.sizeBytes ? (x.sizeBytes - x.freeBytes) / x.sizeBytes : 0;
    return { ...x, usedShare: share, level: levelOf(share, LIMITS.disk) };
  });
  const dataFolders = d.dataFolders ?? [];
  const dataLevels: Level[] = d.reachable
    ? [
        ...dataDirs.filter((x) => !(d.disks ?? []).some((k) => k.path === x.path)).map((x) => x.level),
        ...(dataFolders.some((f) => !f.onDataDir) ? ["warning" as const] : []),
      ]
    : [];
  const level: Level = stale
    ? "stale"
    : !d.reachable || failed.length || redisDown
      ? "critical"
      : worst([...checks.map((c) => c.level), ...dataLevels]);
  return { services, checks, failed, dataDirs, dataFolders, level };
}

/** The certificates' ends a probe names, and whether its helper missed a next console certificate (ADR 0031). */
function certFacts(d: Sample["data"]) {
  return { certs: d.certs ?? [], clientCaBehind: d.clientCaBehind ?? false };
}

/** One entry per server, with what its probe said (or, while it doesn't answer, what it said last). */
export function hostsOf(samples: Sample[], now = Date.now()) {
  const staleMs = STALE_MINUTES * 60_000;
  const entries = samples.map((s) => {
    const d = s.data;
    const stale = now - s.sampledAt.getTime() > staleMs;
    const { services, checks, failed, dataDirs, dataFolders, level } = stateOf(d, stale);
    return {
      host: d.host || s.address,
      address: s.address,
      roles: rolesOf(d.roles ?? [], services),
      labNode: d.labNode ?? null,
      platform: d.platform ?? null,
      sampledAt: s.sampledAt.toISOString(),
      stale,
      level,
      reachable: d.reachable,
      error: d.error ?? null,
      errorKind: d.errorKind ?? null,
      lastOkAt: d.lastOkAt ?? null,
      unreachableSince: d.unreachableSince ?? null,
      cpus: d.cpus ?? null,
      cpuBusy: d.cpu?.busy ?? null,
      load: d.load ?? null,
      memory: d.memory ?? null,
      disks: d.disks ?? [],
      uptimeSeconds: d.uptimeSeconds ?? null,
      checks,
      services,
      failedServices: failed,
      releases: d.releases ?? [],
      database: d.database ?? null,
      redis: d.redis ?? null,
      dataDirs,
      dataFolders,
      // null: the server's probe writes no package facts yet (installed before ADR 0027; its install.sh again).
      updates: d.updates ?? null,
      ...certFacts(d),
    };
  });
  const rank = (roles: string[]) => Math.min(ROLES.length, ...roles.map(rankOf));
  return entries.sort(
    (a, b) => rank(a.roles) - rank(b.roles) || a.host.localeCompare(b.host) || a.address.localeCompare(b.address),
  );
}

/** The periods the history offers, with the width of a point: about 100 to 300 points each. */
export const PERIODS = {
  day: { hours: 24, bucket: 300 },
  week: { hours: 168, bucket: 3600 },
  month: { hours: 720, bucket: 6 * 3600 },
  year: { hours: 8760, bucket: 86400 },
} as const;
/** A period the history offers. */
export type Period = keyof typeof PERIODS;
/** A period of any length (the old `hours`): the bucket of the next longer one. */
export const bucketFor = (hours: number) => (hours <= 24 ? 300 : hours <= 168 ? 3600 : hours <= 720 ? 6 * 3600 : 86400);

interface Point {
  at: string;
  load: number;
  memory: number;
  disk: number;
  loadPeak: number;
  memoryPeak: number;
  diskPeak: number;
}
/** A metric over the period: its mean, its peak (the highest point's peak) and its last value. */
export function summaryOf(points: Point[], metric: "load" | "memory" | "disk") {
  if (!points.length) return null;
  const peakKey = `${metric}Peak` as const;
  const mean = points.reduce((s, p) => s + p[metric], 0) / points.length;
  const peak = points.reduce((a, p) => (p[peakKey] > a.value ? { value: p[peakKey], at: p.at } : a), {
    value: -1,
    at: points[0]!.at,
  });
  return {
    mean,
    peak: peak.value,
    peakAt: peak.at,
    last: points[points.length - 1]![metric],
    limit: LIMITS[metric],
    level: levelOf(peak.value, LIMITS[metric]),
  };
}

/** The address or name of a database URL's server, or null when it can't be read. */
const dbHostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^\[|\]$/g, "") || null;
  } catch {
    return null;
  }
};

/**
 * The database server when no probe covers it (ADR 0027): its host taken from the console's database URL. On the
 * console's own machine (loopback, a socket) the console's probe covers it. Null when a server with the role db or
 * that address is read.
 */
export function unwatchedDatabase(databaseUrl: string, hosts: { address: string; roles: string[] }[]): string | null {
  const host = dbHostOf(databaseUrl);
  if (!host || host === "localhost" || host.startsWith("127.") || host === "::1" || host.startsWith("/")) return null;
  return hosts.some((h) => h.address === host || h.roles.includes("db")) ? null : host;
}
