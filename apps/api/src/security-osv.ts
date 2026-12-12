/**
 * What the security watch (ADR 0013) asks the known advisories: which OSV package an inventory item is, how bad
 * an advisory is, and which versions fix it. Pure functions; security-watch.ts does the fetching and the keeping.
 */
import type { InventoryItem } from "./inventory.js";

export type Severity = "critical" | "high" | "medium" | "low" | "unknown";
export const RANK: Record<Severity, number> = { critical: 4, high: 3, medium: 2, low: 1, unknown: 0 };

/** A package as OSV knows it. */
export interface Target {
  ecosystem: string;
  name: string;
  version: string;
}

/** Components with an OSV entry of their own (a Go module); the others are checked otherwise or not at all. */
const COMPONENTS: Record<string, { ecosystem: string; name: string }> = {
  livekit: { ecosystem: "Go", name: "github.com/livekit/livekit-server" },
  openbao: { ecosystem: "Go", name: "github.com/openbao/openbao" },
};

/** Debian's release of a list, from its base-files package (13.x on trixie): OSV's advisories differ by release. */
export function debianRelease(items: InventoryItem[]): string | null {
  const base = items.find((i) => i.ecosystem === "Debian" && i.name === "base-files");
  return /^(\d+)/.exec(base?.version ?? "")?.[1] ?? null;
}

/** The OSV package of an inventory item, or null when OSV has none for it. */
export function targetOf(item: InventoryItem, release: string | null): Target | null {
  if (item.kind === "component") {
    const version = item.version.replace(/^v/, "");
    // A server's docker and containerd (ADR 0027): moby's Go module has no go.mod tags (+incompatible), and
    // containerd moved to a /v2 module with its second major version.
    if (item.name === "docker")
      return { ecosystem: "Go", name: "github.com/docker/docker", version: `${version}+incompatible` };
    if (item.name === "containerd") {
      const major = Number(/^(\d+)\./.exec(version)?.[1] ?? 0);
      return { ecosystem: "Go", name: `github.com/containerd/containerd${major >= 2 ? `/v${major}` : ""}`, version };
    }
    const c = COMPONENTS[item.name];
    return c ? { ...c, version } : null;
  }
  switch (item.ecosystem) {
    case "npm":
    case "PyPI":
    case "Go":
      return { ecosystem: item.ecosystem, name: item.name, version: item.version };
    case "Debian":
      return { ecosystem: release ? `Debian:${release}` : "Debian", name: item.name, version: item.version };
    default:
      return null;
  }
}

/** CVSS 3.x base score from its vector (the specification's formulas), or null for another or a broken vector. */
export function cvss3(vector: string): number | null {
  if (!/^CVSS:3\.[01]\//.test(vector)) return null;
  const m = Object.fromEntries(
    vector
      .split("/")
      .slice(1)
      .map((p) => p.split(":") as [string, string]),
  );
  const scope = m.S;
  const av = ({ N: 0.85, A: 0.62, L: 0.55, P: 0.2 } as Record<string, number>)[m.AV ?? ""];
  const ac = ({ L: 0.77, H: 0.44 } as Record<string, number>)[m.AC ?? ""];
  const ui = ({ N: 0.85, R: 0.62 } as Record<string, number>)[m.UI ?? ""];
  const pr = (scope === "C" ? { N: 0.85, L: 0.68, H: 0.5 } : ({ N: 0.85, L: 0.62, H: 0.27 } as Record<string, number>))[
    m.PR ?? ""
  ];
  const cia = { H: 0.56, L: 0.22, N: 0 } as Record<string, number>;
  const values = [av, ac, ui, pr, cia[m.C ?? ""], cia[m.I ?? ""], cia[m.A ?? ""]];
  if ((scope !== "U" && scope !== "C") || values.some((x) => x === undefined)) return null;
  const [AV, AC, UI, PR, C, I, A] = values as number[] as [number, number, number, number, number, number, number];
  const iss = 1 - (1 - C) * (1 - I) * (1 - A);
  const impact = scope === "U" ? 6.42 * iss : 7.52 * (iss - 0.029) - 3.25 * Math.pow(iss - 0.02, 15);
  if (impact <= 0) return 0;
  const exploit = 8.22 * AV * AC * PR * UI;
  const raw = scope === "U" ? Math.min(impact + exploit, 10) : Math.min(1.08 * (impact + exploit), 10);
  // Round up to one decimal, as the specification's Roundup does.
  const n = Math.round(raw * 100_000);
  return n % 10_000 === 0 ? n / 100_000 : (Math.floor(n / 10_000) + 1) / 10;
}

const fromScore = (s: number): Severity => (s >= 9 ? "critical" : s >= 7 ? "high" : s >= 4 ? "medium" : "low");
const fromLabel = (label: unknown): Severity => {
  switch (String(label ?? "").toLowerCase()) {
    case "critical":
      return "critical";
    case "high":
    case "important":
      return "high";
    case "moderate":
    case "medium":
      return "medium";
    case "low":
    case "negligible":
      return "low";
    default:
      return "unknown";
  }
};

/** The parts of an OSV record the watch reads. */
export interface Vuln {
  id: string;
  summary?: string;
  details?: string;
  aliases?: string[];
  withdrawn?: string;
  severity?: { type: string; score: string }[];
  database_specific?: { severity?: unknown };
  affected?: {
    package?: { ecosystem?: string; name?: string };
    severity?: { type: string; score: string }[];
    ranges?: { events?: { introduced?: string; fixed?: string }[] }[];
    ecosystem_specific?: { severity?: unknown; urgency?: unknown };
  }[];
}

const samePackage = (a: { ecosystem?: string; name?: string } | undefined, t: Target) =>
  !!a &&
  (a.ecosystem ?? "").split(":")[0] === t.ecosystem.split(":")[0] &&
  (t.ecosystem === "PyPI"
    ? (a.name ?? "").toLowerCase().replace(/[-_.]+/g, "-") === t.name.toLowerCase().replace(/[-_.]+/g, "-")
    : a.name === t.name);

/** The advisory's parts about this package (all of them when none names it). */
const about = (v: Vuln, t: Target) => {
  const mine = (v.affected ?? []).filter((a) => samePackage(a.package, t));
  return mine.length ? mine : (v.affected ?? []);
};

/** How bad it is: the highest of the aggregator's label, a CVSS 3 score, the ecosystem's own label or Debian's urgency. */
export function severityOf(v: Vuln, t: Target): Severity {
  const found: Severity[] = [fromLabel(v.database_specific?.severity)];
  const vectors = [...(v.severity ?? []), ...about(v, t).flatMap((a) => a.severity ?? [])];
  for (const s of vectors) {
    if (s.type === "CVSS_V3") {
      const score = cvss3(s.score);
      if (score !== null) found.push(fromScore(score));
    } else if (s.type === "Ubuntu") found.push(fromLabel(s.score));
  }
  for (const a of about(v, t)) {
    found.push(fromLabel(a.ecosystem_specific?.severity));
    found.push(fromLabel(a.ecosystem_specific?.urgency));
  }
  return found.reduce((best, s) => (RANK[s] > RANK[best] ? s : best), "unknown" as Severity);
}

/** The versions that fix it for this package, as the advisory names them. */
export function fixedOf(v: Vuln, t: Target): string[] {
  const out = new Set<string>();
  for (const a of about(v, t))
    for (const r of a.ranges ?? []) for (const e of r.events ?? []) if (e.fixed) out.add(e.fixed);
  return [...out];
}

/** Advisories the watch leaves out: withdrawn ones, and Debian's "unimportant" or "end-of-life" for this package. */
export function ignored(v: Vuln, t: Target): boolean {
  if (v.withdrawn) return true;
  if (!t.ecosystem.startsWith("Debian")) return false;
  const urgencies = about(v, t).map((a) => String(a.ecosystem_specific?.urgency ?? "").toLowerCase());
  return urgencies.length > 0 && urgencies.every((u) => u === "unimportant" || u === "end-of-life");
}

/** Node's release list (nodejs.org/dist/index.json): the newest security release of a line after a version. */
export function nodeSecurityAfter(releases: { version: string; security?: boolean }[], version: string): string | null {
  const parse = (v: string) => v.replace(/^v/, "").split(".").map(Number) as [number, number, number];
  const mine = parse(version);
  const later = (x: [number, number, number]) => x[1] > mine[1] || (x[1] === mine[1] && x[2] > mine[2]);
  const due = releases
    .filter((r) => r.security)
    .map((r) => parse(r.version))
    .filter((x) => x[0] === mine[0] && later(x))
    .sort((a, b) => b[1] - a[1] || b[2] - a[2]);
  return due[0] ? due[0].join(".") : null;
}
