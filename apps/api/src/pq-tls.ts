/** Post-quantum TLS for every connection the console opens or serves: TLS 1.3 and the hybrid key exchange. */
import { subscribe } from "node:diagnostics_channel";
import tls, { type TLSSocket } from "node:tls";

/**
 * The console's TLS (ADR 0030, post-quantum stage 1): TLS 1.3 only, and the key exchange is the hybrid
 * X25519MLKEM768 (X25519 together with ML-KEM-768), so traffic recorded today can't be opened later
 * with a quantum computer. Our own peers (Redis, the host probes, lab nodes) speak only the hybrid;
 * third parties (mail and IMAP providers, AI providers, review models, certificates of public hosts)
 * may fall back to plain X25519, and each fallback is logged with the host. The database may also fall
 * back to a classic curve until it runs PostgreSQL 18. The portal's packages/pq-tls is the same.
 *
 * Every TLS option the console creates goes through this module; scripts/tls-check.mjs, part of
 * `pnpm lint`, fails on one that doesn't.
 */

/** The hybrid group: X25519 and ML-KEM-768 together. */
export const HYBRID_GROUP = "X25519MLKEM768";
/** Our own peers: the hybrid and nothing else. */
export const OWN_GROUPS = HYBRID_GROUP;
/** Third parties: the hybrid first, then X25519, P-256 and P-384 as the logged fallback (Microsoft (sign-in, Graph, SharePoint, Azure AI), OVHcloud's KMS and others offer only the NIST curves). */
export const THIRD_PARTY_GROUPS = `${HYBRID_GROUP}:X25519:P-256:P-384`;
/**
 * The database server runs PostgreSQL 18 (portal ADR 0615): `ssl_groups = 'X25519MLKEM768'` on the platform's own
 * server makes every handshake the hybrid; the server decides. X25519 stays offered after it for a self-hosted
 * server whose OpenSSL has no ML-KEM yet; the classic P-256 PostgreSQL 17 used is no longer offered.
 */
export const POSTGRES_GROUPS = `${HYBRID_GROUP}:X25519`;
/**
 * The process's defaults, for connections libraries open on their own (fetch, the AI SDKs, undici, a
 * database URL's sslmode): the hybrid first, X25519 logged, as for third parties.
 */
export const DEFAULT_GROUPS = THIRD_PARTY_GROUPS;
/** The lowest TLS version anywhere: the hybrid groups exist only in TLS 1.3. */
export const MIN_VERSION = "TLSv1.3" as const;

/** The two settings every outgoing TLS option carries. */
export interface PqTls {
  minVersion: typeof MIN_VERSION;
  ecdhCurve: string;
}

/** TLS options to one of our own peers: hybrid only. */
export function ownPeerTls<T extends object>(options: T = {} as T): T & PqTls {
  return { ...options, minVersion: MIN_VERSION, ecdhCurve: OWN_GROUPS };
}

/** TLS options to a third party (mail, IMAP, AI providers, public hosts): hybrid first, X25519 logged. */
export function thirdPartyTls<T extends object>(options: T = {} as T): T & PqTls {
  return { ...options, minVersion: MIN_VERSION, ecdhCurve: THIRD_PARTY_GROUPS };
}

/** TLS options to the PostgreSQL server: the hybrid first, X25519 only for a server without ML-KEM (POSTGRES_GROUPS). */
export function postgresTls<T extends object>(options: T = {} as T): T & PqTls {
  return { ...options, minVersion: MIN_VERSION, ecdhCurve: POSTGRES_GROUPS };
}

/**
 * TLS options of a server of the console's own (the host update port): TLS 1.3, the hybrid first and
 * X25519 for a helper whose OpenSSL is older (its fallback logged by the caller with checkGroup).
 */
export function serverTls<T extends object>(options: T = {} as T): T & PqTls {
  return { ...options, minVersion: MIN_VERSION, ecdhCurve: THIRD_PARTY_GROUPS };
}

/** The key-exchange group a finished handshake used ("X25519MLKEM768", "X25519", …), or undefined. */
export function negotiatedGroup(socket: TLSSocket): string | undefined {
  // Node 26 reports a hybrid as { type: "TLSGroup", name }, a classic curve as { type: "ECDH", name }.
  const info = socket.getEphemeralKeyInfo() as { name?: string } | null;
  return info?.name ? (CURVE_NAMES[info.name] ?? info.name) : undefined;
}

/** OpenSSL's names of the NIST curves as TLS names them (the post-quantum overview stores "P-256", ADR 0035). */
const CURVE_NAMES: Record<string, string> = { prime256v1: "P-256", secp384r1: "P-384", secp521r1: "P-521" };

/** Where a fallback is reported: the host and the group used instead of the hybrid. */
export type FallbackWarning = (host: string, group: string) => void;

let warning: FallbackWarning = (host, group) =>
  console.warn(`TLS to ${host} used ${group}, not the post-quantum ${HYBRID_GROUP}`);
// Once per host and hour: a mail provider without the hybrid would otherwise fill the log.
const lastWarned = new Map<string, number>();
const WARN_EVERY_MS = 3_600_000;

/** The handshakes of one host and group since the last flush (the post-quantum overview, ADR 0035). */
export interface HandshakeRecord {
  host: string;
  group: string;
  count: number;
  firstSeen: Date;
  lastSeen: Date;
}

/** Hosts and groups kept between two flushes at most; past that the one seen longest ago goes. */
const MAX_HANDSHAKES = 500;
const handshakes = new Map<string, HandshakeRecord>();

/** Counts one finished handshake with `host` on `group`, in memory only (pq-overview-jobs.ts writes them away). */
export function recordHandshake(host: string, group: string, at = new Date()): void {
  const key = `${host}
${group}`;
  const seen = handshakes.get(key);
  // Map order is insertion order: a key seen again moves to the end, so the first is the one seen longest ago.
  if (seen) handshakes.delete(key);
  handshakes.set(
    key,
    seen ? { ...seen, count: seen.count + 1, lastSeen: at } : { host, group, count: 1, firstSeen: at, lastSeen: at },
  );
  if (handshakes.size > MAX_HANDSHAKES) handshakes.delete(handshakes.keys().next().value!);
}

/** Returns the handshakes recorded since the last call and forgets them. */
export function takeHandshakes(): HandshakeRecord[] {
  const taken = [...handshakes.values()];
  handshakes.clear();
  return taken;
}

/**
 * Sockets whose handshake is not the console's own traffic: the overview's active checks (pq-overview-check.ts) try
 * a peer on purpose, so their handshakes are neither recorded nor warned about.
 */
const checks = new WeakSet<TLSSocket>();
/** Marks a socket as one of the overview's checks, right after tls.connect returned it. */
export function asCheck(socket: TLSSocket): TLSSocket {
  checks.add(socket);
  return socket;
}

/** Records every finished handshake, and logs (once an hour per host) one that didn't use the hybrid group. */
export function checkGroup(socket: TLSSocket, host: string): void {
  const group = negotiatedGroup(socket);
  if (!group || checks.has(socket)) return;
  recordHandshake(host, group);
  if (group === HYBRID_GROUP) return;
  const now = Date.now();
  if ((lastWarned.get(host) ?? 0) > now - WARN_EVERY_MS) return;
  lastWarned.set(host, now);
  if (lastWarned.size > 1000) lastWarned.clear();
  warning(host, group);
}

let applied = false;

/**
 * Sets the process's TLS defaults (TLS 1.3, DEFAULT_GROUPS) and watches every new outgoing TLS
 * connection, including those libraries open on their own, for a handshake without the hybrid. A
 * socket upgraded later (STARTTLS) is not published by net: those are not watched.
 * Called first thing by the console's entry points (main.ts and the command-line tools); calling it
 * again only replaces where warnings go.
 */
export function applyPqTlsDefaults(warn?: FallbackWarning): void {
  if (warn) warning = warn;
  if (applied) return;
  applied = true;
  tls.DEFAULT_MIN_VERSION = MIN_VERSION;
  tls.DEFAULT_ECDH_CURVE = DEFAULT_GROUPS;
  // net publishes each socket it connects; a TLS socket opened by tls.connect (fetch, https) is one.
  subscribe("net.client.socket", (message) => {
    const socket = (message as { socket?: unknown }).socket;
    if (!(socket instanceof tls.TLSSocket)) return;
    // Before the caller's own listener, which may end the socket (then the group can't be read any more).
    socket.prependOnceListener("secureConnect", () => {
      const host = (socket as TLSSocket & { servername?: string }).servername || socket.remoteAddress || "?";
      checkGroup(socket, host);
    });
  });
}
