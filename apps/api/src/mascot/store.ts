/**
 * How a set is stored: the mascot's row, a version's files in platform_mascot_files, and the step that makes a
 * pending set live. Its own part since the routes of every way in write through it.
 */
import { createHash, randomBytes } from "node:crypto";
import type { Tx } from "../ai-setup.js";
import { AuthError } from "../auth.js";
import type { Sql } from "../db.js";
import { manifestProblem, namedFiles, type Manifest, type Pending, type StoredFile } from "./schemas.js";

/** A new version's name: the time, then random letters, so two at once never meet. */
export const newVersion = () => `${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;
/** A file's SHA-256 in hex, as the manifest names it. */
export const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/** The mascot's row (platform_mascot): its names, the live set and the set being uploaded. */
export interface Row {
  name: string;
  spokenName: string;
  manifest: Manifest | null;
  version: string | null;
  pendingManifest: Pending | null;
  pendingVersion: string | null;
  updatedAt: Date;
}

/**
 * Writes `manifest` as version `target`: the new files, then the files it still names from version
 * `from`; files of `target` it no longer names go. The manifest's file list is then what is stored.
 */
export async function storeVersion(
  tx: Tx,
  target: string,
  from: string | null,
  manifest: Manifest,
  fresh: StoredFile[],
): Promise<Manifest> {
  const named = [...namedFiles(manifest).keys()];
  for (const f of fresh) {
    await tx`insert into platform_mascot_files (version, name, content_type, bytes, sha256, byte_size)
      values (${target}, ${f.name}, ${f.type}, ${f.bytes}, ${sha256(f.bytes)}, ${f.bytes.length})
      on conflict (version, name) do update set content_type = excluded.content_type, bytes = excluded.bytes, sha256 = excluded.sha256,
        byte_size = excluded.byte_size, updated_at = now()`;
  }
  if (from && from !== target) {
    await tx`insert into platform_mascot_files (version, name, content_type, bytes, sha256, byte_size)
      select ${target}, name, content_type, bytes, sha256, byte_size from platform_mascot_files
      where version = ${from} and name = any(${named}::text[]) and name <> all(${fresh.map((f) => f.name)}::text[])
      on conflict (version, name) do nothing`;
  }
  await tx`delete from platform_mascot_files where version = ${target} and name <> all(${named}::text[])`;
  const rows = await tx<{ name: string; sha256: string; byteSize: number }[]>`
    select name, sha256, byte_size from platform_mascot_files where version = ${target} order by name`;
  const m: Manifest = { ...manifest, files: rows.map((r) => ({ path: r.name, sha256: r.sha256, bytes: r.byteSize })) };
  const problem = manifestProblem(m);
  if (problem) throw new AuthError(400, "mascot_set_invalid", problem);
  return m;
}

/** Makes the pending set live when every file it names is there; in one transaction, the old set goes with it. */
export async function activateIfComplete(sql: Sql): Promise<{ version: string; files: number; bytes: number } | null> {
  return sql.begin(async (tx) => {
    const [r] = await tx<
      Row[]
    >`select manifest, pending_manifest, pending_version from platform_mascot where id for update`;
    if (!r?.pendingManifest || !r.pendingVersion || r.pendingManifest.draft) return null;
    const wanted = r.pendingManifest.files;
    const rows = await tx<{ name: string; sha256: string; byteSize: number }[]>`
      select name, sha256, byte_size from platform_mascot_files
      where version = ${r.pendingVersion} and name = any(${wanted.map((f) => f.path)}::text[]) order by name`;
    if (rows.length < wanted.length) return null;
    // The live manifest lists the files as stored (encoded anew); the text about the figure stays unless the set brings one.
    const persona = r.pendingManifest.persona ?? r.manifest?.persona;
    const live: Manifest = {
      ...r.pendingManifest,
      ...(persona ? { persona } : {}),
      files: rows.map((f) => ({ path: f.name, sha256: f.sha256, bytes: f.byteSize })),
    };
    await tx`update platform_mascot set manifest = ${tx.json(live as never)}, version = pending_version, pending_manifest = null, pending_version = null,
      updated_by = null, updated_at = now() where id`;
    await tx`delete from platform_mascot_files where version <> ${r.pendingVersion}`;
    return { version: r.pendingVersion, files: rows.length, bytes: rows.reduce((s, f) => s + f.byteSize, 0) };
  });
}

/** One change of the set: a slot or a speech loop with its new files, or removed, or new alt texts, or the text about the figure. */
export type Change = (
  m: Manifest,
  name: string,
) => { manifest: Manifest; fresh: StoredFile[]; slots?: string[]; speech?: string[] };
