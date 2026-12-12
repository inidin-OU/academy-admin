// The set-up of site-assistant.test.ts: OpenAI, Anthropic and an own server's model lists faked on a local
// server, the console app on the test database with the site's assistant tables, and the helpers (staff, the
// site's key pair, opening a sealed key as the site's docs describe it, the settings the cases send). Its own file
// so the test file holds only the cases (under the 500-line limit). The bindings are live: the test file calls
// useSiteAssistantApp() once at its top, and the hooks fill them before the first case runs.
import {
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  decapsulate,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  type KeyObject,
} from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, expect } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";

/** The one key the fake OpenAI accepts. */
export const OPENAI_KEY = "sk-openai-good-0123456789";
/** The one key the fake own server accepts. */
export const OWN_KEY = "own-server-key-abcdef";
/** The one key the fake Anthropic accepts. */
export const ANTHROPIC_KEY = "sk-ant-good-0123456789";

/** OpenAI, Anthropic and an own server's model lists on a local server, each accepting one key. */
let fake: Server;
/** The fake server's address (set by the beforeAll). */
export let base = "";
let config: ReturnType<typeof loadConfig>;
/** The connection to the test database (set by the beforeAll). */
export let sql: Sql;
/** The app's database handles (set by the beforeAll). */
export let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
let n = 0;

/** Registers the file's hooks: the fake model lists, database, app; the site's assistant tables cleared before each case. */
export function useSiteAssistantApp(): void {
  beforeAll(async () => {
    fake = createServer((req, res) => {
      const json = (status: number, value: unknown) =>
        res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      const path = new URL(req.url!, "http://local").pathname;
      if (path === "/v1/models" && req.headers["x-api-key"] !== undefined)
        return req.headers["x-api-key"] === ANTHROPIC_KEY
          ? json(200, { data: [{ id: "claude-haiku-5-5" }], has_more: false })
          : json(401, { error: { message: "invalid x-api-key" } });
      if (path === "/v1/models")
        return req.headers.authorization === `Bearer ${OPENAI_KEY}`
          ? json(200, { data: [{ id: "gpt-6-luna" }] })
          : json(401, { error: { message: "Incorrect API key provided" } });
      if (path.endsWith("/own/v1/models"))
        return req.headers.authorization === `Bearer ${OWN_KEY}`
          ? json(200, { data: [{ id: "Qwen/Qwen3-32B" }] })
          : json(401, { error: { message: "no" } });
      json(404, {});
    });
    await new Promise<void>((done) => fake.listen(0, "127.0.0.1", done));
    base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
    config = {
      ...loadConfig(),
      logLevel: "silent" as const,
      ai: { anthropicUrl: base, openaiUrl: base, mistralUrl: base, geminiUrl: base, deeplUrl: base },
    };
    ({ db, sql, end } = connect(config));
    await migrate(db.admin);
    app = await buildApp(config, db);
  });
  afterAll(async () => {
    await clear();
    await app.close();
    await end();
    await new Promise((done) => fake.close(done));
  });
  beforeEach(clear);
}

async function clear() {
  await sql`delete from site.assistant_settings`;
  await sql`delete from site.assistant_connections`;
  await sql`delete from site.assistant_seal_key`;
}

/** A signed-in staff member with the given roles (two-step done) and request helpers carrying its cookie. */
export async function member(roles: Role[]) {
  const email = `sa${++n}-${Date.now()}@example.test`;
  const name = `Member ${n}`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, name, roles);
  const origin = config.origin;
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  const [staff] = await db.admin<{ id: string }[]>`select id from admin.staff where email = ${email}`;
  return {
    id: staff!.id,
    name,
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    put: (url: string, payload: object) => app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
    del: (url: string) => app.inject({ method: "DELETE", url, headers: { cookie, origin } }),
  };
}

/** The site's private keys: X25519, and ML-KEM-768 when the site's deploy made it (migration 0016). */
export interface SiteKeys {
  x25519: KeyObject;
  kem: KeyObject | null;
}

/**
 * The site's key pairs, the public halves in site.assistant_seal_key as the site's deploy writes them: the
 * post-quantum hybrid (X25519 and ML-KEM-768) unless hybrid is false (a site before its migration 0016).
 */
export async function siteKey(hybrid = true): Promise<SiteKeys> {
  const pair = generateKeyPairSync("x25519");
  const x = pair.publicKey.export({ format: "jwk" }).x as string;
  const kemPair = hybrid ? generateKeyPairSync("ml-kem-768") : null;
  const kem = kemPair ? kemPair.publicKey.export({ format: "raw-public" }).toString("base64url") : null;
  const raw = Buffer.concat([Buffer.from(x, "base64url"), Buffer.from(kem ?? "", "base64url")]);
  const fingerprint = createHash("sha256").update(raw).digest("hex").slice(0, 16);
  await sql`insert into site.assistant_seal_key (id, public_key, kem_public_key, fingerprint)
            values (1, ${x}, ${kem}, ${fingerprint})`;
  return { x25519: pair.privateKey, kem: kemPair?.privateKey ?? null };
}

/**
 * Opens a sealed key as the site's docs/assistant.md ("A sealed key") describes it, written from the text, not
 * from the console's code: X25519 of the site's private key and the sealed epk; for v2 also ML-KEM-768
 * decapsulation of the sealed ciphertext, HKDF-SHA256 over the ML-KEM secret ‖ the X25519 secret with salt
 * epk ‖ site public key ‖ ciphertext; for v1 HKDF-SHA256 over the X25519 secret with salt epk ‖ site public
 * key; then AES-256-GCM with `<name>\n<vendor>\n<url>` as AAD.
 */
export function openSealed(keys: SiteKeys, sealed: string, name: string, vendor: string, url: string | null): string {
  const parts = sealed.split(".");
  const v2 = parts[0] === "v2";
  expect(parts[0]).toBe(keys.kem ? "v2" : "v1");
  expect(parts).toHaveLength(v2 ? 6 : 5);
  const [epk, ct, iv, tag, body] = (v2 ? parts.slice(1) : [parts[1], "", ...parts.slice(2)]) as string[];
  const epkRaw = Buffer.from(epk!, "base64url");
  expect(epkRaw).toHaveLength(32);
  const siteRaw = Buffer.from(createPublicKey(keys.x25519).export({ format: "jwk" }).x as string, "base64url");
  const theirs = createPublicKey({ key: { kty: "OKP", crv: "X25519", x: epk! }, format: "jwk" });
  const ecdh = diffieHellman({
    privateKey: createPrivateKey(keys.x25519.export({ format: "pem", type: "pkcs8" })),
    publicKey: theirs,
  });
  const ctRaw = Buffer.from(ct!, "base64url");
  if (v2) expect(ctRaw).toHaveLength(1088);
  const secret = v2 ? Buffer.concat([decapsulate(keys.kem!, ctRaw), ecdh]) : ecdh;
  const salt = Buffer.concat([epkRaw, siteRaw, ctRaw]);
  const info = Buffer.from(`Academy-site assistant key ${v2 ? "v2" : "v1"}`, "utf8");
  const aes = Buffer.from(hkdfSync("sha256", secret, salt, info, 32));
  const ivRaw = Buffer.from(iv!, "base64url");
  expect(ivRaw).toHaveLength(12);
  const d = createDecipheriv("aes-256-gcm", aes, ivRaw);
  d.setAAD(Buffer.from([name, vendor, url ?? ""].join("\n"), "utf8"));
  d.setAuthTag(Buffer.from(tag!, "base64url"));
  return Buffer.concat([d.update(Buffer.from(body!, "base64url")), d.final()]).toString("utf8");
}

/** The sealed key of the site's connection with that name, or null. */
export const sealedOf = async (name: string) =>
  (await sql<{ keySealed: string | null }[]>`select key_sealed from site.assistant_connections where name = ${name}`)[0]
    ?.keySealed ?? null;
/** The console's audit rows of that staff member. */
export const audit = (staffId: string) => db.admin<{ action: string; detail: Record<string, unknown> }[]>`
  select action, detail from admin.audit where staff_id = ${staffId} and action like 'site_assistant.%' order by at, id`;

/** The chat task as the cases set it. */
export const chat = {
  connection: "openai",
  model: "gpt-6-luna",
  reasoning: "low",
  price: { in: 0.1, out: 0.5, cacheRead: 0.01 },
};
/** The transcription task as the cases set it. */
export const transcription = { connection: "openai", model: "gpt-transcribe", price: { minute: 0.0045 } };
/** The speech task as the cases set it. */
export const speech = {
  connection: "openai",
  model: "gpt-realtime-2.1-mini",
  voice: "marin",
  price: { in: 0.6, out: 20 },
};
/** The realtime transcription task as the cases set it. */
export const realtime = { connection: "openai", model: "gpt-live-transcribe", price: { minute: 0.017 } };
/** The assistant's settings with these tasks (on, no voice, 5 € a day), plus more fields. */
export const settings = (tasks: Record<string, unknown>, more: object = {}) => ({
  enabled: true,
  voice: false,
  dailyBudgetCents: 500,
  tasks,
  ...more,
});
