// Exercises the languages with in-process HTTP requests.
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig, type Config } from "../src/config.js";
import { CONTENT_LANGUAGES, deeplSource, deeplTarget } from "../src/content-languages.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { Manifest } from "../src/mascot.js";
import { fingerprint, protectNames, settleOrigin, unprotect } from "../src/mascot-texts.js";
import { sealSecret } from "../src/org-audit.js";
import { connect } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

/**
 * The mascot's texts per language (the portal's ADR 0376): every language the platform has for
 * content, a reference language, the platform's DeepL from the server, and where each language's
 * text came from beside it in the manifest, which the portal does not read.
 */
const CONSOLE_KEY = Buffer.alloc(32, 5);
const DEEPL_KEY = "deepl-mascot-key:fx";
const deeplRequests: { text: string[]; source_lang: string; target_lang: string; ignore_tags: string[] }[] = [];

let fake: Server;
let config: Config;
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
let n = 0;

const clear = async () => {
  await sql`delete from platform_mascot_files`;
  await sql`delete from platform_mascot`;
  await sql`delete from platform_deepl`;
};
beforeAll(async () => {
  // DeepL: each text back with its target before it, the <keep> parts untouched; Finnish fails.
  fake = createServer((req, res) => {
    let body = "";
    req
      .on("data", (c: Buffer) => (body += c))
      .on("end", () => {
        if (req.url !== "/v2/translate" || req.headers.authorization !== `DeepL-Auth-Key ${DEEPL_KEY}`)
          return res.writeHead(403).end("{}");
        const q = JSON.parse(body) as (typeof deeplRequests)[number];
        deeplRequests.push(q);
        if (q.target_lang === "FI") return res.writeHead(503).end("{}");
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ translations: q.text.map((t) => ({ text: `${q.target_lang}: ${t}` })) }));
      });
  });
  await new Promise<void>((done) => fake.listen(0, "127.0.0.1", done));
  const loaded = loadConfig();
  config = {
    ...loaded,
    logLevel: "silent" as const,
    consoleKey: CONSOLE_KEY,
    ai: { ...loaded.ai, deeplUrl: `http://127.0.0.1:${(fake.address() as AddressInfo).port}` },
  };
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
  await clear();
});
afterAll(async () => {
  await clear();
  await app.close();
  await end();
  await new Promise((r) => fake.close(r));
});
beforeEach(() => {
  deeplRequests.length = 0;
});

async function member(roles: Role[]) {
  const email = `mascot-texts${++n}-${Date.now()}@example.test`;
  const { id, startPassword } = await new Auth(db.admin, config).createStaff(email, `Texts ${n}`, roles);
  const origin = config.origin;
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    id,
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    post: (url: string, payload: object = {}) =>
      app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
    put: (url: string, payload: object) => app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
    slot: (slot: string, bytes: Buffer) =>
      app.inject({
        method: "PUT",
        url: `/api/mascot/slots/${slot}`,
        payload: bytes,
        headers: { cookie, origin, "content-type": "application/octet-stream" },
      }),
  };
}
const picture = () =>
  sharp({ create: { width: 300, height: 300, channels: 4, background: { r: 10, g: 90, b: 200, alpha: 1 } } })
    .png()
    .toBuffer();
const stored = async () =>
  (await sql<{ manifest: Manifest | null }[]>`select manifest from platform_mascot where id`)[0]!.manifest!;
const withKey = () =>
  sql`insert into platform_deepl (id, api_key) values (true, ${sealSecret(CONSOLE_KEY, DEEPL_KEY)}) on conflict (id) do update set api_key = excluded.api_key`;

describe("the languages", () => {
  it("are the portal's languages for content (its checks in db/core-schema.sql), each with DeepL's code", () => {
    const schema = readFileSync(new URL("../../../db/core-schema.sql", import.meta.url), "utf8");
    const check = /CONSTRAINT users_locale_check CHECK \(\(locale = ANY \(ARRAY\[([^\]]+)\]/.exec(schema)?.[1];
    expect(check, "users_locale_check in the core schema").toBeDefined();
    const portal = [...check!.matchAll(/'([a-z]{2})'::text/g)].map((m) => m[1]);
    expect([...CONTENT_LANGUAGES]).toEqual(portal);
    expect(CONTENT_LANGUAGES.length).toBeGreaterThanOrEqual(22);
    expect([deeplTarget("en"), deeplTarget("pt"), deeplTarget("de"), deeplTarget("el"), deeplTarget("ga")]).toEqual([
      "EN-GB",
      "PT-PT",
      "DE",
      "EL",
      null,
    ]);
    expect([deeplSource("en"), deeplSource("pt"), deeplSource("ga")]).toEqual(["EN", "PT", null]);
  });
});

describe("where a text came from", () => {
  it("fingerprints as the web copy does", () => {
    expect(fingerprint("")).toBe("811c9dc5");
    expect(fingerprint("a")).toBe("e40c292c");
    expect(fingerprint("  Hello\r\nworld ")).toBe(fingerprint("Hello\nworld"));
  });

  it("keeps a text made from the reference as sent made from it as stored; drops the reference and empty languages", () => {
    const origin = {
      reference: "en",
      languages: {
        en: { by: "hand" as const },
        de: { by: "deepl" as const, from: fingerprint("{name} smiles.") },
        fr: { by: "hand" as const, from: "00000000" },
        et: { by: "deepl" as const },
      },
    };
    expect(
      settleOrigin(
        origin,
        { en: "{name} smiles." },
        { en: "Testy smiles.", de: "Testy lächelt.", fr: "Testy sourit." },
      ),
    ).toEqual({
      reference: "en",
      languages: { de: { by: "deepl", from: fingerprint("Testy smiles.") }, fr: { by: "hand", from: "00000000" } },
    });
    expect(settleOrigin(origin, {}, { de: "x" })).toBeUndefined();
    expect(settleOrigin(undefined, {}, { en: "x" })).toBeUndefined();
  });

  it("keeps {name} and the figure's name away from DeepL", () => {
    const xml = protectNames("{name} & Testy say <hi>", ["Testy"]);
    expect(xml).toBe("<keep>{name}</keep> &amp; <keep>Testy</keep> say &lt;hi&gt;");
    expect(unprotect(xml)).toBe("{name} & Testy say <hi>");
  });

  it("reads manifests with and without origins (old sets and the build script's stay valid)", () => {
    const base = {
      stillScale: 0.9,
      stills: { "emoji.smile": { alt: { en: "x" }, files: { "256": "emoji.smile.256.webp" } } },
      files: [{ path: "emoji.smile.256.webp", sha256: "0".repeat(64), bytes: 10 }],
    };
    expect(Manifest.safeParse(base).success).toBe(true);
    expect(Manifest.safeParse({ ...base, persona: { about: { en: "A lynx." } } }).success).toBe(true);
    const marked = Manifest.parse({
      ...base,
      stills: {
        "emoji.smile": {
          ...base.stills["emoji.smile"],
          altOrigin: { reference: "en", languages: { de: { by: "deepl", from: "0a0b0c0d" } } },
        },
      },
      persona: {
        about: { en: "A lynx.", de: "Ein Luchs." },
        origin: { reference: "en", languages: { de: { by: "hand" } } },
      },
    });
    expect(marked.persona?.origin?.languages.de).toEqual({ by: "hand" });
    expect(marked.stills["emoji.smile"]!.altOrigin?.languages.de?.by).toBe("deepl");
    expect(
      Manifest.safeParse({
        ...base,
        persona: { about: { en: "x" }, origin: { reference: "en", languages: { de: { by: "robot" } } } },
      }).success,
    ).toBe(false);
  });
});

describe("the texts on the Mascot page", () => {
  it("lists every language for content and says whether DeepL is there", async () => {
    await clear();
    const ops = await member(["operations"]);
    const view = (await ops.get("/api/mascot")).json();
    expect(view.registry.languages.map((l: { code: string }) => l.code)).toEqual([...CONTENT_LANGUAGES]);
    expect(view.registry.languages[0]).toEqual({ code: "en", name: "English", deepl: true });
    expect(view.deepl).toBe(false);
    await withKey();
    expect((await ops.get("/api/mascot")).json().deepl).toBe(true);
  });

  it("translates on the server with the platform's key: codes mapped, the name kept, failures and missing languages per language, nothing stored", async () => {
    await clear();
    const admin = await member(["admin"]);
    const ops = await member(["operations"]);
    expect((await admin.put("/api/mascot", { name: "Testy", spokenName: "Testee" })).statusCode).toBe(200);
    const ask = { kind: "about", from: "de", text: "Testy ist ein Luchs.", to: ["en", "pt", "fi", "ga", "de"] };
    expect((await admin.post("/api/mascot/translate", ask)).json().error).toBe("deepl_not_configured");
    await withKey();
    // Only the platform's administrators.
    expect((await ops.post("/api/mascot/translate", ask)).statusCode).toBe(403);

    const res = await admin.post("/api/mascot/translate", ask);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({
      texts: { en: "EN-GB: Testy ist ein Luchs.", pt: "PT-PT: Testy ist ein Luchs." },
      skipped: [{ language: "ga", reason: "unsupported" }],
      failed: [{ language: "fi", message: "DeepL answered 503" }],
    });
    expect(deeplRequests.map((q) => [q.source_lang, q.target_lang])).toEqual([
      ["DE", "EN-GB"],
      ["DE", "PT-PT"],
      ["DE", "FI"],
    ]);
    expect(deeplRequests[0]!.text).toEqual(["<keep>Testy</keep> ist ein Luchs."]);
    expect(deeplRequests[0]!.ignore_tags).toEqual(["keep"]);
    expect((await stored())?.persona).toBeUndefined();

    // Plain text only, the limits as for saving, something to translate.
    for (const bad of [
      { ...ask, text: "see https://x.test" },
      { ...ask, text: "  " },
      { ...ask, kind: "alt", text: "x".repeat(401) },
      { ...ask, kind: "alt", text: "<b>" },
      { ...ask, to: [] },
      { ...ask, from: "ga" },
    ]) {
      expect((await admin.post("/api/mascot/translate", bad)).json().error, JSON.stringify(bad).slice(0, 80)).toBe(
        "mascot_translate_invalid",
      );
    }
    const logged = await db.admin<
      { detail: Record<string, unknown> }[]
    >`select detail from admin.audit where staff_id = ${admin.id} and action = 'mascot_texts_translated'`;
    expect(logged.map((l) => l.detail)).toEqual([
      { kind: "about", from: "de", languages: ["en", "pt"], skipped: ["ga"], failed: ["fi"], chars: 40 },
    ]);
  });

  it("saves the About text with where each language came from; the portal's reading is unchanged", async () => {
    await clear();
    const admin = await member(["admin"]);
    expect((await admin.put("/api/mascot", { name: "Testy", spokenName: "Testee" })).statusCode).toBe(200);
    const origin = {
      reference: "de",
      languages: {
        en: { by: "deepl", from: fingerprint("Ein Luchs.") },
        fr: { by: "hand" },
        et: { by: "deepl", from: fingerprint("Ein Luchs.") },
      },
    };
    const res = await admin.put("/api/mascot/persona", {
      about: { de: "Ein Luchs.\r\n", en: "A lynx.", fr: "Un lynx.", et: "" },
      origin,
    });
    expect(res.statusCode, res.body).toBe(200);
    expect((await stored()).persona).toEqual({
      about: { de: "Ein Luchs.", en: "A lynx.", fr: "Un lynx." },
      origin: {
        reference: "de",
        languages: { en: { by: "deepl", from: fingerprint("Ein Luchs.") }, fr: { by: "hand" } },
      },
    });
    expect(res.json().live.persona.origin.reference).toBe("de");
    // Without an origin, as before.
    await admin.put("/api/mascot/persona", { about: { en: "A lynx." } });
    expect((await stored()).persona).toEqual({ about: { en: "A lynx." } });
    expect(
      (
        await admin.put("/api/mascot/persona", {
          about: { en: "x" },
          origin: { reference: "en", languages: { de: { by: "robot" } } },
        })
      ).json().error,
    ).toBe("mascot_persona_invalid");
  });

  it("saves a slot's alt texts with their origin, made from the reference with the name filled in, and keeps it when the picture is replaced", async () => {
    await clear();
    const admin = await member(["admin"]);
    expect((await admin.put("/api/mascot", { name: "Testy", spokenName: "Testee" })).statusCode).toBe(200);
    expect((await admin.slot("emoji.smile", await picture())).statusCode).toBe(200);
    const made = fingerprint("{name} smiles.");
    const res = await admin.put("/api/mascot/slots/emoji.smile/alt", {
      alt: { en: "{name} smiles.", de: "{name} lächelt.", fr: "" },
      origin: { reference: "en", languages: { de: { by: "deepl", from: made }, fr: { by: "deepl", from: made } } },
    });
    expect(res.statusCode, res.body).toBe(200);
    const still = (await stored()).stills["emoji.smile"]!;
    expect(still.alt).toEqual({ en: "Testy smiles.", de: "Testy lächelt." });
    // Up to date with the stored reference, so the page shows "by DeepL", not "outdated".
    expect(still.altOrigin).toEqual({
      reference: "en",
      languages: { de: { by: "deepl", from: fingerprint("Testy smiles.") } },
    });
    expect(res.json().live.altOrigin["emoji.smile"]).toEqual(still.altOrigin);
    expect((await admin.slot("emoji.smile", await picture())).statusCode).toBe(200);
    expect((await stored()).stills["emoji.smile"]!.altOrigin).toEqual(still.altOrigin);
    // Alt texts without an origin, as before.
    await admin.put("/api/mascot/slots/emoji.smile/alt", { alt: { en: "Testy grins." } });
    expect((await stored()).stills["emoji.smile"]).not.toHaveProperty("altOrigin");
  });
});
