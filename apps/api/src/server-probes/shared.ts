/**
 * What the probe parts share: the servers to read, the probes' settings, a probe's answer as Prometheus metrics,
 * and what the console records of one server.
 */
import type { HostUpdates } from "../server-packages.js";
import type { ProbeError } from "./connect.js";

/** A server to read: its private address, its roles, and its lab node's name when it is one. */
export interface ProbeTarget {
  address: string;
  roles: string[];
  labNode?: string;
}
/** The probes from the configuration (HOST_PROBES): the servers, the client certificate, the ports. */
export interface ProbeConfig {
  servers: { address: string; roles: string[] }[];
  certFile: string | null;
  keyFile: string | null;
  port: number;
  redisTlsPort: number;
}

/** One metric of a probe's answer: its name, labels and value. */
export interface Metric_ {
  name: string;
  labels: Record<string, string>;
  value: number;
}

/** What the console records of one server: its answer, or what it read last marked as old, and its facts. */
export interface ProbeData {
  source: "probe";
  host: string;
  address: string;
  roles: string[];
  labNode: string | null;
  reachable: boolean;
  error: string | null;
  /** certificate: another certificate than the pinned one, or the console's refused (the page offers to accept a new one). */
  errorKind: ProbeError["kind"] | null;
  checkedAt: string;
  lastOkAt: string | null;
  unreachableSince: string | null;
  cert: string | null;
  platform?: string;
  cpus?: number;
  load?: [number, number, number];
  memory?: { totalBytes: number; freeBytes: number };
  disks?: { path: string; totalBytes: number; freeBytes: number; fstype: string }[];
  uptimeSeconds?: number;
  cpu?: { busy: number | null; idleSeconds: number; totalSeconds: number };
  services?: { name: string; state: string }[];
  releases?: { repo: string; commit: string }[];
  /** The data disk (the portal's deploy/data-dir.sh writes it into the probe's textfiles): its size and free space. */
  dataDirs?: { path: string; sizeBytes: number; freeBytes: number }[];
  /** The data folders: their size, and whether each lies on the data disk. */
  dataFolders?: { folder: string; bytes: number; onDataDir: boolean }[];
  database?: { version: string; sizeBytes: number; connections: number; maxConnections: number } | null;
  redis?: { reachable: boolean; tls: boolean; error: string | null } | null;
  /** The certificates the probe's facts name and their ends (ADR 0031): probe, probe_client, lab_ca, lab_door, lab_dispatch. */
  certs?: { cert: string; notAfter: string }[];
  /** A next console certificate waits and this server's update helper hasn't fetched it (ADR 0031). */
  clientCaBehind?: boolean;
  /** The updates apt offers and whether a restart is due (ADR 0027); null when the server writes no package facts. */
  updates?: HostUpdates | null;
  /**
   * Whether the server's sshd offers a post-quantum key exchange (the probe's academy_sshd_kex_mlkem, ADR 0035):
   * null where the probe doesn't write it yet.
   */
  sshKexMlkem?: boolean | null;
}

/** academy_sshd_kex_mlkem as the probe wrote it: 1 true, 0 false, missing null. */
export function sshKexOf(metrics: Metric_[]): boolean | null {
  const value = metrics.find((m) => m.name === "academy_sshd_kex_mlkem")?.value;
  return value === undefined ? null : value === 1;
}

/** The share of a disk or the memory that is in use. */
export const used = (d: { totalBytes: number; freeBytes: number }) =>
  d.totalBytes ? (d.totalBytes - d.freeBytes) / d.totalBytes : 0;
