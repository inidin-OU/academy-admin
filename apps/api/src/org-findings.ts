/**
 * The security watch's findings of organisations' own lab images, handed to the portal (the portal's ADR 0528; the
 * second half of decision E2 of the plan "Images und Sicherheitswache"). After each run, every organisation with images
 * of its own gets its open findings as a platform job `lab_image_findings`: the portal keeps them, tells the
 * organisation's administrators about new high and critical ones, and shows them under Manage → Lab images. An
 * organisation whose findings all went gets an empty list, which clears them there.
 */

import type { Db } from "./db.js";
import { failedWith } from "./ignored.js";

/** At most this many findings per organisation in one job (the portal's limit). */
const MAX = 5000;

interface Row {
  tenantId: string;
  image: string;
  version: number;
  advisory: string;
  package: string;
  installed: string;
  severity: string;
  summary: string;
  fixed: string[];
  firstSeenAt: Date;
}

/**
 * The `.catch` of a run that hands the findings over: a failure is an error event (ADR 0049), the run goes on with 0
 * organisations, and the next run hands them all again.
 */
export const orgFindingsFailed = failedWith(
  "security.org-findings",
  "organisations' findings couldn't be handed to the portal: the next run hands them again",
  0,
);

/** Hands each organisation with images of its own its open findings; the number of organisations. */
export async function handOrgFindings(db: Db): Promise<number> {
  const tenants = await db.admin<{ tenantId: string }[]>`
    select distinct tenant_id from platform.lab_images where tenant_id is not null`;
  if (!tenants.length) return 0;
  // A finding is kept per node; the portal wants it once per image version.
  const rows = await db.admin<Row[]>`
    select distinct on (i.tenant_id, i.key, v.number, f.advisory, f.package)
      i.tenant_id, i.key as image, v.number as version, f.advisory, f.package, f.version as installed, f.severity,
      f.summary, f.fixed, f.first_seen_at
    from admin.security_findings f
    join platform.lab_image_versions v on v.id = f.version_id
    join platform.lab_images i on i.id = v.image_id
    where f.resolved_at is null and i.tenant_id is not null
    order by i.tenant_id, i.key, v.number, f.advisory, f.package, f.first_seen_at`;
  for (const { tenantId } of tenants) {
    const findings = rows
      .filter((r) => r.tenantId === tenantId)
      .slice(0, MAX)
      .map((r) => ({
        image: r.image,
        version: r.version,
        advisory: r.advisory.slice(0, 200),
        package: r.package.slice(0, 300),
        installed: r.installed.slice(0, 120),
        severity: r.severity,
        summary: (r.summary ?? "").slice(0, 500),
        fixed: (r.fixed ?? []).slice(0, 20).map((f) => f.slice(0, 120)),
        firstSeenAt: r.firstSeenAt.toISOString(),
      }));
    await db.admin`
      insert into platform.platform_jobs (kind, payload, requested_by)
      values ('lab_image_findings', ${JSON.stringify({ tenantId, findings })}::text::jsonb, 'console: security watch')`;
  }
  return tenants.length;
}
