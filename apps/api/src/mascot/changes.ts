/**
 * A slot's picture and a speech loop's files made into a change of the set, ready to go live or into a folder's
 * draft. Its own part since the live and the draft routes both build their changes here.
 */
import { z } from "zod";
import { AuthError } from "../auth.js";
import { altWithName } from "../mascot-alt.js";
import { PictureError, slotFiles, type MadeFile } from "../mascot-images.js";
import type { MascotSlots } from "./context.js";
import { LIMITS, type StillEntry } from "./schemas.js";
import { speechLoop } from "./speech.js";
import type { Change } from "./store.js";

const decodeBase64 = (s: string, what: string, max: number): Buffer => {
  if (!s || s.length > Math.ceil(max / 3) * 4 + 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(s)) {
    throw new AuthError(
      400,
      "mascot_speech_invalid",
      `${what}: the file's bytes in Base64, at most ${Math.round(max / 1024)} KB`,
    );
  }
  return Buffer.from(s, "base64");
};

/** A slot's files from the picture sent, as a change. */
export async function slotChange(slots: MascotSlots, slot: string, bytes: unknown): Promise<Change> {
  const spec = slots.slotSpec(slot);
  if (!spec) throw new AuthError(404, "mascot_slot_unknown", "the portal knows no such slot");
  if (!Buffer.isBuffer(bytes) || !bytes.length)
    throw new AuthError(400, "mascot_file_empty", "send the picture's bytes as application/octet-stream");
  const names = slots.slotFileNames(spec);
  let files: MadeFile[];
  try {
    files = await slotFiles(spec, bytes, names, LIMITS.still);
  } catch (err) {
    if (err instanceof PictureError) throw new AuthError(400, "mascot_picture_invalid", err.message);
    throw err;
  }
  return (m, name) => {
    // The alt texts stay; a slot new to the set gets the default ones with the figure's name.
    const old = m.stills[slot];
    const entry: StillEntry = {
      alt: old?.alt ?? altWithName(spec.alt, name),
      ...(old?.altOrigin ? { altOrigin: old.altOrigin } : {}),
      files: names.files,
      ...(spec.png.length ? { png: names.png } : {}),
    };
    return { manifest: { ...m, stills: { ...m.stills, [slot]: entry } }, fresh: files, slots: [slot] };
  };
}

const SpeechBody = z.object({ timing: z.unknown(), webm: z.string(), sprite: z.string() }).strict();
/** A speech loop's files from its timing, WebM and sprite (Base64), as a change. */
export async function speechChange(variant: string, body: unknown): Promise<Change> {
  const parsed = SpeechBody.safeParse(body);
  if (!parsed.success) throw new AuthError(400, "mascot_speech_invalid", "send timing, webm and sprite");
  const { timing, webm, sprite } = parsed.data;
  const loop = await speechLoop(
    variant,
    timing,
    decodeBase64(webm, "webm", LIMITS.webm),
    decodeBase64(sprite, "sprite", LIMITS.spriteUpload),
  );
  return (m) => {
    const at = m.speech.findIndex((v) => v.variant === variant);
    const speech = at < 0 ? [...m.speech, loop.entry] : m.speech.map((v, i) => (i === at ? loop.entry : v));
    return { manifest: { ...m, speech }, fresh: loop.files, speech: [variant] };
  };
}
