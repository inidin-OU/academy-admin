/**
 * Every server's own packages (ADR 0027; step U1 of the plan "Server-Updates aus der Konsole"): the host probe's
 * package facts (the portal's deploy/host-probe/install.sh, once an hour) name the installed Debian source packages,
 * the updates apt offers with their origin, whether a restart is due, and docker, containerd and gVisor. The console
 * reads them with the probe, shows the updates on the server page and keeps the whole report in admin.host_packages
 * for the security watch (security-hosts.ts). Nothing here changes a server.
 */
import type postgres from "postgres";
import type { Db } from "./db.js";
import type { Metric_, ProbeTarget } from "./server-probes/shared.js";

/** An update apt offers on a server: the binary package, its source, the version now (empty: new) and the new one. */
export interface HostUpdate {
  package: string;
  source: string;
  installed: string;
  candidate: string;
  /** apt's origin, e.g. "Debian-Security:13/stable-security". */
  origin: string;
  security: boolean;
}

/** One server's package report as its probe gave it. */
export interface HostPackages {
  packages: { name: string; version: string }[];
  components: { name: string; version: string }[];
  updates: HostUpdate[];
  rebootRequired: boolean;
  /** When the server wrote the report. */
  reportedAt: string;
}

/** What the server page shows of a report (ProbeData.updates): the counts and at most this many updates. */
export const PAGE_UPDATES = 300;

const NAME = /^[a-z0-9][a-z0-9.+-]{0,99}$/;
const VERSION = /^[A-Za-z0-9.+~:-]{1,120}$/;
const COMPONENT = /^(docker|containerd|runsc)$/;
const ORIGIN = /^[A-Za-z0-9.:/, _-]{0,120}$/;

/** The probe's package facts, or null when the server writes none (its probe installed before ADR 0027). */
export function packagesOf(metrics: Metric_[]): HostPackages | null {
  const stamp = metrics.find((m) => m.name === "academy_host_packages_timestamp_seconds")?.value;
  if (!stamp || stamp <= 0) return null;
  const seen = new Set<string>();
  const packages: HostPackages["packages"] = [];
  for (const m of metrics) {
    if (m.name !== "academy_host_package_info") continue;
    const { name = "", version = "" } = m.labels;
    if (!NAME.test(name) || !VERSION.test(version) || seen.has(`${name} ${version}`)) continue;
    seen.add(`${name} ${version}`);
    packages.push({ name, version });
  }
  const components = metrics
    .filter((m) => m.name === "academy_host_component_info")
    .map((m) => ({ name: m.labels.name ?? "", version: m.labels.version ?? "" }))
    .filter((c) => COMPONENT.test(c.name) && VERSION.test(c.version));
  const updates = metrics
    .filter((m) => m.name === "academy_host_update_info")
    .map((m) => m.labels)
    .filter(
      (l) =>
        NAME.test(l.package ?? "") &&
        NAME.test(l.source ?? "") &&
        (l.installed === "" || VERSION.test(l.installed ?? "")) &&
        VERSION.test(l.candidate ?? "") &&
        ORIGIN.test(l.origin ?? ""),
    )
    .map((l) => ({
      package: l.package!,
      source: l.source!,
      installed: l.installed ?? "",
      candidate: l.candidate!,
      origin: l.origin ?? "",
      security: l.security === "1",
    }));
  return {
    packages: packages.sort((a, b) => a.name.localeCompare(b.name)),
    components,
    updates: updates.sort((a, b) => Number(b.security) - Number(a.security) || a.package.localeCompare(b.package)),
    rebootRequired: metrics.find((m) => m.name === "academy_host_reboot_required")?.value === 1,
    reportedAt: new Date(stamp * 1000).toISOString(),
  };
}

/** What the server page shows of a report: counts, the restart, the components and the first updates. */
export function updatesOf(p: HostPackages) {
  return {
    all: p.updates.length,
    security: p.updates.filter((u) => u.security).length,
    rebootRequired: p.rebootRequired,
    reportedAt: p.reportedAt,
    components: p.components,
    list: p.updates.slice(0, PAGE_UPDATES),
  };
}

/** The server page's view of a report (ProbeData.updates). */
export type HostUpdates = ReturnType<typeof updatesOf>;

/** Keeps a server's report for the security watch; an unchanged report (same time) is not written again. */
export async function recordHostPackages(db: Db, target: ProbeTarget, host: string, p: HostPackages): Promise<void> {
  const json = (v: unknown) => db.admin.json(v as postgres.JSONValue);
  await db.admin`
    insert into admin.host_packages (address, host, roles, lab_node, packages, components, updates, reboot_required, reported_at)
    values (${target.address}, ${host}, ${target.roles}::text[], ${target.labNode ?? null}, ${json(p.packages)},
            ${json(p.components)}, ${json(p.updates)}, ${p.rebootRequired}, ${p.reportedAt})
    on conflict (address) do update set host = excluded.host, roles = excluded.roles, lab_node = excluded.lab_node,
      packages = excluded.packages, components = excluded.components, updates = excluded.updates,
      reboot_required = excluded.reboot_required, reported_at = excluded.reported_at, recorded_at = now()
    where admin.host_packages.reported_at is distinct from excluded.reported_at
       or admin.host_packages.host is distinct from excluded.host
       or admin.host_packages.roles is distinct from excluded.roles`;
}

/** A server no longer read (its sample gone after a silent day) takes its report with it. */
export async function dropStaleHostPackages(db: Db): Promise<void> {
  await db.admin`delete from admin.host_packages p where not exists (select 1 from admin.server_samples s where s.address = p.address)`;
}
