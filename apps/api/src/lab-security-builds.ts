// Security builds of lab images (ADR 0028): a new version with the same recipe on the newest bases, built
// beside without cache, and the routes that ask for one, list them and check them at once.

import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";
import { addVersion, heldState, recipeOf, type Recipe } from "./lab-images.js";
import { type Fetcher, parseRef, pinnedBases, tagNow, withDigest } from "./registry.js";
import { checkBuild, type BuildTarget } from "./security-build-check.js";

/**
 * A security state of a platform lab image (ADR 0028). On a
 * finding or on the image someone asks for it: a new version with the recipe of the image's newest version, each base
 * its FROM line pins moved to the newest build under the same tag at once (the week of ADR 0017 does not apply). The
 * nodes that have the image build it beside the version they run, without docker's cache (the portal's ADR 0602), and
 * the security watch checks the packages they report at once (security-build-check.ts). Nothing more happens by itself:
 * taking it on the nodes is the assign route of lab-images.ts, moving running courses the button of lab-moves.ts.
 */

/** A base moved: its FROM reference before and after. */
export interface MovedBase {
  from: string;
  to: string;
}

/** Each base the Dockerfile pins by digest moved to its tag's build now; a base whose registry isn't asked stays. */
export async function refreshBases(
  dockerfile: string,
  fetch: Fetcher,
): Promise<{ dockerfile: string; bases: MovedBase[] }> {
  const bases: MovedBase[] = [];
  let out = dockerfile;
  for (const current of new Set(pinnedBases(dockerfile))) {
    const ref = parseRef(current);
    const found = ref && (await tagNow(fetch, ref));
    if (!found || found.digest === ref?.digest) continue;
    const next = withDigest(current, found.digest);
    out = out.split(current).join(next);
    bases.push({ from: current, to: next });
  }
  return { dockerfile: out, bases };
}

/** The image's open findings, once per advisory and package (the most severe, the newest version). */
async function openTargets(db: Db, imageId: string): Promise<BuildTarget[]> {
  return db.admin<BuildTarget[]>`
    select distinct on (f.advisory, f.package) f.advisory, f.package, f.version, f.severity
    from admin.security_findings f join platform.lab_image_versions v on v.id = f.version_id
    where v.image_id = ${imageId} and f.resolved_at is null
    order by f.advisory, f.package,
      case f.severity when 'critical' then 0 when 'high' then 1 when 'medium' then 2 when 'low' then 3 else 4 end,
      v.number desc
    limit 500`;
}

/** A new version of a platform image on its bases' builds now, kept as a security build; its number. */
export async function makeSecurityBuild(
  db: Db,
  fetch: Fetcher,
  imageId: string,
  staff: string,
): Promise<{ number: number; bases: MovedBase[]; targets: number }> {
  const [v] = await db.core<{ number: number; recipe: Recipe }[]>`
    select v.number, v.recipe from lab_image_versions v join lab_images i on i.id = v.image_id
    where i.id = ${imageId} and i.tenant_id is null and i.archived_at is null order by v.number desc limit 1`;
  if (!v) throw new AuthError(404, "not_found", "no such image, or it is archived");
  const dockerfile = Buffer.from(v.recipe.files.Dockerfile ?? "", "base64").toString("utf8");
  let refreshed: Awaited<ReturnType<typeof refreshBases>>;
  try {
    refreshed = await refreshBases(dockerfile, fetch);
  } catch (err) {
    const why = (err instanceof Error ? err.message : String(err)).slice(0, 200);
    throw new AuthError(502, "lab_registry_failed", `the registry of a base gave no answer: ${why}`);
  }
  const files = Object.entries(v.recipe.files).map(([path, base64]) =>
    path === "Dockerfile" ? { path, text: refreshed.dockerfile } : { path, base64 },
  );
  const made = recipeOf({ files, smoke: v.recipe.smoke });
  const targets = await openTargets(db, imageId);
  const number = await db.core.begin(async (tx) => {
    const n = await addVersion(tx as unknown as Sql, imageId, made, staff);
    await tx`
      insert into lab_security_builds (version_id, image_id, from_number, bases, targets, requested_by, requested_in)
      select id, image_id, ${v.number}, ${JSON.stringify(refreshed.bases)}::text::jsonb,
        ${JSON.stringify(targets)}::text::jsonb, ${staff}, 'console'
      from lab_image_versions where image_id = ${imageId} and number = ${n}`;
    return n;
  });
  // The monthly offers of the bases it moved (ADR 0017) are taken by it.
  const moved = refreshed.bases.map((b) => b.from);
  if (moved.length)
    await db.admin`
      update admin.lab_base_offers set taken_at = now(), taken_by = ${staff}, taken_number = ${number}
      where image_id = ${imageId} and taken_at is null and current_ref = any(${moved}::text[])`;
  return { number, bases: refreshed.bases, targets: targets.length };
}

/** A node's state for a security build: built beside its version (trial), taken on, or running it. */
type TrialState = "waiting" | "building" | "built" | "failed" | "assigned" | "active";

/** The platform's security builds with their nodes and checks, and which image each open lab finding is of. */
async function buildsView(db: Db) {
  const builds = await db.admin<
    {
      versionId: string;
      imageId: string;
      key: string;
      number: number;
      fromNumber: number;
      bases: MovedBase[];
      targets: BuildTarget[];
      requestedAt: Date;
      checkedAt: Date | null;
      packagesAt: Date | null;
      result: unknown;
      checkError: string | null;
    }[]
  >`
    select b.version_id, b.image_id, i.key, v.number, b.from_number, b.bases, b.targets, b.requested_at,
      b.checked_at, b.packages_at, b.result, b.check_error
    from platform.lab_security_builds b
    join platform.lab_image_versions v on v.id = b.version_id
    join platform.lab_images i on i.id = b.image_id and i.tenant_id is null
    order by b.requested_at desc limit 200`;
  const ids = builds.map((b) => b.versionId);
  const nodes = await db.admin<
    { imageId: string; nodeId: string; nodeName: string | null; wanted: number | null; active: number | null }[]
  >`
    select ni.image_id, ni.node_id, n.name as node_name, w.number as wanted, a.number as active
    from platform.lab_node_images ni
    left join platform.lab_nodes n on n.id = ni.node_id
    left join platform.lab_image_versions w on w.id = ni.wanted_version
    left join platform.lab_image_versions a on a.id = ni.active_version
    where ni.wanted_version is not null and ni.image_id in (select image_id from platform.lab_security_builds)
    order by n.name`;
  const holds = await db.admin<
    { nodeId: string; versionId: string; buildStartedAt: Date; buildFinishedAt: Date | null; buildOk: boolean | null }[]
  >`
    select node_id, version_id, build_started_at, build_finished_at, build_ok from platform.lab_node_image_holds
    where version_id = any(${ids}::uuid[])`;
  const findings = await db.admin<{ id: string; imageId: string; key: string }[]>`
    select f.id, v.image_id, i.key from admin.security_findings f
    join platform.lab_image_versions v on v.id = f.version_id
    join platform.lab_images i on i.id = v.image_id and i.tenant_id is null and i.archived_at is null
    where f.resolved_at is null`;
  const trial = (b: (typeof builds)[number], n: (typeof nodes)[number]): TrialState => {
    if (n.active === b.number) return "active";
    if (n.wanted === b.number) return "assigned";
    const h = holds.find((x) => x.nodeId === n.nodeId && x.versionId === b.versionId);
    return h ? heldState(h) : "waiting";
  };
  return {
    builds: builds.map((b) => ({
      ...b,
      requestedAt: b.requestedAt.toISOString(),
      checkedAt: b.checkedAt?.toISOString() ?? null,
      packagesAt: b.packagesAt?.toISOString() ?? null,
      nodes: nodes
        .filter((n) => n.imageId === b.imageId)
        .map((n) => ({ nodeId: n.nodeId, nodeName: n.nodeName, wanted: n.wanted, state: trial(b, n) })),
    })),
    imageOf: Object.fromEntries(findings.map((f) => [f.id, { id: f.imageId, key: f.key }])),
  };
}

const read = { preHandler: guard("labImages", "read") };
const write = { preHandler: guard("labImages", "write") };

function staffOf(req: FastifyRequest): string {
  if (!req.staff) throw new AuthError(401, "unauthenticated", "sign in first");
  return req.staff.id;
}

/** The routes: the builds, one asked for, and its check now (lab.ts registers them beside the images'). */
export function securityBuildRoutes(
  app: FastifyInstance,
  db: Db,
  config: Config,
  fetch: Fetcher = (url, init) => globalThis.fetch(url, init),
) {
  const auth = new Auth(db.admin, config);

  app.get("/api/lab/security-builds", read, async () => buildsView(db));

  // A security state of the image: a new version, built by its nodes beside the one they run; nothing assigned.
  app.post<{ Params: { id: string } }>("/api/lab/images/:id/security-build", write, async (req, reply) => {
    const staff = staffOf(req);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const made = await makeSecurityBuild(db, fetch, id, staff);
    await auth.audit(staff, "lab_image_security_build", { id, ...made }, req.ip);
    return reply.code(201).send({ number: made.number, ...(await buildsView(db)) });
  });

  // The check of the packages the nodes reported for it, now (else it runs once a node reports them).
  app.post<{ Params: { versionId: string } }>("/api/lab/security-builds/:versionId/check", write, async (req) => {
    const staff = staffOf(req);
    const { versionId } = z.object({ versionId: z.uuid() }).parse(req.params);
    const [build] = await db.admin<{ key: string; number: number }[]>`
      select i.key, v.number from platform.lab_security_builds b
      join platform.lab_image_versions v on v.id = b.version_id
      join platform.lab_images i on i.id = b.image_id and i.tenant_id is null
      where b.version_id = ${versionId}`;
    if (!build) throw new AuthError(404, "not_found", "no such security build");
    const checked = await checkBuild(db, fetch, versionId);
    if (checked === "none")
      throw new AuthError(409, "lab_security_build_unbuilt", "no node has reported a build of it yet");
    await auth.audit(staff, "lab_image_security_check", { versionId, ...build, outcome: checked }, req.ip);
    return buildsView(db);
  });
}
