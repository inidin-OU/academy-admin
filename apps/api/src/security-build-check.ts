// The check of a security build (ADR 0028): as soon as a node reports the build's packages, the security
// watch looks at that version alone and keeps per original finding whether it is fixed.

import type { FastifyBaseLogger } from "fastify";
import type { Db } from "./db.js";
import type { InventoryItem } from "./inventory.js";
import { handOrgFindings, orgFindingsFailed } from "./org-findings.js";
import type { Fetcher, Finding, Place } from "./security-places.js";
import { findingsIn } from "./security-watch.js";

/**
 * The security watch's check of a security build at once (ADR 0028): once a node reports the packages of a security build's version, the console checks that version against
 * the advisories as the daily run would (security-watch.ts, findingsIn), keeps its findings as that run does, and notes
 * per finding the build was to fix whether the new version still has it. Only reading and noting: nothing is assigned,
 * nothing built. An organisation's image: its findings go to the portal as after each run.
 */

/** A finding the build is to fix, as the image had it open (lab_security_builds.targets). */
export interface BuildTarget {
  advisory: string;
  package: string;
  version: string;
  severity: string;
}

/** The check's result (lab_security_builds.result). */
export interface BuildResult {
  /** Per target: fixed when no node's build of the new version has it; `now` the version it still has. */
  findings: { advisory: string; package: string; severity: string; fixed: boolean; now: string | null }[];
  /** Findings of the new version that were no target (once per advisory and package). */
  other: number;
  /** The nodes whose package lists were read. */
  nodes: number;
}

/** A failed check is tried again by itself after this long. */
const RETRY_MINUTES = 15;

/** Per target whether the new version's findings still have it, and how many others it has. */
export function verdict(
  targets: BuildTarget[],
  found: Pick<Finding, "advisory" | "package" | "version">[],
  nodes: number,
): BuildResult {
  const same = (t: { advisory: string; package: string }, f: { advisory: string; package: string }) =>
    t.advisory === f.advisory && t.package === f.package;
  return {
    findings: targets.map((t) => {
      const still = found.find((f) => same(t, f));
      return {
        advisory: t.advisory,
        package: t.package,
        severity: t.severity,
        fixed: !still,
        now: still?.version ?? null,
      };
    }),
    other: new Set(found.filter((f) => !targets.some((t) => same(t, f))).map((f) => `${f.advisory}|${f.package}`)).size,
    nodes,
  };
}

/** The version's findings kept as the daily run keeps them; its open ones not found now are resolved. */
async function keep(db: Db, versionId: string, list: Finding[]) {
  await db.admin.begin(async (tx) => {
    for (const f of list)
      await tx`
        insert into admin.security_findings
          (key, scope, host, app, node_id, version_id, place, ecosystem, package, version, advisory, aliases, severity, summary, fixed, first_seen_at, last_seen_at)
        values (${f.key}, ${f.place.scope}, ${f.place.host}, ${f.place.app}, ${f.place.nodeId}, ${f.place.versionId}, ${f.place.place},
          ${f.ecosystem}, ${f.package}, ${f.version}, ${f.advisory}, ${f.aliases}::text[], ${f.severity}, ${f.summary}, ${f.fixed}::text[], now(), now())
        on conflict (key) do update set place = excluded.place, aliases = excluded.aliases, severity = excluded.severity,
          summary = excluded.summary, fixed = excluded.fixed, last_seen_at = now(),
          first_seen_at = case when admin.security_findings.resolved_at is null then admin.security_findings.first_seen_at else now() end,
          mailed_at = case when admin.security_findings.resolved_at is null then admin.security_findings.mailed_at end,
          reminded_at = case when admin.security_findings.resolved_at is null then admin.security_findings.reminded_at end,
          resolved_at = null`;
    const keys = list.map((f) => f.key);
    await tx`update admin.security_findings set resolved_at = now()
      where version_id = ${versionId} and resolved_at is null and not (key = any(${keys}::text[]))`;
  });
}

/**
 * Checks one security build's version against the advisories: "none" when it isn't one or no node reported its
 * packages yet, "failed" when the advisories could not be read (the error is kept and shown), else "checked".
 */
export async function checkBuild(db: Db, fetch: Fetcher, versionId: string): Promise<"none" | "checked" | "failed"> {
  const [build] = await db.admin<{ targets: BuildTarget[]; tenantId: string | null }[]>`
    select b.targets, i.tenant_id from platform.lab_security_builds b
    join platform.lab_images i on i.id = b.image_id where b.version_id = ${versionId}`;
  if (!build) return "none";
  const rows = await db.admin<
    { nodeId: string; node: string | null; title: string; number: number; items: InventoryItem[]; recordedAt: Date }[]
  >`
    select p.node_id, n.name as node, i.title, v.number, p.items, p.recorded_at
    from platform.lab_image_packages p
    join platform.lab_image_versions v on v.id = p.version_id
    join platform.lab_images i on i.id = v.image_id
    left join platform.lab_nodes n on n.id = p.node_id
    where p.version_id = ${versionId} order by n.name nulls last`;
  if (!rows.length) return "none";
  const packagesAt = new Date(Math.max(...rows.map((r) => r.recordedAt.getTime())));
  // The places as the daily run names them (places() in security-watch.ts), so its findings carry on there.
  const places: Place[] = rows.map((r) => ({
    scope: "lab",
    keyPrefix: `lab|${r.nodeId}|${versionId}`,
    place: `${r.node ?? r.nodeId.slice(0, 8)} · ${r.title} v${r.number}`,
    host: null,
    app: null,
    nodeId: r.nodeId,
    versionId,
    items: r.items,
  }));
  try {
    const { list } = await findingsIn(places, fetch);
    await keep(db, versionId, list);
    const result = verdict(build.targets, list, rows.length);
    await db.core`
      update lab_security_builds set checked_at = now(), packages_at = ${packagesAt},
        result = ${JSON.stringify(result)}::text::jsonb, check_error = null
      where version_id = ${versionId}`;
  } catch (err) {
    const why = (err instanceof Error ? err.message : String(err)).slice(0, 2000);
    await db.core`
      update lab_security_builds set checked_at = now(), packages_at = ${packagesAt}, check_error = ${why}
      where version_id = ${versionId}`;
    return "failed";
  }
  // An organisation's own image: its findings to the portal now, as after a daily run (the portal's ADR 0528).
  if (build.tenantId) await handOrgFindings(db).catch(orgFindingsFailed);
  return "checked";
}

/** The builds with a package report newer than their check, and failed checks whose wait is over. */
async function due(db: Db): Promise<string[]> {
  const rows = await db.admin<{ versionId: string }[]>`
    select b.version_id from platform.lab_security_builds b
    where b.requested_at > now() - interval '90 days'
      and (exists (select 1 from platform.lab_image_packages p
            where p.version_id = b.version_id and p.recorded_at > coalesce(b.packages_at, '-infinity'))
        or (b.check_error is not null and b.checked_at < now() - make_interval(mins => ${RETRY_MINUTES})))
    order by b.requested_at`;
  return rows.map((r) => r.versionId);
}

/** Looks every minute for builds a node reported (only reading: nothing is built or assigned). Returns its stop. */
export function startSecurityBuildChecks(db: Db, fetch: Fetcher, log: FastifyBaseLogger, everyMs = 60_000) {
  let running: Promise<unknown> | null = null;
  const tick = () => {
    running ??= due(db)
      .then(async (ids) => {
        for (const id of ids)
          log.info({ version: id, outcome: await checkBuild(db, fetch, id) }, "security build checked");
      })
      .catch((err: unknown) =>
        log.warn({ err: err instanceof Error ? err.message : String(err) }, "security build check failed"),
      )
      .finally(() => (running = null));
  };
  const every = setInterval(tick, everyMs);
  every.unref();
  return async () => {
    clearInterval(every);
    await running;
  };
}
