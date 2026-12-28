/** What the server page reads from the API (state, history) and how it shows a value; shared by the page's parts. */
import { t } from "@/lib/i18n";
import type { ShipperHealth } from "@/lib/log-fetch";
import type { Level } from "./tone";

/** A measure the host probe checks against a limit. */
export type Metric = "load" | "memory" | "disk" | "connections";
/** One measure of a server against its limit; `detail` names the disk where a server has several. */
export interface Check {
  metric: Metric;
  detail: string | null;
  value: number;
  limit: number;
  level: Level;
}
/** One server as its host probe last reported it: facts, measures, services, data folders and its database. */
export interface Host {
  host: string;
  address: string;
  roles: string[];
  labNode: string | null;
  platform: string | null;
  sampledAt: string;
  stale: boolean;
  level: Level;
  cpus: number | null;
  cpuBusy: number | null;
  load: [number, number, number] | null;
  reachable: boolean;
  error: string | null;
  errorKind: string | null;
  lastOkAt: string | null;
  unreachableSince: string | null;
  memory: { totalBytes: number; freeBytes: number } | null;
  disks: { path: string; totalBytes: number; freeBytes: number; fstype?: string }[];
  uptimeSeconds: number | null;
  checks: Check[];
  services: { name: string; state: string }[];
  failedServices: string[];
  releases: { repo: string; commit: string }[];
  dataDirs: { path: string; sizeBytes: number; freeBytes: number; usedShare: number; level: Level }[];
  dataFolders: { folder: string; bytes: number; onDataDir: boolean }[];
  database: { version: string; sizeBytes: number; connections: number; maxConnections: number } | null;
  redis: { reachable: boolean; tls: boolean; error: string | null } | null;
  /** The certificates its probe names with their ends (ADR 0031). */
  certs: { cert: string; notAfter: string }[];
  /** A next console certificate waits and this server's update helper hasn't fetched it. */
  clientCaBehind: boolean;
  /** Its log shipper (ADR 0052): when it last delivered, what it dropped; null where none delivered yet. */
  shipper: ShipperHealth | null;
  /** The updates apt offers there (ADR 0027); null while its probe writes no package facts. */
  updates: {
    all: number;
    security: number;
    rebootRequired: boolean;
    reportedAt: string;
    components: { name: string; version: string }[];
    list: {
      package: string;
      source: string;
      installed: string;
      candidate: string;
      origin: string;
      security: boolean;
    }[];
  } | null;
}
/** The state of all servers now (GET /server): the limits, each host, the database and the open alerts. */
export interface Status {
  checkedAt: string;
  staleAfterMinutes: number;
  limits: Record<Metric, number>;
  warnShare: number;
  level: Level;
  hosts: Host[];
  probes: { configured: boolean; servers: number; unwatchedDatabase: string | null };
  database: {
    name: string;
    version: string;
    sizeBytes: number;
    connections: number;
    maxConnections: number;
    connectionsShare: number;
    level: Level;
    largestTables: { name: string; sizeBytes: number; rows: number }[];
  };
  alerts: {
    key: string;
    host: string;
    metric: string;
    detail: string | null;
    value: number;
    limit: number;
    since: string;
    ticket: { id: string; number: string | null } | null;
  }[];
}
/** One bucket of a host's history: the means and the peaks of load, memory and disk. */
export interface Point {
  at: string;
  load: number;
  memory: number;
  disk: number;
  loadPeak: number;
  memoryPeak: number;
  diskPeak: number;
}
/** A metric over the whole period: its mean, its peak and when, its last value and its state. */
export interface Summary {
  mean: number;
  peak: number;
  peakAt: string;
  last: number;
  limit: number;
  level: Level;
}
/** How the servers went over a period (GET /server/history): per host its buckets and summaries, and the database. */
export interface History {
  hours: number;
  bucketSeconds: number;
  since: string | null;
  hosts: { host: string; points: Point[]; summary: Record<"load" | "memory" | "disk", Summary | null> }[];
  database: { at: string; sizeBytes: number }[];
}

/** The periods the history tab offers. */
export const PERIODS = ["day", "week", "month", "year"] as const;
/** One of the history's periods. */
export type Period = (typeof PERIODS)[number];
/** A share as whole per cent, e.g. 0.42 as "42 %". */
export const percent = (x: number) => `${Math.round(x * 100)} %`;
/** Load is a multiple of the CPUs, not a share: 1.5 means half again as much work as CPUs. */
export const show = (metric: Metric, x: number) =>
  metric === "load" ? `${x.toFixed(2)} × ${t("server.perCpu")}` : percent(x);
