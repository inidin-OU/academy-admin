/**
 * A speech loop from its prepared trio (timing, WebM and sprite): checked, the sprite encoded anew, and made into
 * the set's entry and files. Its own part since a set's manifest and a single loop's upload both need it.
 */
import { z } from "zod";
import { AuthError } from "../auth.js";
import { PictureError, reencode } from "../mascot-images.js";
import { webmVideo } from "./bytes.js";
import { Frame, LIMITS, type SpeechEntry, type StoredFile } from "./schemas.js";

/** A speech loop's frames from its timing.json (`duration_ms`, `mouth_state`) or as the manifest has them (`ms`, `mouth`). */
export function speechFrames(timing: unknown): { ms: number; mouth: number }[] {
  const list = (timing as { frames?: unknown } | null)?.frames ?? timing;
  if (!Array.isArray(list)) throw new AuthError(400, "mascot_speech_invalid", "timing: a list of frames");
  const frames = list.map(
    (f: { ms?: unknown; duration_ms?: unknown; mouth?: unknown; mouth_state?: unknown } | null) => ({
      ms: f?.ms ?? f?.duration_ms,
      mouth: f?.mouth ?? f?.mouth_state,
    }),
  );
  const parsed = z.array(Frame).min(1).max(64).safeParse(frames);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw new AuthError(400, "mascot_speech_invalid", `frames.${issue.path.join(".")}: ${issue.message}`);
  }
  return parsed.data;
}

/**
 * A speech loop's files from its prepared trio: the WebM (VP9, square, checked by its bytes and kept
 * as it is, since the console has no video encoder), the sprite (its frames left to right, then top
 * to bottom; encoded anew) and the frames' timing.
 */
export async function speechLoop(
  variant: string,
  timing: unknown,
  webm: Buffer,
  sprite: Buffer,
): Promise<{ entry: SpeechEntry; files: StoredFile[] }> {
  const frames = speechFrames(timing);
  if (webm.length > LIMITS.webm)
    throw new AuthError(400, "mascot_speech_invalid", `the WebM is larger than ${LIMITS.webm / 1024} KB`);
  const video = webmVideo(webm);
  if (!video) throw new AuthError(400, "mascot_speech_invalid", "not a WebM file with a video track");
  if (video.codec !== "V_VP9") throw new AuthError(400, "mascot_speech_invalid", "the WebM must be VP9 (with alpha)");
  if (video.width !== video.height || video.width < 16 || video.width > 1024)
    throw new AuthError(400, "mascot_speech_invalid", "the WebM must be square, 16 to 1024 pixels");
  const size = video.width;
  let made: Awaited<ReturnType<typeof reencode>>;
  try {
    made = await reencode(sprite, "webp", LIMITS.sprite, LIMITS.pixels);
  } catch (err) {
    if (err instanceof PictureError) throw new AuthError(400, "mascot_speech_invalid", `the sprite: ${err.message}`);
    throw err;
  }
  const columns = made.width / size;
  const rows = made.height / size;
  if (
    !Number.isInteger(columns) ||
    !Number.isInteger(rows) ||
    columns > 64 ||
    rows > 64 ||
    columns * rows < frames.length
  ) {
    throw new AuthError(
      400,
      "mascot_speech_invalid",
      `the sprite must be whole frames of ${size} × ${size} pixels, with room for all ${frames.length}`,
    );
  }
  const names = { webm: `speech.${variant}.${size}.webm`, sprite: `speech.${variant}.${size}.sprite.webp` };
  return {
    entry: {
      variant,
      durationMs: frames.reduce((s, f) => s + f.ms, 0),
      frames,
      files: { [String(size)]: { ...names, columns, rows } },
    },
    files: [
      { name: names.webm, type: "video/webm", bytes: webm },
      { name: names.sprite, type: "image/webp", bytes: made.bytes },
    ],
  };
}
