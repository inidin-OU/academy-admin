// The mascot (the portal's ADR 0365): uploaded by platform administrators as a whole set, slot by slot or as a
// folder named by slots; every byte checked as untrusted and every picture encoded anew; each change a new
// version, live in one step, the set before it live until then. The set-up (app, database, helpers) is in
// mascot-setup.ts, the byte fixtures in mascot-files.ts; the cases without the app are in mascot-pictures.test.ts.
import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import { SLOTS } from "../src/mascot-slots.js";
import { manifestProblem } from "../src/mascot.js";
import { bombPng, hugeWebp, matroska, picture, set, sha, svg, timing, webm, webmFile } from "./mascot-files.js";
import { app, audit, clear, member, sql, stored, uploadAll, useMascotApp } from "./mascot-setup.js";

useMascotApp();

describe("the mascot's set (the portal's ADR 0365)", () => {
  beforeEach(clear);

  it("is read by the operations team, changed by platform administrators only", async () => {
    const ops = await member(["operations"]);
    const view = (await ops.get("/api/mascot")).json();
    expect(view).toMatchObject({ mascot: null, live: null, pending: null });
    expect(view.registry.slots.length).toBe(SLOTS.length);
    const s = await set();
    const forbidden = [
      await ops.post("/api/mascot/manifest", s.manifest),
      await ops.file("emoji.smile.256.webp", s.files["emoji.smile.256.webp"]!),
      await ops.slot("emoji.smile", await picture("png", 20, 20)),
      await ops.slot("emoji.smile", await picture("png", 20, 20), true),
      await ops.del("/api/mascot/slots/emoji.smile"),
      await ops.put("/api/mascot/slots/emoji.smile/alt", { alt: { en: "x" } }),
      await ops.put("/api/mascot/speech/nod", { timing: timing(2), webm: "", sprite: "" }),
      await ops.put("/api/mascot/draft/speech/nod", { timing: timing(2), webm: "", sprite: "" }),
      await ops.del("/api/mascot/speech/nod"),
      await ops.put("/api/mascot/persona", { about: { en: "x" } }),
      await ops.put("/api/mascot", { name: "X", spokenName: "X" }),
      await ops.post("/api/mascot/draft"),
      await ops.post("/api/mascot/draft/live"),
      await ops.del("/api/mascot/draft"),
      await ops.del("/api/mascot"),
    ];
    expect(forbidden.map((r) => r.statusCode)).toEqual(forbidden.map(() => 403));
    expect((await app.inject({ method: "GET", url: "/api/mascot" })).statusCode).toBe(401);
  });

  it("refuses manifests that don't fit: slot keys, file names, alt texts, frames, sizes, files no slot names", async () => {
    const admin = await member(["admin"]);
    const good = (await set()).manifest;
    const bad = [
      { ...good, stills: { "Emoji Smile": good.stills["emoji.smile"] } },
      { ...good, stills: { ...good.stills, "emoji.x": { alt: { en: "x" }, files: { "256": "emoji.x.256.svg" } } } },
      {
        ...good,
        stills: { ...good.stills, portrait: { alt: { en: "x".repeat(201) }, files: { "96": "portrait.96.png" } } },
      },
      { ...good, speech: [{ ...good.speech[0]!, frames: [{ ms: 10, mouth: 1 }] }] },
      { ...good, speech: [{ ...good.speech[0]!, frames: [{ ms: 300, mouth: 4 }] }] },
      { ...good, speech: [{ ...good.speech[0]!, frames: Array.from({ length: 65 }, () => ({ ms: 100, mouth: 1 })) }] },
      { ...good, files: good.files.map((f) => (f.path === "emoji.smile.256.webp" ? { ...f, bytes: 400 * 1024 } : f)) },
      { ...good, files: [...good.files, { path: "extra.webp", sha256: "0".repeat(64), bytes: 10 }] },
      { ...good, files: good.files.slice(1) },
      { ...good, persona: { about: { en: "<b>hi</b>" } } },
    ];
    for (const m of bad) {
      const res = await admin.post("/api/mascot/manifest", m);
      expect(res.statusCode, JSON.stringify(res.json())).toBe(400);
      expect(res.json().error).toBe("mascot_manifest_invalid");
    }
  });

  it("refuses files the manifest doesn't name, a wrong SHA-256, wrong first bytes, SVG, too many pixels and too many bytes", async () => {
    const admin = await member(["admin"]);
    // The manifest lists these bytes, so only the bytes' own check can refuse them.
    const png = await picture("png", 8, 8);
    const s = await set({
      "emoji.smile.256.webp": png,
      "portrait.96.png": svg,
      "speech.nod.192.sprite.webp": hugeWebp,
      "speech.nod.192.webm": matroska,
    });
    expect((await admin.post("/api/mascot/manifest", s.manifest)).statusCode).toBe(200);
    const code = async (name: string, b: Buffer) => {
      const res = await admin.file(name, b);
      return `${res.statusCode} ${res.json().error}`;
    };
    expect(await code("emoji.sad.256.webp", await picture("webp", 8, 8))).toBe("400 mascot_file_unknown");
    expect(await code("emoji.smile.256.webp", await picture("webp", 8, 8))).toBe("400 mascot_file_hash");
    expect(await code("emoji.smile.256.webp", png)).toBe("400 mascot_file_invalid");
    expect(await code("portrait.96.png", svg)).toBe("400 mascot_file_invalid");
    expect(await code("speech.nod.192.sprite.webp", hugeWebp)).toBe("400 mascot_file_invalid");
    expect(await code("speech.nod.192.webm", matroska)).toBe("400 mascot_file_invalid");
    expect(await code("x.svg", svg)).toBe("400 mascot_file_name");
    expect(await code("emoji.smile.256.webp", Buffer.alloc(900 * 1024, 1))).toBe("413 mascot_file_size");
    const [count] = await sql<{ n: number }[]>`select count(*)::int as n from platform_mascot_files`;
    expect(count!.n).toBe(0);
  });

  it("keeps an incomplete set waiting, makes it live in one step with its pictures encoded anew, and swaps the versions", async () => {
    const admin = await member(["admin"]);
    const first = await set();
    const results = await uploadAll(admin, first);
    expect(results.map((r) => r.statusCode)).toEqual([200, 200, 200, 200]);
    expect(results.map((r) => r.json().live)).toEqual([false, false, false, true]);
    const live = (await admin.get("/api/mascot")).json();
    expect(live.mascot).toMatchObject({ name: "Testy", spokenName: "Testee" });
    expect(live.live).toMatchObject({ slots: ["emoji.smile", "portrait"], languages: ["de", "en"], speech: ["nod"] });
    expect(live.pending).toBeNull();
    const v1 = live.live.version as string;
    // Stored as encoded here, and the live manifest lists what is stored.
    const s1 = await stored();
    for (const f of s1.files) {
      const listed = s1.manifest.files.find((x) => x.path === f.name)!;
      expect(listed.sha256).toBe(sha(f.bytes));
      if (f.name.endsWith(".webm")) expect(f.bytes.equals(webm)).toBe(true);
      else expect(f.bytes.equals(first.files[f.name]!)).toBe(false);
    }
    expect((await sharp(s1.files.find((f) => f.name === "portrait.96.png")!.bytes).metadata()).format).toBe("png");

    // A new set, half uploaded: the first stays live, with its files.
    const second = await set({}, 7);
    expect((await admin.post("/api/mascot/manifest", second.manifest)).statusCode).toBe(200);
    expect((await admin.file("emoji.smile.256.webp", second.files["emoji.smile.256.webp"]!)).json().live).toBe(false);
    const waiting = (await admin.get("/api/mascot")).json();
    expect(waiting.live.version).toBe(v1);
    expect(waiting.pending).toMatchObject({ files: 4, present: 1, draft: false });
    expect(waiting.pending.missing.sort()).toEqual([
      "portrait.96.png",
      "speech.nod.192.sprite.webp",
      "speech.nod.192.webm",
    ]);
    const preview = await admin.get("/api/mascot/files/emoji.smile.256.webp");
    expect(preview.statusCode).toBe(200);
    expect(preview.headers["x-content-type-options"]).toBe("nosniff");
    expect(preview.rawPayload.equals(s1.files.find((f) => f.name === "emoji.smile.256.webp")!.bytes)).toBe(true);

    for (const name of waiting.pending.missing as string[]) await admin.file(name, second.files[name]!);
    const now = (await admin.get("/api/mascot")).json();
    expect(now.live.version).not.toBe(v1);
    expect(now.pending).toBeNull();
    const versions = await sql<{ version: string }[]>`select distinct version from platform_mascot_files`;
    expect(versions.map((v) => v.version)).toEqual([now.live.version]);
    expect((await audit(admin.id)).map((e) => e.action)).toEqual([
      "mascot_manifest_uploaded",
      "mascot_set_live",
      "mascot_manifest_uploaded",
      "mascot_set_live",
    ]);
  });

  it("replaces one slot as a new live version that keeps every other file, and the alt texts", async () => {
    const admin = await member(["admin"]);
    await uploadAll(admin, await set());
    const before = await stored();
    const res = await admin.slot("emoji.smile", await picture("jpeg", 800, 800, 3));
    expect(res.statusCode, res.body).toBe(200);
    const after = await stored();
    expect(after.version).not.toBe(before.version);
    expect(new Set(after.files.map((f) => f.version))).toEqual(new Set([after.version]));
    const shaOf = (s: typeof before, name: string) => s.files.find((f) => f.name === name)?.sha256;
    for (const name of ["portrait.96.png", "speech.nod.192.webm", "speech.nod.192.sprite.webp"])
      expect(shaOf(after, name)).toBe(shaOf(before, name));
    expect(shaOf(after, "emoji.smile.256.webp")).not.toBe(shaOf(before, "emoji.smile.256.webp"));
    expect(after.manifest.stills["emoji.smile"]).toEqual({
      alt: { en: "Testy smiles.", de: "Testy lächelt." },
      files: { "256": "emoji.smile.256.webp" },
    });
    expect(manifestProblem(after.manifest)).toBeNull();
    expect(after.version).toMatch(/^[a-z0-9]{1,24}$/);

    // A slot new to the set: its default alt texts with the figure's name.
    await admin.slot("role.creative.portrait", await picture("png", 300, 300));
    const third = await stored();
    expect(third.manifest.stills["role.creative.portrait"]!.alt).toMatchObject({
      en: "Testy with a painter’s beret, brush and palette",
      de: "Testy mit Malerbaskenmütze, Pinsel und Palette",
    });
    // The portrait, replaced, brings its four files in place of the set's one.
    await admin.slot("portrait", await picture("png", 300, 300));
    const fourth = await stored();
    expect(fourth.manifest.stills.portrait).toMatchObject({
      alt: { en: "Testy" },
      files: { "64": "portrait.64.webp", "256": "portrait.256.webp" },
      png: { "96": "portrait.96.png", "192": "portrait.192.png" },
    });
    expect(fourth.files.map((f) => f.name).filter((f) => f.startsWith("portrait."))).toEqual([
      "portrait.192.png",
      "portrait.256.webp",
      "portrait.64.webp",
      "portrait.96.png",
    ]);

    expect((await admin.slot("emoji.unknown", await picture("png", 20, 20))).json().error).toBe("mascot_slot_unknown");
    expect((await admin.slot("emoji.smile", svg)).json().error).toBe("mascot_picture_invalid");
    expect((await admin.slot("emoji.smile", bombPng)).json().error).toBe("mascot_picture_invalid");
    expect((await admin.slot("emoji.smile", Buffer.alloc(0))).statusCode).toBe(400);
    expect((await stored()).version).toBe(fourth.version);
    expect((await audit(admin.id)).map((e) => e.action).slice(2)).toEqual([
      "mascot_slot_replaced",
      "mascot_slot_replaced",
      "mascot_slot_replaced",
    ]);
  });

  it("edits a slot's alt texts and removes a slot, each as a new version", async () => {
    const admin = await member(["admin"]);
    await uploadAll(admin, await set());
    const res = await admin.put("/api/mascot/slots/emoji.smile/alt", {
      alt: { en: "{name} beams.", de: " ", fr: "{name} rayonne." },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect((await stored()).manifest.stills["emoji.smile"]!.alt).toEqual({ en: "Testy beams.", fr: "Testy rayonne." });
    expect((await admin.put("/api/mascot/slots/emoji.smile/alt", { alt: { de: "x" } })).json().error).toBe(
      "mascot_alt_invalid",
    );
    expect((await admin.put("/api/mascot/slots/emoji.sad/alt", { alt: { en: "x" } })).json().error).toBe(
      "mascot_slot_empty",
    );
    // Longer than the manifest's 200 characters with the name in it: said, not cut.
    expect(
      (await admin.put("/api/mascot/slots/emoji.smile/alt", { alt: { en: `{name} ${"x".repeat(196)}` } })).json().error,
    ).toBe("mascot_alt_too_long");
    expect((await stored()).manifest.stills["emoji.smile"]!.alt).toEqual({ en: "Testy beams.", fr: "Testy rayonne." });

    const before = await stored();
    expect((await admin.del("/api/mascot/slots/emoji.smile")).statusCode).toBe(200);
    const after = await stored();
    expect(after.version).not.toBe(before.version);
    expect(Object.keys(after.manifest.stills)).toEqual(["portrait"]);
    expect(after.files.map((f) => f.name)).not.toContain("emoji.smile.256.webp");
    expect((await admin.del("/api/mascot/slots/emoji.smile")).json().error).toBe("mascot_slot_empty");
    expect((await admin.del("/api/mascot/speech/nod")).statusCode).toBe(200);
    expect((await stored()).manifest.speech).toEqual([]);
    expect((await audit(admin.id)).map((e) => e.action).slice(2)).toEqual([
      "mascot_alt_saved",
      "mascot_slot_removed",
      "mascot_speech_removed",
    ]);
  });

  it("starts a set with a single picture, once the figure has a name", async () => {
    const admin = await member(["admin"]);
    expect((await admin.slot("pose.hello", await picture("png", 400, 600))).json().error).toBe("mascot_none");
    expect((await admin.put("/api/mascot", { name: "Kira" })).json().error).toBe("mascot_none");
    const named = (await admin.put("/api/mascot", { name: "Kira", spokenName: "Keera" })).json();
    expect(named).toMatchObject({ mascot: { name: "Kira", spokenName: "Keera" }, live: null });
    const res = await admin.slot("pose.hello", await picture("png", 400, 600));
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().live).toMatchObject({ slots: ["pose.hello"], previews: { "pose.hello": "pose.hello.256.webp" } });
    const s = await stored();
    expect(s.manifest).toMatchObject({
      stillScale: 0.9,
      speech: [],
      stills: { "pose.hello": { alt: { en: "Kira waves hello.", et: expect.stringContaining("Kira") } } },
    });
    expect(s.manifest.files.map((f) => f.path)).toEqual(["pose.hello.256.webp"]);
  });

  it("replaces a speech loop from its WebM, sprite and timing.json", async () => {
    const admin = await member(["admin"]);
    await uploadAll(admin, await set());
    const send = async (variant: string, w: Buffer, sprite: Buffer, frames = 29) =>
      admin.put(`/api/mascot/speech/${variant}`, {
        timing: timing(frames),
        webm: w.toString("base64"),
        sprite: sprite.toString("base64"),
      });
    const sprite = await picture("webp", 6 * 192, 5 * 192);
    const res = await send("tilt", webmFile("V_VP9", 192, 192), sprite);
    expect(res.statusCode, res.body).toBe(200);
    const s = await stored();
    const loop = s.manifest.speech.find((v) => v.variant === "tilt")!;
    expect(loop).toMatchObject({
      variant: "tilt",
      files: { "192": { webm: "speech.tilt.192.webm", sprite: "speech.tilt.192.sprite.webp", columns: 6, rows: 5 } },
    });
    expect(loop.frames).toHaveLength(29);
    expect(loop.durationMs).toBe(timing(29).frames.reduce((t, f) => t + f.duration_ms, 0));
    expect(s.manifest.speech.map((v) => v.variant)).toEqual(["nod", "tilt"]);
    expect(s.files.find((f) => f.name === "speech.tilt.192.webm")!.bytes.equals(webmFile("V_VP9", 192, 192))).toBe(
      true,
    );
    expect(s.files.find((f) => f.name === "speech.tilt.192.sprite.webp")!.bytes.equals(sprite)).toBe(false);

    const error = async (r: ReturnType<typeof send>) => (await r).json() as { error: string; message: string };
    expect((await error(send("tilt", webmFile("V_VP8", 192, 192), sprite))).message).toMatch(/VP9/);
    expect((await error(send("tilt", webmFile("V_VP9", 192, 100), sprite))).message).toMatch(/square/);
    expect((await error(send("tilt", webm, sprite))).error).toBe("mascot_speech_invalid");
    expect((await error(send("tilt", webmFile("V_VP9", 192, 192), await picture("webp", 1000, 960)))).message).toMatch(
      /whole frames/,
    );
    expect(
      (await error(send("tilt", webmFile("V_VP9", 192, 192), await picture("webp", 2 * 192, 192)))).message,
    ).toMatch(/room for all 29/);
    expect((await error(send("tilt", webmFile("V_VP9", 192, 192), svg))).message).toMatch(/SVG/);
    expect((await error(send("shout", webmFile("V_VP9", 192, 192), sprite))).error).toBe("mascot_speech_unknown");
    expect((await audit(admin.id)).map((e) => e.action).slice(2)).toEqual(["mascot_speech_replaced"]);
  });

  it("takes a folder into a draft slot by slot and makes it live once, with one log entry", async () => {
    const admin = await member(["admin"]);
    await uploadAll(admin, await set());
    const before = await stored();
    expect((await admin.slot("emoji.sad", await picture("png", 50, 50), true)).json().error).toBe("mascot_no_draft");
    expect((await admin.post("/api/mascot/draft")).statusCode).toBe(200);
    expect((await admin.post("/api/mascot/draft/live")).json().error).toBe("mascot_draft_empty");
    expect((await admin.slot("emoji.sad", await picture("png", 50, 50), true)).statusCode).toBe(200);
    expect((await admin.slot("symbol.white", await picture("webp", 512, 512), true)).statusCode).toBe(200);
    expect((await admin.slot("emoji.unknown", await picture("png", 50, 50), true)).json().error).toBe(
      "mascot_slot_unknown",
    );
    const speech = await admin.put("/api/mascot/draft/speech/natural", {
      timing: timing(4),
      webm: webmFile("V_VP9", 128, 128).toString("base64"),
      sprite: (await picture("webp", 256, 256)).toString("base64"),
    });
    expect(speech.statusCode, speech.body).toBe(200);
    // Nothing live yet; a set's file can't go into the draft.
    const waiting = (await admin.get("/api/mascot")).json();
    expect(waiting.live.version).toBe(before.version);
    expect(waiting.live.slots).toEqual(["emoji.smile", "portrait"]);
    expect(waiting.pending).toMatchObject({ draft: true, missing: [] });
    expect((await admin.file("emoji.smile.256.webp", await picture("webp", 8, 8))).json().error).toBe(
      "mascot_no_upload",
    );

    const res = await admin.post("/api/mascot/draft/live", { skipped: ["notes.txt", "emoji.unknown.png"] });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().live.slots).toEqual(["emoji.sad", "emoji.smile", "portrait", "symbol.white"]);
    expect(res.json().live.speech).toEqual(["nod", "natural"]);
    expect(res.json().pending).toBeNull();
    const after = await stored();
    expect(new Set(after.files.map((f) => f.version))).toEqual(new Set([after.version]));
    expect(after.files.find((f) => f.name === "portrait.96.png")!.sha256).toBe(
      before.files.find((f) => f.name === "portrait.96.png")!.sha256,
    );
    const log = (await audit(admin.id)).slice(2);
    // The draft's start is in the log too; its slots come with the one entry when it goes live.
    expect(log.map((e) => e.action)).toEqual(["mascot_draft_started", "mascot_folder_uploaded"]);
    expect(log[1]!.detail).toMatchObject({
      slots: ["emoji.sad", "symbol.white"],
      speech: ["natural"],
      skipped: ["notes.txt", "emoji.unknown.png"],
      skippedCount: 2,
    });

    // A dropped draft leaves the live set as it is.
    await admin.post("/api/mascot/draft");
    await admin.slot("emoji.sad", await picture("png", 60, 60), true);
    expect((await admin.del("/api/mascot/draft")).json().pending).toBeNull();
    // Dropped with what it had taken.
    expect((await audit(admin.id)).at(-1)).toMatchObject({
      action: "mascot_draft_dropped",
      detail: { slots: ["emoji.sad"], speech: [] },
    });
    const last = await stored();
    expect(last.version).toBe(after.version);
    expect(new Set(last.files.map((f) => f.version))).toEqual(new Set([after.version]));
  });

  it("keeps the text about the figure: plain text per language, a new version, kept by the next set", async () => {
    const admin = await member(["admin"]);
    expect((await admin.put("/api/mascot/persona", { about: { en: "x" } })).json().error).toBe("mascot_none");
    await uploadAll(admin, await set());
    const v1 = (await stored()).version;
    const about = { en: "{name} is a lynx.\r\nCurious and kind.", de: "Ein Luchs.", fr: "" };
    const res = await admin.put("/api/mascot/persona", { about });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().live.persona).toEqual({
      about: { en: "{name} is a lynx.\nCurious and kind.", de: "Ein Luchs." },
    });
    expect((await stored()).version).not.toBe(v1);
    for (const text of [
      "<b>bold</b>",
      "see [here](https://example.test)",
      "visit https://example.test",
      "x".repeat(2001),
      "a\u0007b",
    ]) {
      const bad = await admin.put("/api/mascot/persona", { about: { en: text } });
      expect(bad.json().error, text).toBe("mascot_persona_invalid");
    }
    // A new set without a text about the figure keeps this one.
    await uploadAll(admin, await set({}, 3));
    expect((await stored()).manifest.persona).toEqual({
      about: { en: "{name} is a lynx.\nCurious and kind.", de: "Ein Luchs." },
    });
    expect((await admin.put("/api/mascot/persona", { about: { en: " " } })).json().live.persona).toBeNull();
    expect((await audit(admin.id)).map((e) => e.action).filter((a) => a === "mascot_persona_saved")).toHaveLength(2);
  });

  it("edits the name and the spoken name, and removes the set, with the log", async () => {
    const admin = await member(["admin"]);
    await uploadAll(admin, await set());
    const res = await admin.put("/api/mascot", { name: "Kira", spokenName: "Keera" });
    expect(res.statusCode).toBe(200);
    expect(res.json().mascot).toMatchObject({ name: "Kira", spokenName: "Keera" });
    expect((await admin.put("/api/mascot", { name: "" })).statusCode).toBe(400);
    expect((await admin.del("/api/mascot")).json()).toMatchObject({ mascot: null, live: null });
    const [left] = await sql<
      { n: number }[]
    >`select (select count(*) from platform_mascot_files)::int + (select count(*) from platform_mascot)::int as n`;
    expect(left!.n).toBe(0);
    expect((await audit(admin.id)).map((e) => e.action)).toEqual([
      "mascot_manifest_uploaded",
      "mascot_set_live",
      "mascot_names_saved",
      "mascot_removed",
    ]);
  });
});
