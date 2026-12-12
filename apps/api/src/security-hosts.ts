/**
 * The security watch on every server's own Debian packages (ADR 0027). Asking OSV about every installed package
 * would bring thousands of advisories Debian has not fixed (the kernel alone has more than a thousand), none of
 * which an administrator can act on. So the watch asks only about the packages apt offers an update for, and keeps
 * the advisories that update fixes: fixed in a version after the installed one and at most the one offered. A
 * security update no advisory names yet is a finding of its own. Once the update is in, the finding resolves.
 */
import type { Db } from "./db.js";
import { compareDebian } from "./debian-version.js";
import type { InventoryItem } from "./inventory.js";
import { debianRelease, fixedOf, ignored, severityOf, type Target, type Vuln } from "./security-osv.js";
import { json, OSV, systemPlace, type Fetcher, type Finding } from "./security-places.js";
import type { HostUpdate } from "./server-packages.js";

/** At most this many pages of one package's advisories (a thousand each). */
const PAGES = 5;
/** At most this many packages asked at once. */
const WORKERS = 4;

interface HostRow {
  address: string;
  host: string;
  packages: { name: string; version: string }[];
  updates: HostUpdate[];
}

/** One source package to ask about on one server: installed now, the newest version offered, from security or not. */
interface Wanted {
  target: Target;
  candidate: string;
  security: boolean;
}

/** The source packages of one server that apt offers an update for (packages new to the server are left out). */
export function wantedOf(row: Pick<HostRow, "packages" | "updates">): Wanted[] {
  const items: InventoryItem[] = row.packages.map((p) => ({ kind: "package", ecosystem: "Debian", ...p }));
  const release = debianRelease(items);
  const installed = new Map(row.packages.map((p) => [p.name, p.version]));
  const out = new Map<string, Wanted>();
  for (const u of row.updates) {
    const version = installed.get(u.source);
    if (!version || !u.installed) continue;
    const had = out.get(u.source);
    if (had) {
      if (compareDebian(u.candidate, had.candidate) > 0) had.candidate = u.candidate;
      had.security ||= u.security;
      continue;
    }
    out.set(u.source, {
      target: { ecosystem: release ? `Debian:${release}` : "Debian", name: u.source, version },
      candidate: u.candidate,
      security: u.security,
    });
  }
  return [...out.values()];
}

/** Does the update to `candidate` fix this advisory? Some fixed version lies after the installed one and at most the candidate. */
export const fixedBy = (v: Vuln, t: Target, candidate: string) =>
  fixedOf(v, t).some((f) => compareDebian(f, t.version) > 0 && compareDebian(f, candidate) <= 0);

/** A package's advisories at its installed version, with their records (OSV's query, its pages followed). */
async function advisories(fetch: Fetcher, t: Target): Promise<Vuln[]> {
  const out: Vuln[] = [];
  let token: string | undefined;
  for (let page = 0; page < PAGES; page++) {
    const res = await json<{ vulns?: Vuln[]; next_page_token?: string }>(fetch, `${OSV}/query`, {
      package: { ecosystem: t.ecosystem, name: t.name },
      version: t.version,
      ...(token ? { page_token: token } : {}),
    });
    out.push(...(res.vulns ?? []));
    token = res.next_page_token;
    if (!token) break;
  }
  return out;
}

/** The findings on every server's own system: the advisories the updates waiting there fix. */
export async function hostFindings(
  db: Db,
  fetch: Fetcher,
): Promise<{ list: Finding[]; packages: number; advisories: number }> {
  const rows = await db.admin<
    HostRow[]
  >`select address, host, packages, updates from admin.host_packages order by host, address`;
  const perHost = rows.map((r) => ({ r, wanted: wantedOf(r) }));
  const key = (t: Target) => `${t.ecosystem}|${t.name}|${t.version}`;
  const targets = new Map<string, Target>();
  for (const { wanted } of perHost) for (const w of wanted) targets.set(key(w.target), w.target);
  const asked = new Map<string, Vuln[]>();
  const queue = [...targets.values()];
  const worker = async () => {
    for (let t = queue.shift(); t !== undefined; t = queue.shift()) asked.set(key(t), await advisories(fetch, t));
  };
  await Promise.all(Array.from({ length: WORKERS }, worker));
  const ids = new Set<string>();
  const list: Finding[] = [];
  for (const { r, wanted } of perHost) {
    const place = systemPlace(r.address, r.host, []);
    for (const w of wanted) {
      const t = w.target;
      const fixed = (asked.get(key(t)) ?? []).filter((v) => !ignored(v, t) && fixedBy(v, t, w.candidate));
      for (const v of fixed) {
        ids.add(v.id);
        list.push({
          key: `${place.keyPrefix}|${t.ecosystem}|${t.name}|${t.version}|${v.id}`,
          place,
          ecosystem: t.ecosystem,
          package: t.name,
          version: t.version,
          advisory: v.id,
          aliases: (v.aliases ?? []).slice(0, 20),
          severity: severityOf(v, t),
          summary: (v.summary ?? v.details ?? "").slice(0, 500) || null,
          fixed: [w.candidate],
        });
      }
      if (!fixed.length && w.security)
        list.push({
          key: `${place.keyPrefix}|${t.ecosystem}|${t.name}|${t.version}|debian-security-${w.candidate}`,
          place,
          ecosystem: t.ecosystem,
          package: t.name,
          version: t.version,
          advisory: `Debian security update ${w.candidate}`,
          aliases: [],
          severity: "unknown",
          summary: "Debian offers a security update for this package; no advisory in OSV names it yet.",
          fixed: [w.candidate],
        });
    }
  }
  return { list, packages: targets.size, advisories: ids.size };
}
