// The mascot's files without the app: the slots the portal knows and their manifest, pictures made on the server
// (fitting, sizes, the formats taken by their bytes), and recognising a set's files by their bytes. These cases
// use no app and no database (only src/mascot*.ts and the byte fixtures in mascot-files.ts), so this file has no
// set-up; the set's routes are in mascot.test.ts.
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { checkPicture, PictureError, slotFiles } from "../src/mascot-images.js";
import { ALT_LANGUAGES, fallbacks, SLOTS, slotFileNames, slotSpec, SPEECH_VARIANTS } from "../src/mascot-slots.js";
import {
  FILE_NAME,
  fileProblem,
  isWebm,
  LIMITS,
  Manifest,
  manifestProblem,
  speechFrames,
  webmVideo,
} from "../src/mascot.js";
import { alpha, bombPng, html, hugeWebp, matroska, picture, svg, timing, webm, webmFile } from "./mascot-files.js";

describe("the slots the portal knows", () => {
  it("each has a key, files and alt texts the manifest format takes, with {name} for the figure", () => {
    expect(SLOTS.length).toBe(49 + 20 + 3);
    const keys = new Set(SLOTS.map((s) => s.key));
    expect(keys.size).toBe(SLOTS.length);
    for (const key of [
      "emoji.smile",
      "pose.hello",
      "role.creative.portrait",
      "role.lab.pose",
      "portrait",
      "symbol.colour",
      "symbol.white",
    ])
      expect(keys.has(key)).toBe(true);
    for (const s of SLOTS) {
      expect(s.key).toMatch(/^[a-z][a-z0-9.-]{0,60}$/);
      const names = slotFileNames(s);
      for (const f of [...Object.values(names.files), ...Object.values(names.png)]) expect(f).toMatch(FILE_NAME);
      expect(Object.keys(s.alt).sort()).toEqual([...ALT_LANGUAGES].sort());
      for (const text of Object.values(s.alt)) expect(text).toContain("{name}");
    }
    expect(slotSpec("emoji.smile")).toMatchObject({ group: "emoji", sizes: [256], scale: 0.9, png: [] });
    expect(slotSpec("role.creative.pose")).toMatchObject({ group: "role", sizes: [256], scale: 0.9 });
    expect(slotSpec("portrait")).toMatchObject({ sizes: [64, 256], scale: 1, png: [96, 192] });
    expect(slotSpec("symbol.white")).toMatchObject({ group: "symbol", sizes: [64, 256], scale: 1, png: [] });
    expect(SPEECH_VARIANTS).toEqual(["left-right", "nod", "tilt", "natural"]);
    expect(fallbacks("emoji.oops")).toEqual(["emoji.pondering", "emoji.smile"]);
    expect(fallbacks("role.lab.portrait")).toEqual(["portrait"]);
    expect(fallbacks("pose.medal")).toEqual(["pose.done", "pose.hello"]);
  });

  it("make a manifest the format accepts when every slot is filled", () => {
    const stills = Object.fromEntries(
      SLOTS.map((s) => {
        const names = slotFileNames(s);
        return [s.key, { alt: { en: "x" }, files: names.files, ...(s.png.length ? { png: names.png } : {}) }];
      }),
    );
    const files = SLOTS.flatMap((s) => [
      ...Object.values(slotFileNames(s).files),
      ...Object.values(slotFileNames(s).png),
    ]).map((path) => ({ path, sha256: "0".repeat(64), bytes: 1000 }));
    const m = Manifest.parse({ stills, files });
    expect(manifestProblem(m)).toBeNull();
  });
});

describe("pictures made on the server", () => {
  it("fits a PNG whole, centred, at 90 % of a transparent square, as WebP with alpha", async () => {
    const spec = slotSpec("emoji.smile")!;
    const [out, ...rest] = await slotFiles(spec, await picture("png", 600, 400), slotFileNames(spec), LIMITS.still);
    expect(rest).toEqual([]);
    expect(out!.name).toBe("emoji.smile.256.webp");
    const meta = await sharp(out!.bytes).metadata();
    expect(meta).toMatchObject({ format: "webp", width: 256, height: 256, hasAlpha: true });
    // 230 px wide (90 %), 153 tall, in the middle: the edges and the bands above and below are clear.
    expect(await alpha(out!.bytes, 128, 128)).toBe(255);
    expect(await alpha(out!.bytes, 20, 128)).toBe(255);
    expect(await alpha(out!.bytes, 5, 128)).toBe(0);
    expect(await alpha(out!.bytes, 128, 30)).toBe(0);
    expect(await alpha(out!.bytes, 128, 226)).toBe(0);
    expect(await alpha(out!.bytes, 0, 0)).toBe(0);
  });

  it("makes the portrait's sizes and its PNG copies for mails, at 100 %", async () => {
    const spec = slotSpec("portrait")!;
    const out = await slotFiles(spec, await picture("jpeg", 500, 500), slotFileNames(spec), LIMITS.still);
    expect(out.map((f) => f.name)).toEqual([
      "portrait.64.webp",
      "portrait.256.webp",
      "portrait.96.png",
      "portrait.192.png",
    ]);
    for (const f of out) {
      const meta = await sharp(f.bytes).metadata();
      expect(meta.format).toBe(f.name.endsWith(".png") ? "png" : "webp");
      expect(meta.width).toBe(Number(f.name.split(".")[1]));
      // The PNG keeps its alpha channel; WebP leaves it out where nothing is transparent.
      if (meta.format === "png") expect(meta.hasAlpha).toBe(true);
      // A square JPEG at 100 % fills the square to the edge.
      expect(await alpha(f.bytes, 0, 0)).toBe(255);
    }
  });

  it("takes PNG, WebP and JPEG by their bytes, and refuses SVG, HTML, other files and too many pixels", async () => {
    expect((await checkPicture(await picture("webp", 10, 10))).type).toBe("webp");
    expect((await checkPicture(await picture("jpeg", 10, 10))).type).toBe("jpeg");
    const refused = async (b: Buffer) =>
      checkPicture(b).then(
        () => "taken",
        (err: unknown) => (err instanceof PictureError ? err.message : "crash"),
      );
    expect(await refused(svg)).toMatch(/SVG/);
    expect(await refused(html)).toMatch(/SVG|markup/);
    expect(await refused(Buffer.from("GIF89a................"))).toMatch(/PNG, WebP or JPEG/);
    expect(await refused(bombPng)).toMatch(/4096|can't be read/);
    expect(await refused(await picture("png", 4100, 8))).toMatch(/4096/);
    // The first bytes of a PNG, the rest something else.
    expect(
      await refused(
        Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]),
      ),
    ).toMatch(/can't be read/);
  });

  it("reads a speech loop's frames from its timing.json and a WebM's track", () => {
    expect(speechFrames(timing(3))).toEqual([
      { ms: 100, mouth: 1 },
      { ms: 101, mouth: 2 },
      { ms: 102, mouth: 3 },
    ]);
    expect(speechFrames([{ ms: 300, mouth: 1 }])).toEqual([{ ms: 300, mouth: 1 }]);
    expect(() => speechFrames({ frames: [{ duration_ms: 5, mouth_state: 1 }] })).toThrow();
    expect(() => speechFrames({ frames: [] })).toThrow();
    expect(webmVideo(webmFile("V_VP9", 192, 192))).toEqual({ codec: "V_VP9", width: 192, height: 192 });
    expect(webmVideo(webm)).toBeNull();
  });
});

describe("recognising a set's files by their bytes", () => {
  it("takes PNG, WebP and WebM by their first bytes, never SVG, and checks the pixels", async () => {
    expect(fileProblem("a.webp", await picture("webp", 4, 4))).toBeNull();
    expect(fileProblem("a.png", await picture("png", 4, 4))).toBeNull();
    expect(fileProblem("a.webm", webm)).toBeNull();
    expect(isWebm(matroska)).toBe(false);
    expect(fileProblem("a.webm", matroska)).toBe("not a WebM file");
    expect(fileProblem("a.webp", await picture("png", 4, 4))).toBe("not a WebP file");
    expect(fileProblem("a.png", await picture("webp", 4, 4))).toBe("not a PNG file");
    expect(fileProblem("a.webp", svg)).toMatch(/SVG/);
    expect(fileProblem("a.webp", hugeWebp)).toMatch(/2048/);
  });
});
