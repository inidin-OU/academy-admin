// Byte fixtures of the mascot tests (mascot.test.ts, mascot-pictures.test.ts): real pictures made with sharp,
// WebM/Matroska headers and whole WebM files, pictures that must be refused (too many pixels, SVG, HTML), a
// speech loop's timing.json and a complete set with its manifest. Pure: no app, no database. Its own file so
// both test files share them and each stays under the 500-line limit.
import { createHash } from "node:crypto";
import sharp from "sharp";

/** The SHA-256 of the bytes, in hex, as a manifest names it. */
export const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
/** A fill colour that differs with the salt. */
const colour = (salt: number) => ({ r: (salt * 37) % 256, g: (salt * 91) % 256, b: 200, alpha: 1 });
/** Real pictures, so the decoder can read them. */
export const picture = (format: "webp" | "png" | "jpeg", width: number, height: number, salt = 0) => {
  const p = sharp({ create: { width, height, channels: format === "jpeg" ? 3 : 4, background: colour(salt) } });
  return (format === "webp" ? p.webp() : format === "png" ? p.png() : p.jpeg()).toBuffer();
};
/** A WebM's EBML header only. */
export const webm = Buffer.from("1a45dfa38b4282847765626d42878102", "hex");
/** A Matroska EBML header (not WebM). */
export const matroska = Buffer.from("1a45dfa38f428288" + Buffer.from("matroska").toString("hex") + "42878102", "hex");
/** A WebP whose canvas (VP8X) is 3000 × 10 pixels. */
export const hugeWebp = Buffer.concat([
  Buffer.from("RIFF"),
  Buffer.from([22, 0, 0, 0]),
  Buffer.from("WEBPVP8X"),
  Buffer.from([10, 0, 0, 0, 0x10, 0, 0, 0]),
  Buffer.from([0xb7, 0x0b, 0x00, 0x09, 0x00, 0x00]),
]);
/** A PNG header that claims 30,000 × 30,000 pixels: refused before anything is decoded. */
export const bombPng = (() => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(30000, 0);
  ihdr.writeUInt32BE(30000, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const chunk = Buffer.concat([Buffer.from([0, 0, 0, 13]), Buffer.from("IHDR"), ihdr, Buffer.alloc(4)]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk,
    Buffer.from([0, 0, 0, 0]),
    Buffer.from("IEND"),
    Buffer.alloc(4),
  ]);
})();
/** An SVG with a script in it: never taken. */
export const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
/** An HTML page: never taken. */
export const html = Buffer.from("  <!doctype html><html><body>hi</body></html>");

/** An EBML element: its id's bytes, its size (8 bytes, or unknown), its data. */
const el = (id: string, data: Buffer, unknown = false) => {
  const size = Buffer.alloc(8);
  if (unknown) size.fill(0xff, 1);
  else size.writeBigUInt64BE(BigInt(data.length));
  size[0] = 0x01;
  return Buffer.concat([Buffer.from(id, "hex"), size, data]);
};
const u16 = (v: number) => Buffer.from([v >> 8, v & 0xff]);
/** A WebM as a muxer starts one: EBML header, then a segment with its tracks (codec, pixels). */
export const webmFile = (codec: string, width: number, height: number) =>
  Buffer.concat([
    el("1a45dfa3", el("4282", Buffer.from("webm"))),
    el(
      "18538067",
      Buffer.concat([
        el("1549a966", Buffer.alloc(4)),
        el(
          "1654ae6b",
          el(
            "ae",
            Buffer.concat([
              el("86", Buffer.from(codec)),
              el("e0", Buffer.concat([el("b0", u16(width)), el("ba", u16(height))])),
            ]),
          ),
        ),
        el("1f43b675", Buffer.alloc(16)),
      ]),
      true,
    ),
  ]);
/** A speech loop's timing.json with that many frames. */
export const timing = (count: number) => ({
  name: "x",
  frames: Array.from({ length: count }, (_, i) => ({
    index: i + 1,
    file: `frames/frame-${i}.png`,
    duration_ms: 100 + i,
    mouth_state: (i % 3) + 1,
  })),
});

/** A set: two stills and one speech loop; `bytes` overrides a file's content. */
export async function set(bytes: Partial<Record<string, Buffer>> = {}, salt = 0) {
  const files: Record<string, Buffer> = {
    "emoji.smile.256.webp": await picture("webp", 256, 256, salt),
    "portrait.96.png": await picture("png", 96, 96, salt),
    "speech.nod.192.webm": webm,
    "speech.nod.192.sprite.webp": await picture("webp", 384, 192, salt + 1),
    ...bytes,
  } as Record<string, Buffer>;
  const manifest = {
    name: "Testy",
    pronunciation: "Testee",
    stillScale: 0.9,
    stills: {
      "emoji.smile": { alt: { en: "Testy smiles.", de: "Testy lächelt." }, files: { "256": "emoji.smile.256.webp" } },
      portrait: { alt: { en: "Testy" }, files: { "96": "portrait.96.png" } },
    },
    speech: [
      {
        variant: "nod",
        durationMs: 600,
        frames: [
          { ms: 300, mouth: 1 },
          { ms: 300, mouth: 3 },
        ],
        files: { "192": { webm: "speech.nod.192.webm", sprite: "speech.nod.192.sprite.webp", columns: 2, rows: 1 } },
      },
    ],
    files: Object.entries(files).map(([path, b]) => ({ path, sha256: sha(b), bytes: b.length })),
  };
  return { manifest, files };
}

/** The alpha value of the pixel at x, y. */
export const alpha = async (b: Buffer, x: number, y: number) => {
  const { data, info } = await sharp(b).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return data[(y * info.width + x) * info.channels + 3]!;
};
