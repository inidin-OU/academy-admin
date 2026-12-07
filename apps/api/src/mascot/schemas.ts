/**
 * The mascot's limits and the shape of a set: the manifest the website's build script writes, its slots and speech
 * loops, and the check that its file list and its names agree. Shared by every part of the mascot's routes.
 */
import { z } from "zod";
import { INPUT } from "../mascot-images.js";
import { MAX_LANGUAGES, TextOrigin } from "../mascot-texts.js";

/** What a set, a file, a picture and a text may be at most; the page shows them too. */
export const LIMITS = {
  /** A still (WebP or PNG) and a speech loop's WebM. */
  still: 300 * 1024,
  webm: 300 * 1024,
  /** A speech loop's frames as one picture. */
  sprite: 800 * 1024,
  set: 25 * 1024 * 1024,
  /** Edge of a picture of a set in pixels. */
  pixels: 2048,
  /** A picture for one slot (or a sprite), before it is made into the set's files. */
  upload: INPUT.bytes,
  uploadPixels: INPUT.pixels,
  /** A speech loop's sprite before it is encoded anew. */
  spriteUpload: 2 * 1024 * 1024,
  /** The text about the figure, per language. */
  about: 2000,
  /** A slot's alt text, per language. */
  alt: 200,
} as const;

/** A slot's key as a path parameter and in a manifest. */
export const SLOT = /^[a-z][a-z0-9.-]{0,60}$/;
/** A speech loop's variant as a path parameter and in a manifest. */
export const VARIANT = /^[a-z][a-z0-9-]{0,30}$/;
/** A file name a set may have: lower-case letters, digits, dots and dashes, and a picture's or a WebM's ending. */
export const FILE_NAME = /^[a-z0-9.-]{1,80}\.(webp|png|webm)$/;
const fileName = (ext?: "webp" | "png" | "webm" | "picture") =>
  z
    .string()
    .regex(FILE_NAME, "a file name of lower-case letters, digits, dots and dashes")
    .refine((n) => !n.includes(".."), "no ..")
    .refine((n) => !ext || (ext === "picture" ? /\.(webp|png)$/.test(n) : n.endsWith(`.${ext}`)), `a .${ext} file`);
const Size = z.string().regex(/^[1-9][0-9]{0,3}$/, "a size in pixels");
/** A two-letter language, the key of every text per language. */
export const Language = z.string().regex(/^[a-z]{2}$/, "a two-letter language");
const Alt = z
  .record(Language, z.string().trim().max(LIMITS.alt))
  .refine((a) => Object.keys(a).length <= MAX_LANGUAGES, `at most ${MAX_LANGUAGES} languages`);
const sizes = <T extends z.ZodTypeAny>(value: T) =>
  z.record(Size, value).refine((r) => Object.keys(r).length >= 1 && Object.keys(r).length <= 8, "one to eight sizes");

/** Plain text: no markup, no links (the learning assistant reads it about itself), lines kept. */
export const plainText = (max: number) =>
  z
    .string()
    .max(max * 2)
    .transform((s) => s.replace(/\r\n?/g, "\n").trim())
    .refine((s) => s.length <= max, `at most ${max} characters`)
    // oxlint-disable-next-line eslint/no-control-regex -- it refuses control characters
    .refine((s) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s), "no control characters")
    .refine((s) => !/<\s*\/?\s*[a-z!?]/i.test(s), "no HTML")
    .refine((s) => !/\]\s*\(|https?:\/\/|www\./i.test(s), "no links");
/**
 * What the figure is, its character and its story, per language: what the learning assistant says about itself;
 * `origin`: where each language's text came from (mascot-texts.ts), not read by the portal.
 */
export const Persona = z.object({
  about: z
    .record(Language, plainText(LIMITS.about))
    .refine((a) => Object.keys(a).length <= MAX_LANGUAGES, `at most ${MAX_LANGUAGES} languages`),
  origin: TextOrigin.optional(),
});

const Still = z.object({
  alt: Alt,
  altOrigin: TextOrigin.optional(),
  files: sizes(fileName("picture")),
  png: z.record(Size, fileName("png")).optional(),
});
/** One frame of a speech loop: how long it shows and which mouth. */
export const Frame = z.object({ ms: z.number().int().min(20).max(2000), mouth: z.number().int().min(1).max(3) });
const SpeechFiles = z.object({
  webm: fileName("webm"),
  sprite: fileName("webp"),
  columns: z.number().int().min(1).max(64),
  rows: z.number().int().min(1).max(64),
});
const Speech = z
  .object({
    variant: z.string().regex(VARIANT),
    durationMs: z.number().int().min(0).max(600_000).optional(),
    frames: z.array(Frame).min(1).max(64),
    files: z
      .record(Size, SpeechFiles)
      .refine((r) => Object.keys(r).length >= 1 && Object.keys(r).length <= 4, "one to four sizes"),
  })
  .refine(
    (s) => Object.values(s.files).every((f) => f.columns * f.rows >= s.frames.length),
    "the sprite's grid holds every frame",
  );

/** The manifest the website's build script for the mascot writes (`--profile portal`); unknown fields are dropped. */
export const Manifest = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  pronunciation: z.string().trim().min(1).max(60).optional(),
  profile: z.string().max(20).optional(),
  stillScale: z.number().min(0.5).max(1).default(0.9),
  stills: z
    .record(z.string().regex(SLOT, "a slot key"), Still)
    .refine((s) => Object.keys(s).length >= 1 && Object.keys(s).length <= 300, "one to 300 slots"),
  speech: z.array(Speech).max(8).default([]),
  persona: Persona.optional(),
  files: z
    .array(
      z.object({
        path: fileName(),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
        bytes: z.number().int().min(1).max(LIMITS.sprite),
      }),
    )
    .min(1)
    .max(500),
});
/** A set as the manifest describes it. */
export type Manifest = z.infer<typeof Manifest>;
/** One slot of a set: its alt texts and its files by size. */
export type StillEntry = z.infer<typeof Still>;
/** One speech loop of a set: its frames and its files by size. */
export type SpeechEntry = z.infer<typeof Speech>;

/** A draft (a folder being sent): a pending set the console builds itself, and what has changed in it. */
export type Pending = Manifest & { draft?: { slots: string[]; speech: string[] } };
/** A file as it is stored. */
export type StoredFile = { name: string; type: "image/webp" | "image/png" | "video/webm"; bytes: Buffer };

type Kind = "still" | "webm" | "sprite";

/** Which files the manifest names, and as what. */
export function namedFiles(m: Pick<Manifest, "stills" | "speech">): Map<string, Kind> {
  const named = new Map<string, Kind>();
  for (const s of Object.values(m.stills)) {
    for (const n of Object.values(s.files)) named.set(n, "still");
    for (const n of Object.values(s.png ?? {})) named.set(n, "still");
  }
  for (const v of m.speech)
    for (const f of Object.values(v.files)) {
      named.set(f.webm, "webm");
      named.set(f.sprite, "sprite");
    }
  return named;
}

/** What is wrong with a manifest beyond its shape: the file list and the names must agree, sizes must fit. */
export function manifestProblem(m: Manifest): string | null {
  const named = namedFiles(m);
  const listed = new Set<string>();
  let total = 0;
  for (const f of m.files) {
    if (listed.has(f.path)) return `${f.path} is listed twice`;
    listed.add(f.path);
    const kind = named.get(f.path);
    if (!kind) return `${f.path} is listed but no slot or speech loop names it`;
    if (f.bytes > LIMITS[kind]) return `${f.path} is larger than ${LIMITS[kind] / 1024} KB`;
    total += f.bytes;
  }
  for (const n of named.keys()) if (!listed.has(n)) return `${n} is named but not in the file list`;
  if (total > LIMITS.set) return `the set is larger than ${LIMITS.set / 1024 / 1024} MB`;
  return null;
}
