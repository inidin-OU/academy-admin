/**
 * A file of a set recognised by its first bytes only: a PNG's and a WebP's size from their headers, and a WebM's
 * EBML structure down to its first video track. Its own part since it reads bytes and knows nothing of routes.
 */
import { LIMITS } from "./schemas.js";

/** A PNG's size from its IHDR chunk. */
function pngSize(b: Buffer): { width: number; height: number } | null {
  if (
    b.length < 24 ||
    !b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ||
    b.toString("ascii", 12, 16) !== "IHDR"
  )
    return null;
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

/** A WebP's size from its first chunk (VP8, VP8L or VP8X). */
function webpSize(b: Buffer): { width: number; height: number } | null {
  if (b.length < 30 || b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WEBP") return null;
  const chunk = b.toString("ascii", 12, 16);
  if (chunk === "VP8 ") {
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === "VP8L") {
    if (b[20] !== 0x2f) return null;
    const bits = b.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8X") return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
  return null;
}

/** An EBML variable-length number at `at`: its value and length, or null; `unknown` for a size of all ones. */
function vint(b: Buffer, at: number, keepMarker = false): { value: number; length: number; unknown: boolean } | null {
  const first = b[at];
  if (first === undefined || first === 0) return null;
  let length = 1;
  while (length <= 8 && !(first & (0x80 >> (length - 1)))) length++;
  if (length > 8 || at + length > b.length) return null;
  let value = keepMarker ? first : first & (0xff >> length);
  let ones = (first & (0xff >> length)) === 0xff >> length;
  for (let i = 1; i < length; i++) {
    value = value * 256 + b[at + i]!;
    ones &&= b[at + i] === 0xff;
  }
  return { value, length, unknown: !keepMarker && ones };
}

/** An EBML element: its id, and where its data starts and ends. */
type Element = { id: number; from: number; to: number };

/** The EBML elements between `start` and `end`: their id, and where their data starts and ends. */
function* elements(b: Buffer, start: number, end: number): Generator<Element> {
  let at = start;
  while (at < end) {
    const id = vint(b, at, true);
    if (!id) return;
    const len = vint(b, at + id.length);
    if (!len) return;
    const from = at + id.length + len.length;
    const to = len.unknown ? end : Math.min(end, from + len.value);
    yield { id: id.value, from, to };
    if (len.unknown) return;
    at = from + len.value;
  }
}

/** Whether the bytes start with an EBML header whose DocType is "webm". */
export function isWebm(b: Buffer): boolean {
  if (b.length < 8 || b.readUInt32BE(0) !== 0x1a45dfa3) return false;
  const size = vint(b, 4);
  if (!size) return false;
  const end = Math.min(b.length, 4 + size.length + size.value);
  for (const e of elements(b, 4 + size.length, end)) {
    if (e.id === 0x4282) return b.toString("ascii", e.from, e.to).replace(/\0+$/, "") === "webm";
  }
  return false;
}

const uint = (b: Buffer, from: number, to: number) => {
  let v = 0;
  for (let i = from; i < to && i < from + 6; i++) v = v * 256 + b[i]!;
  return v;
};

/** A WebM video's codec and pixels. */
type Video = { codec: string; width: number; height: number };

/** One TrackEntry's codec and pixels (its Video element); null when it has no pixels. */
function trackVideo(b: Buffer, track: Element): Video | null {
  let codec = "";
  let width = 0;
  let height = 0;
  for (const f of elements(b, track.from, track.to)) {
    if (f.id === 0x86) codec = b.toString("ascii", f.from, f.to).replace(/\0+$/, "");
    if (f.id === 0xe0) {
      for (const v of elements(b, f.from, f.to)) {
        if (v.id === 0xb0) width = uint(b, v.from, v.to);
        if (v.id === 0xba) height = uint(b, v.from, v.to);
      }
    }
  }
  if (width && height) return { codec, width, height };
  return null;
}

/** The first TrackEntry of Tracks that has pixels. */
function firstVideo(b: Buffer, tracks: Element): Video | null {
  for (const track of elements(b, tracks.from, tracks.to)) {
    if (track.id !== 0xae) continue;
    const video = trackVideo(b, track);
    if (video) return video;
  }
  return null;
}

/** A WebM's first video track: its codec and its pixels (Segment → Tracks → TrackEntry → Video). */
export function webmVideo(b: Buffer): { codec: string; width: number; height: number } | null {
  if (!isWebm(b)) return null;
  const header = vint(b, 4)!;
  for (const top of elements(b, 4 + header.length + header.value, b.length)) {
    if (top.id !== 0x18538067) continue;
    for (const part of elements(b, top.from, top.to)) {
      // A cluster before the tracks: not how a file is written.
      if (part.id === 0x1f43b675) return null;
      if (part.id !== 0x1654ae6b) continue;
      return firstVideo(b, part);
    }
  }
  return null;
}

/** The content type a file of a set is stored with, by its ending. */
export const TYPE_OF = { webp: "image/webp", png: "image/png", webm: "video/webm" } as const;

/** What is wrong with a file, recognised by its first bytes only; null when it is the picture or video its name says. */
export function fileProblem(name: string, b: Buffer): string | null {
  const ext = name.slice(name.lastIndexOf(".") + 1);
  if (/^\s*</.test(b.subarray(0, 64).toString("utf8"))) return "SVG and other markup are never accepted";
  if (ext === "webm") return isWebm(b) ? null : "not a WebM file";
  const size = ext === "png" ? pngSize(b) : ext === "webp" ? webpSize(b) : null;
  if (!size) return ext === "png" ? "not a PNG file" : "not a WebP file";
  if (size.width < 1 || size.height < 1 || size.width > LIMITS.pixels || size.height > LIMITS.pixels)
    return `larger than ${LIMITS.pixels} × ${LIMITS.pixels} pixels`;
  return null;
}
