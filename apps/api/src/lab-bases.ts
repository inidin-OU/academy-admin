/** Resolves selected environment bases against the active platform image catalogue. */
import type { Sql } from "./db.js";
import { resolveEnvironment, type EnvResolution, type EnvSpec } from "./lab-catalog.js";
import { loadCatalog } from "./lab-catalog-db.js";

/*
 * Environments on fixed base versions (the portal's ADR 0517, the console's ADR 0020), copied from the portal's
 * labs/environments/bases.ts and store.ts: an environment's image builds on the version of its base (and of the
 * relay) that an active node runs now, named by its versioned tag, and its row lists those versions (`bases`).
 * The console's lab image tables are always there, so unlike the portal nothing here asks for them. A base no
 * active node runs yet stays `:latest`, as in the portal: its refreshEnvironments pins it once a node runs one.
 */

/** A versioned tag of the platform's images, as the portal's imageTag writes it. */
const PLATFORM_TAG = /academy-img\/platform\/([a-z0-9-]+):v(\d+)-([0-9a-f]{16})/g;
/** A base or the relay not pinned yet (no active node runs a version of it). */
const UNPINNED = /academy-lab\/[a-z0-9-]+:latest/;

/** A platform image version's versioned tag (the portal's imageTag for the platform's own images). */
export const platformTag = (key: string, number: number, hash: string) =>
  `academy-img/platform/${key}:v${number}-${hash}`;

/** Per platform image (not archived) the highest version an active node runs, as key → versioned tag. */
export async function currentBases(sql: Sql): Promise<Map<string, string>> {
  const rows = await sql<{ key: string; number: number; recipeHash: string }[]>`
    select distinct on (i.key) i.key, v.number, v.recipe_hash
    from lab_images i
    join lab_node_images ni on ni.image_id = i.id
    join lab_image_versions v on v.id = ni.active_version
    join lab_nodes n on n.id = ni.node_id and n.status = 'active'
    where i.tenant_id is null and i.archived_at is null
    order by i.key, v.number desc`;
  return new Map(rows.map((r) => [r.key, platformTag(r.key, r.number, r.recipeHash)]));
}

/** The platform's image versions a Dockerfile names by their versioned tags (its FROM and COPY --from). */
export async function baseVersionIds(sql: Sql, dockerfile: string): Promise<string[]> {
  const named = [...dockerfile.matchAll(PLATFORM_TAG)].map(([, key, number, hash]) => ({
    key,
    number: Number(number),
    hash,
  }));
  if (named.length === 0) return [];
  const rows = await sql<{ id: string }[]>`
    select v.id from lab_image_versions v join lab_images i on i.id = v.image_id
    join jsonb_to_recordset(${JSON.stringify(named)}::text::jsonb) as n(key text, number int, hash text)
      on n.key = i.key and n.number = v.number and n.hash = v.recipe_hash
    where i.tenant_id is null`;
  return rows.map((r) => r.id);
}

/** A choice resolved with the catalogue as the console keeps it and on the bases running now. */
export async function resolveNow(sql: Sql, spec: EnvSpec): Promise<EnvResolution> {
  return resolveEnvironment(spec, await loadCatalog(sql), await currentBases(sql));
}

/** The image of a choice, waiting for a node to build it when it is new, with the base versions it builds on. */
export async function ensureImage(sql: Sql, resolution: EnvResolution): Promise<void> {
  const bases = await baseVersionIds(sql, resolution.dockerfile);
  await sql`
    insert into lab_environment_images (hash, image, dockerfile, smoke, bases)
    values (${resolution.hash}, ${resolution.image}, ${resolution.dockerfile}, ${sql.json(resolution.smoke)}, ${bases}::uuid[])
    on conflict (hash) do nothing`;
}

/** Whether an image's recipe still names a base or the relay by `:latest` (shown as "not pinned yet"). */
export const unpinned = (dockerfile: string) => UNPINNED.test(dockerfile);
