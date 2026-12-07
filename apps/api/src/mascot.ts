/**
 * The mascot (the portal's ADR 0365): an operator setting with slots. The portal reads the live set
 * from platform_mascot and platform_mascot_files (its migration 0411) and serves it to signed-in
 * people only; nothing here calls the portal. Every byte is untrusted, also from a platform
 * administrator: a file's type is recognised by its first bytes only (never SVG), sizes and pixel
 * limits apply, and every picture is decoded and encoded anew before it is stored.
 *
 * Three ways in, each making one new version that goes live in one step (the set before it stays
 * live until then):
 * - a whole set: its manifest first, then every file it names (name and SHA-256 must be the manifest's);
 * - one slot or one speech loop: replaced, removed or its alt texts edited, the rest of the live set kept;
 * - a folder of pictures named by their slots: sent into a draft one by one, live at the end.
 *
 * The parts are in mascot/: the limits and the manifest (schemas.ts), the bytes' checks (bytes.ts), the speech
 * loops (speech.ts), storing a version (store.ts), the shared context and the page's view, the changes, and
 * one routes file per topic. The portal's slots (mascot-slots.ts, a guarded copy) reach the parts from here.
 */
import type { FastifyInstance } from "fastify";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import {
  ALT_LANGUAGES,
  fallbacks,
  isSpeechVariant,
  SLOTS,
  slotFileNames,
  slotSpec,
  SPEECH_VARIANTS,
  STILL_SCALE,
} from "./mascot-slots.js";
import { openMascot, type MascotSlots } from "./mascot/context.js";
import { draftRoutes, manifestRoutes, removalRoutes, resetRoutes } from "./mascot/set-routes.js";
import { altRoutes, nameRoutes, translateRoutes } from "./mascot/text-routes.js";
import { uploadRoutes } from "./mascot/upload-routes.js";

export { fileProblem, isWebm, webmVideo } from "./mascot/bytes.js";
export { FILE_NAME, LIMITS, Manifest, manifestProblem } from "./mascot/schemas.js";
export { speechFrames, speechLoop } from "./mascot/speech.js";

/** The portal's slots as the parts read them. */
const slots: MascotSlots = {
  ALT_LANGUAGES,
  fallbacks,
  isSpeechVariant,
  SLOTS,
  slotFileNames,
  slotSpec,
  SPEECH_VARIANTS,
  STILL_SCALE,
};

/** The mascot page's routes: reading for the operations team, every change for the platform's administrators. */
export function mascotRoutes(app: FastifyInstance, db: Db, config: Config) {
  const c = openMascot(db, config, slots);
  nameRoutes(app, c);
  altRoutes(app, c);
  translateRoutes(app, c);
  removalRoutes(app, c);
  draftRoutes(app, c);
  manifestRoutes(app, c);
  uploadRoutes(app, c);
  resetRoutes(app, c);
}
