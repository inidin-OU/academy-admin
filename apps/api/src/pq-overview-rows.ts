/**
 * The post-quantum overview's rows (ADR 0035), from what the console read: the handshakes of both tables, the
 * hourly checks, the RTC targets and the servers' SSH. Pure functions: pq-overview-store.ts reads, these decide.
 * A connection without the hybrid is a warning ("needs catching up"), never an error: some peers can't yet.
 */
import { HYBRID_GROUP } from "./pq-tls.js";

/** A row of either handshake table (admin.tls_handshakes, the portal's ops_tls_handshakes). */
export interface HandshakeRow {
  component: string;
  host: string;
  tlsGroup: string;
  firstSeen: Date;
  lastSeen: Date;
  handshakes: number;
}

/** A row's status: the post-quantum exchange, a warning to catch up on, or not known. */
export type PqStatus = "pq" | "warning" | "unknown";
/** Internal: our components to our own peers; External: to third parties; Incoming: to our endpoints. */
export type PqSection = "internal" | "external" | "incoming";
/**
 * Why a row has its status, a code the page words: hybrid; used_classic (a handshake agreed on a classic group);
 * peer_classic (the peer offers only classic groups); no_answer; media_dtls, turn, mail; ssh_mlkem, ssh_classic,
 * ssh_unknown.
 */
export type PqReason =
  | "hybrid"
  | "used_classic"
  | "peer_classic"
  | "no_answer"
  | "media_dtls"
  | "turn"
  | "mail"
  | "ssh_mlkem"
  | "ssh_classic"
  | "ssh_unknown";

/** One connection of the overview, as the route answers it. */
export interface PqRow {
  section: PqSection;
  /** The component that made the connection ("api", "console", "lab-node:…"), the endpoint's kind, or null. */
  component: string | null;
  peer: string;
  /** The group(s) seen or chosen, e.g. "X25519MLKEM768" or "P-256, X25519". */
  group: string | null;
  status: PqStatus;
  reason: PqReason;
  /** The error of a check without answer. */
  detail: string | null;
  lastSeen: string | null;
  /** An edge browsers reach: an old browser may still fall back to a classic group (information, no warning). */
  browsers: boolean;
}

/** A row of admin.tls_checks. */
export interface CheckRow {
  target: string;
  kind: "edge" | "console" | "update_listener" | "third_party";
  pq: boolean | null;
  tlsGroup: string | null;
  error: string | null;
  checkedAt: Date;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const latest = (dates: (Date | null)[]) => dates.reduce<Date | null>((a, b) => (b && (!a || b > a) ? b : a), null);

/** The handshakes of one component with one peer: every group seen, and when last. */
interface Pair {
  component: string;
  host: string;
  groups: Set<string>;
  lastSeen: Date;
}

/** Handshake rows by component and peer. */
export function pairsOf(rows: HandshakeRow[]): Pair[] {
  const out = new Map<string, Pair>();
  for (const r of rows) {
    const key = `${r.component}\n${r.host}`;
    const p = out.get(key) ?? { component: r.component, host: r.host, groups: new Set<string>(), lastSeen: r.lastSeen };
    p.groups.add(r.tlsGroup);
    if (r.lastSeen > p.lastSeen) p.lastSeen = r.lastSeen;
    out.set(key, p);
  }
  return [...out.values()];
}

/** The groups other than the hybrid, sorted, or null when every handshake used it. */
const classicOf = (groups: Iterable<string>) => {
  const classic = [...groups].filter((g) => g !== HYBRID_GROUP).sort();
  return classic.length ? classic.join(", ") : null;
};

/** One row per component and own peer: pq when every handshake used the hybrid. */
export function internalRows(pairs: Pair[]): PqRow[] {
  return pairs.map((p): PqRow => {
    const classic = classicOf(p.groups);
    return {
      section: "internal",
      component: p.component,
      peer: p.host,
      group: [...p.groups].sort().join(", "),
      status: classic ? "warning" : "pq",
      reason: classic ? "used_classic" : "hybrid",
      detail: null,
      lastSeen: iso(p.lastSeen),
      browsers: false,
    };
  });
}

/** A check's status and reason alone. */
function fromCheck(c: CheckRow): Pick<PqRow, "group" | "status" | "reason" | "detail"> {
  if (c.pq === true) return { group: c.tlsGroup, status: "pq", reason: "hybrid", detail: null };
  if (c.pq === false) return { group: c.tlsGroup, status: "warning", reason: "peer_classic", detail: null };
  return { group: null, status: "unknown", reason: "no_answer", detail: c.error };
}

/**
 * One row per third party: the handshakes with it (any classic group: warning) and its hourly check (only classic
 * groups offered: warning; no answer: unknown, unless handshakes say more).
 */
export function externalRows(pairs: Pair[], checks: CheckRow[]): PqRow[] {
  const byHost = new Map<string, Pair[]>();
  for (const p of pairs) byHost.set(p.host, [...(byHost.get(p.host) ?? []), p]);
  const checkOf = new Map(
    checks.filter((c) => c.kind === "third_party").map((c) => [c.target.replace(/:443$/, ""), c]),
  );
  const hosts = [...new Set([...byHost.keys(), ...checkOf.keys()])];
  return hosts.map((host): PqRow => {
    const seen = byHost.get(host) ?? [];
    const check = checkOf.get(host);
    const groups = seen.flatMap((p) => [...p.groups]);
    const classic = classicOf(groups);
    const component = seen.length ? [...new Set(seen.map((p) => p.component))].sort().join(", ") : null;
    const lastSeen = iso(latest([...seen.map((p) => p.lastSeen), check?.checkedAt ?? null]));
    const base = { section: "external" as const, component, peer: host, lastSeen, browsers: false };
    if (classic) return { ...base, group: classic, status: "warning", reason: "used_classic", detail: null };
    if (check && check.pq !== null) return { ...base, ...fromCheck(check) };
    if (groups.length) return { ...base, group: HYBRID_GROUP, status: "pq", reason: "hybrid", detail: null };
    if (check) return { ...base, ...fromCheck(check) };
    return { ...base, group: null, status: "unknown", reason: "no_answer", detail: null };
  });
}

/** One row per own endpoint checked: our public edges, the console's host, its update port. */
export function incomingRows(checks: CheckRow[]): PqRow[] {
  return checks
    .filter((c) => c.kind !== "third_party")
    .map((c): PqRow => ({
      section: "incoming",
      component: c.kind,
      peer: c.target,
      ...fromCheck(c),
      lastSeen: iso(c.checkedAt),
      browsers: c.kind === "edge" || c.kind === "console",
    }));
}

/** An RTC target the portal's live sessions use (platform.rtc_targets): LiveKit or TURN. */
export interface RtcTarget {
  kind: string;
  name: string;
}
/** A server as the console last read its probe: its name and what its sshd offers (null: not written). */
export interface SshFact {
  host: string;
  sshKexMlkem: boolean | null | undefined;
  sampledAt: Date;
}

/**
 * The paths no TLS 1.3 check reaches: LiveKit's media (DTLS-SRTP, no post-quantum exchange yet: warning), TURN
 * (unknown), outgoing mail through Postfix (STARTTLS with what the receiving server offers: unknown), and SSH per
 * server from its probe (a server whose probe doesn't write it: unknown).
 */
export function staticRows(rtc: RtcTarget[], ssh: SshFact[]): PqRow[] {
  const row = (section: PqSection, component: string, peer: string, status: PqStatus, reason: PqReason): PqRow => ({
    section,
    component,
    peer,
    group: null,
    status,
    reason,
    detail: null,
    lastSeen: null,
    browsers: false,
  });
  return [
    ...rtc.filter((t) => t.kind === "livekit").map((t) => row("incoming", "livekit", t.name, "warning", "media_dtls")),
    ...rtc.filter((t) => t.kind === "turn").map((t) => row("incoming", "turn", t.name, "unknown", "turn")),
    row("external", "postfix", "mail", "unknown", "mail"),
    ...ssh.map((s): PqRow => ({
      ...row(
        "incoming",
        "ssh",
        s.host,
        s.sshKexMlkem === true ? "pq" : s.sshKexMlkem === false ? "warning" : "unknown",
        s.sshKexMlkem === true ? "ssh_mlkem" : s.sshKexMlkem === false ? "ssh_classic" : "ssh_unknown",
      ),
      lastSeen: iso(s.sampledAt),
    })),
  ];
}

/** How many rows have each status. */
export function summaryOf(rows: PqRow[]): Record<PqStatus, number> {
  const out: Record<PqStatus, number> = { pq: 0, warning: 0, unknown: 0 };
  for (const r of rows) out[r.status] += 1;
  return out;
}
