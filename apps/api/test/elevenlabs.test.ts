// Exercises “ElevenLabs as a speech provider (portal ADR 0436)” with in-process HTTP requests.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { aiVendorOffers, readsAloud, speechOnly } from "../src/ai-catalog.js";
import { checkElevenLabs, checkSpeechOutput, listAudioModels, listVoices, type Caller } from "../src/ai-providers.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { connect } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

const ELEVEN_KEY = "eleven-good-0123456789";

/** What the fake ElevenLabs was asked. */
const seen: { method: string; path: string; key?: string; body?: Record<string, unknown> }[] = [];

/** ElevenLabs' API as far as the console uses it (the portal's ai/elevenlabs.ts): speech output, voices and models. */
function fakeElevenLabs(): Server {
  return createServer((req, res) => {
    let raw = "";
    req.on("data", (c: Buffer) => (raw += c.toString("utf8")));
    req.on("end", () => {
      const path = req.url ?? "";
      const key = req.headers["xi-api-key"] as string | undefined;
      const json = (v: unknown, status = 200) =>
        res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(v));
      if (key !== ELEVEN_KEY) return json({ detail: { status: "invalid_api_key", message: "Invalid API key" } }, 401);
      const isJson = (req.headers["content-type"] ?? "").includes("application/json");
      seen.push({ method: req.method ?? "", path, key, ...(isJson && raw ? { body: JSON.parse(raw) } : {}) });
      if (path.startsWith("/v1/text-to-speech/"))
        return res.writeHead(200, { "content-type": "audio/mpeg" }).end(Buffer.from("ID3audio"));
      if (path.startsWith("/v2/voices")) {
        if (!path.includes("next_page_token=p2")) {
          return json({
            voices: [
              {
                voice_id: "v-anna",
                name: "Anna",
                category: "premade",
                labels: { language: "de" },
                verified_languages: [{ language: "de" }, { language: "en" }],
              },
              { voice_id: "v-me", name: "My clone", category: "cloned", labels: {} },
            ],
            has_more: true,
            next_page_token: "p2",
          });
        }
        return json({
          voices: [{ voice_id: "v-kai", name: "Kai", category: "generated", verified_languages: [{ language: "et" }] }],
          has_more: false,
        });
      }
      if (path.startsWith("/v1/models")) {
        return json([
          { model_id: "eleven_v3", name: "Eleven v3", can_do_text_to_speech: true },
          { model_id: "eleven_multilingual_v2", name: "Multilingual v2", can_do_text_to_speech: true },
          { model_id: "eleven_english_sts_v2", name: "Speech to speech", can_do_text_to_speech: false },
        ]);
      }
      json({ detail: "not found" }, 404);
    });
  });
}

const consoleKey = Buffer.alloc(32, 9);
let fake: Server;
let endpoint: string;
let caller: Caller;
let config: ReturnType<typeof loadConfig>;
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
let n = 0;

beforeAll(async () => {
  fake = fakeElevenLabs();
  await new Promise<void>((done) => fake.listen(0, "127.0.0.1", done));
  endpoint = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  // The other vendors' addresses lead nowhere: ElevenLabs is reached only at the address it was given.
  const nowhere = "http://127.0.0.1:1";
  caller = {
    urls: { anthropicUrl: nowhere, openaiUrl: nowhere, mistralUrl: nowhere, geminiUrl: nowhere },
    production: false,
  };
  config = {
    ...loadConfig(),
    logLevel: "silent" as const,
    consoleKey,
    ai: { anthropicUrl: nowhere, openaiUrl: nowhere, mistralUrl: nowhere, geminiUrl: nowhere, deeplUrl: nowhere },
  };
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
});
afterAll(async () => {
  await app.close();
  await end();
  await new Promise((done) => fake.close(done));
});
beforeEach(async () => {
  await sql`delete from platform.ai_connections`;
  await sql`delete from platform.ai_scope_settings`;
  seen.length = 0;
});

async function member(roles: Role[]) {
  const email = `eleven${++n}-${Date.now()}@example.test`;
  const origin = config.origin;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    post: (url: string, payload: object = {}) =>
      app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
  };
}

describe("ElevenLabs as a speech provider (portal ADR 0436)", () => {
  it("is a vendor of speech recognition and speech output only", () => {
    expect(speechOnly("elevenlabs")).toBe(true);
    expect(speechOnly("azure")).toBe(true);
    expect(speechOnly("mistral")).toBe(false);
    expect(aiVendorOffers("elevenlabs", "speech")).toBe(true);
    expect(aiVendorOffers("elevenlabs", "transcription")).toBe(true);
    expect(aiVendorOffers("elevenlabs", "chat")).toBe(false);
    expect(aiVendorOffers("elevenlabs", "embeddings")).toBe(false);
    expect(aiVendorOffers("elevenlabs", "pronunciation")).toBe(false);
    expect(aiVendorOffers("elevenlabs", "voice")).toBe(false);
    expect(readsAloud("elevenlabs", "et")).toBe(true);
  });

  it("reads a word with the voice and model, with its key, as MP3", async () => {
    await checkSpeechOutput(caller, {
      vendor: "elevenlabs",
      endpoint,
      apiKey: ELEVEN_KEY,
      model: "eleven_v3",
      voice: "v-anna",
    });
    expect(seen).toEqual([
      {
        method: "POST",
        path: "/v1/text-to-speech/v-anna?output_format=mp3_44100_64",
        key: ELEVEN_KEY,
        body: { text: "Hallo.", model_id: "eleven_v3" },
      },
    ]);
  });

  it("refuses to read without a voice: ElevenLabs has no default one", async () => {
    await expect(
      checkSpeechOutput(caller, {
        vendor: "elevenlabs",
        endpoint,
        apiKey: ELEVEN_KEY,
        model: "eleven_v3",
        voice: null,
      }),
    ).rejects.toThrow(/needs a voice/);
    expect(seen).toHaveLength(0);
  });

  it("reports a wrong key as the provider's answer", async () => {
    await expect(
      checkSpeechOutput(caller, {
        vendor: "elevenlabs",
        endpoint,
        apiKey: "wrong-key-0123",
        model: "eleven_v3",
        voice: "v-anna",
      }),
    ).rejects.toMatchObject({ status: 401 });
    await expect(checkElevenLabs(caller, { endpoint, apiKey: "wrong-key-0123" })).rejects.toMatchObject({
      status: 401,
    });
    await expect(checkElevenLabs(caller, { endpoint, apiKey: ELEVEN_KEY })).resolves.toBeUndefined();
  });

  it("lists the account's voices page by page, with languages, and marks voices made from a person", async () => {
    const list = await listVoices(caller, { vendor: "elevenlabs", endpoint, apiKey: ELEVEN_KEY });
    expect(list).toEqual({
      listed: true,
      voices: [
        { id: "v-anna", label: "Anna", languages: ["de", "en"] },
        { id: "v-kai", label: "Kai", languages: ["et"] },
        { id: "v-me", label: "My clone", own: true },
      ],
    });
    expect(seen.map((s) => s.path)).toEqual([
      "/v2/voices?page_size=100",
      "/v2/voices?page_size=100&next_page_token=p2",
    ]);
  });

  it("lists the models that read aloud, Scribe's for recognition, and nothing else", async () => {
    const target = { vendor: "elevenlabs" as const, endpoint, apiKey: ELEVEN_KEY };
    expect(await listAudioModels(caller, { ...target, kind: "speech" })).toEqual({
      models: [
        { id: "eleven_v3", label: "Eleven v3" },
        { id: "eleven_multilingual_v2", label: "Multilingual v2" },
      ],
      listed: true,
    });
    expect((await listAudioModels(caller, { ...target, kind: "transcription" })).models.map((m) => m.id)).toEqual([
      "scribe_v3",
      "scribe_v2",
    ]);
    expect(await listAudioModels(caller, { ...target, kind: "pronunciation" })).toEqual({ models: [], listed: true });
    expect(seen.map((s) => s.path)).toEqual(["/v1/models"]);
  });

  it("is added in the console with its EU address, a voice and no language model, and stored for the portal", async () => {
    const ops = await member(["ai"]);
    expect(
      (
        await ops.post("/api/ai/models/list", { kind: "chat", vendor: "elevenlabs", endpoint, apiKey: ELEVEN_KEY })
      ).json(),
    ).toEqual({ models: [], listed: true });
    expect(
      (await ops.post("/api/ai/models/list", { kind: "speech", vendor: "elevenlabs", endpoint, apiKey: ELEVEN_KEY }))
        .json()
        .models.map((m: { id: string }) => m.id),
    ).toEqual(["eleven_v3", "eleven_multilingual_v2"]);
    expect(
      (await ops.post("/api/ai/voices/list", { vendor: "elevenlabs", endpoint, apiKey: ELEVEN_KEY })).json().voices,
    ).toHaveLength(3);

    const chat = await ops.post("/api/ai/connections", {
      vendor: "elevenlabs",
      endpoint,
      apiKey: ELEVEN_KEY,
      models: { standard: "eleven_v3" },
    });
    expect([chat.statusCode, chat.json().message]).toEqual([
      400,
      expect.stringMatching(/ElevenLabs offers no language models/),
    ]);
    const voiceless = await ops.post("/api/ai/connections", {
      vendor: "elevenlabs",
      endpoint,
      apiKey: ELEVEN_KEY,
      models: { speech: "eleven_v3" },
    });
    expect([voiceless.statusCode, voiceless.json().message]).toEqual([400, expect.stringMatching(/choose the voice/)]);

    seen.length = 0;
    const added = await ops.post("/api/ai/connections", {
      vendor: "elevenlabs",
      endpoint,
      apiKey: ELEVEN_KEY,
      models: { transcription: "scribe_v3", speech: "eleven_v3" },
      voice: "v-anna",
    });
    expect(added.statusCode).toBe(201);
    expect(added.body).not.toContain(ELEVEN_KEY);
    // Recognition is checked by reading the models, speech output by reading one word.
    expect(seen.map((s) => s.path)).toEqual(["/v1/models", "/v1/text-to-speech/v-anna?output_format=mp3_44100_64"]);
    const { id, ai } = added.json();
    expect(ai.connections[0]).toMatchObject({ id, name: "ElevenLabs", vendor: "elevenlabs", endpoint });
    expect(ai.connections[0].models.speech).toMatchObject({ model: "eleven_v3", kind: "speech", voice: "v-anna" });
    expect(await sql`select vendor, endpoint from platform.ai_connections where id = ${id}`).toEqual([
      { vendor: "elevenlabs", endpoint },
    ]);
  });

  it("needs no address: without one, ElevenLabs' usual one is meant", async () => {
    const ops = await member(["ai"]);
    // Without an address the request goes to api.elevenlabs.io, which the test can't reach; that the
    // address isn't asked for is what counts here.
    const listed = await ops.post("/api/ai/models/list", {
      kind: "transcription",
      vendor: "elevenlabs",
      apiKey: ELEVEN_KEY,
    });
    expect(listed.json()).toEqual({ models: [{ id: "scribe_v3" }, { id: "scribe_v2" }], listed: true });
  });
});
