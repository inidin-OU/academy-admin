import type { Sql } from "./db.js";
import {
  CODE_CATALOG,
  catalogView,
  envResourceClasses,
  type EnvBase,
  type EnvBlock,
  type EnvCatalog,
  type EnvResourceClass,
} from "./lab-catalog.js";

/*
 * The environments' catalogue in the console's tables (migration 0033, the portal's ADR 0493 K4c):
 * lab_env_catalog is what the platform offers now, kept here; lab_env_catalog_templates is the stock
 * of the portal's catalog.ts, which its update writes (and each entry the catalogue never had, once).
 * The same reading as the portal's catalog-db.ts: an entry's data is a base, a block, a resource class
 * or an alias (an earlier key of a base), and the catalogue's order is each entry's position.
 */

export const ENTRY_KINDS = ["base", "block", "resource", "alias"] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];
export interface CatalogEntry {
  kind: EntryKind;
  key: string;
  position: number;
  data: unknown;
}

/** The catalogue from its entries; a resource class the entries lack keeps the stock's sizes. */
export function catalogOf(entries: CatalogEntry[]): EnvCatalog {
  const of = (kind: EntryKind) =>
    entries.filter((e) => e.kind === kind).sort((a, b) => a.position - b.position || a.key.localeCompare(b.key));
  const resources = { ...CODE_CATALOG.resources };
  for (const e of of("resource"))
    if ((envResourceClasses as readonly string[]).includes(e.key))
      resources[e.key as EnvResourceClass] = e.data as never;
  return {
    bases: of("base").map((e) => e.data as EnvBase),
    blocks: of("block").map((e) => e.data as EnvBlock),
    resources,
    renamed: Object.fromEntries(of("alias").map((e) => [e.key, (e.data as { to: string }).to])),
  };
}

/** The catalogue as kept here now; without the tables, or before the portal's update wrote a base, the stock. */
export async function loadCatalog(sql: Sql): Promise<EnvCatalog> {
  const [there] = await sql<{ ok: boolean }[]>`select to_regclass('lab_env_catalog') is not null as ok`;
  if (!there?.ok) return CODE_CATALOG;
  const entries = await activeEntries(sql);
  return entries.some((r) => r.kind === "base") ? catalogOf(entries) : CODE_CATALOG;
}

/** The catalogue's view (what the pages pick from) as kept here now. */
export async function catalogNow(sql: Sql) {
  return catalogView(await loadCatalog(sql));
}

/** The entries in use, their JSON read as text and parsed here: as written, its keys in their order. */
export async function activeEntries(sql: Sql): Promise<CatalogEntry[]> {
  const rows = await sql<(Omit<CatalogEntry, "data"> & { data: string })[]>`
    select kind, key, position, data::text as data from lab_env_catalog where archived_at is null`;
  return rows.map((r) => ({ ...r, data: JSON.parse(r.data) as unknown }));
}

/**
 * An environment's image to be built anew, as the portal's rebuildEnvironment: waiting again, and every
 * node's own state of it cleared (its ADR 0493), else a node that had it ready or failed never builds it.
 */
export async function buildAgain(sql: Sql, hash: string): Promise<void> {
  await sql.begin(async (tx) => {
    await tx`update lab_environment_images set status = 'pending', error = null, node_id = null, lease_until = null where hash = ${hash}`;
    await tx`delete from lab_node_environment_images where hash = ${hash}`;
  });
}
