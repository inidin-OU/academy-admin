/**
 * What the mascot's routes share, built once: the console's database, the audit log, the administrators' guard,
 * the page's view, and the two ways a change is written (live at once, or into a folder's draft).
 */
import type { FastifyRequest } from "fastify";
import { Auth, AuthError } from "../auth.js";
import type { Config } from "../config.js";
import type { Db } from "../db.js";
import { guard } from "../guard.js";
import type * as PortalSlots from "../mascot-slots.js";
import { SLOT, VARIANT, type Manifest } from "./schemas.js";
import { newVersion, storeVersion, type Change, type Row } from "./store.js";
import { mascotView } from "./view.js";

/** The portal's slots (its copy in mascot-slots.ts), handed to the parts by mascot.ts. */
export type MascotSlots = Pick<
  typeof PortalSlots,
  | "ALT_LANGUAGES"
  | "fallbacks"
  | "isSpeechVariant"
  | "SLOTS"
  | "slotFileNames"
  | "slotSpec"
  | "SPEECH_VARIANTS"
  | "STILL_SCALE"
>;

/** Builds the shared context once; `admins` is one guard object for every route that changes the mascot. */
export function openMascot(db: Db, config: Config, slots: MascotSlots) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  // Uploading and removing is the platform administrators' alone; the operations team reads.
  const admins = guard("mascot", "write", "only the platform's administrators change the mascot");

  const ready = async () => {
    const [r] = await sql<
      { ok: boolean }[]
    >`select to_regclass('platform_mascot') is not null and to_regclass('platform_mascot_files') is not null as ok`;
    if (!r?.ok)
      throw new AuthError(409, "portal_outdated", "the portal doesn't keep a mascot yet (its migration 0411)");
  };
  const emptySet = (): Manifest => ({ stillScale: slots.STILL_SCALE, stills: {}, speech: [], files: [] });
  const view = mascotView(sql, config, slots, ready);

  /** Applies a change to the live set as a new version, live at once; a set being uploaded stays as it is. */
  function changeLive(change: Change): Promise<string> {
    return sql.begin(async (tx) => {
      const [r] = await tx<Row[]>`select name, manifest, version from platform_mascot where id for update`;
      if (!r) throw new AuthError(409, "mascot_none", "save a name and a spoken name first");
      const next = change(structuredClone(r.manifest ?? emptySet()), r.name);
      const version = newVersion();
      const m = await storeVersion(tx, version, r.version, next.manifest, next.fresh);
      await tx`update platform_mascot set manifest = ${tx.json(m as never)}, version = ${version}, updated_by = null, updated_at = now() where id`;
      if (r.version) await tx`delete from platform_mascot_files where version = ${r.version}`;
      return version;
    });
  }

  /** Applies a change to the draft of a folder being sent; nothing goes live. */
  async function changeDraft(change: Change): Promise<void> {
    await sql.begin(async (tx) => {
      const [r] = await tx<
        Row[]
      >`select name, pending_manifest, pending_version from platform_mascot where id for update`;
      if (!r?.pendingManifest?.draft || !r.pendingVersion)
        throw new AuthError(409, "mascot_no_draft", "start the folder's upload first");
      const { draft, ...base } = r.pendingManifest;
      const next = change(base, r.name);
      const m = await storeVersion(tx, r.pendingVersion, r.pendingVersion, next.manifest, next.fresh);
      const changed = {
        slots: [...new Set([...draft.slots, ...(next.slots ?? [])])],
        speech: [...new Set([...draft.speech, ...(next.speech ?? [])])],
      };
      await tx`update platform_mascot set pending_manifest = ${tx.json({ ...m, draft: changed } as never)}, updated_by = null, updated_at = now() where id`;
    });
  }

  const slotOf = (req: FastifyRequest) => {
    const { slot } = req.params as { slot: string };
    if (!SLOT.test(slot)) throw new AuthError(404, "mascot_slot_unknown", "no such slot");
    return slot;
  };
  const variantOf = (req: FastifyRequest) => {
    const { variant } = req.params as { variant: string };
    if (!VARIANT.test(variant) || !slots.isSpeechVariant(variant))
      throw new AuthError(
        404,
        "mascot_speech_unknown",
        `no such speech loop; the portal knows ${slots.SPEECH_VARIANTS.join(", ")}`,
      );
    return variant;
  };

  return { sql, auth, admins, config, slots, ready, emptySet, view, changeLive, changeDraft, slotOf, variantOf };
}

/** What every part of the mascot's routes gets from mascot.ts. */
export type MascotContext = ReturnType<typeof openMascot>;
