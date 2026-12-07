// The set-up of ai.test.ts: OpenAI, Anthropic and DeepL faked on a local server, the console app with and
// without the portal's master key on the test database, the AI tables emptied before each case, and the helpers
// (staff, the portal's view of the served models, an organisation with its own provider). Its own file so the
// test file holds only the cases (under the 500-line limit). The bindings are live: the test file calls
// useAiApp() once at its top, and the hooks fill them before the first case runs.
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { connect } from "./db.js";
import { openSecret } from "../src/org-audit.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

/** The console key the app seals with; the cases open and seal rows with it. */
export const consoleKey = Buffer.alloc(32, 9);
let config: ReturnType<typeof loadConfig>;
/** The connection to the test database (set by the beforeAll). */
export let sql: Sql;
/** The app's database handles (set by the beforeAll). */
export let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
/** The same console without the portal's master key (set by the beforeAll). */
let keyless: FastifyInstance;
let n = 0;

/** The one key the fake OpenAI accepts. */
export const OPENAI_KEY = "sk-openai-good-0123456789";
/** The one key the fake Anthropic accepts. */
export const ANTHROPIC_KEY = "sk-ant-good-0123456789";
/** The one key the fake DeepL accepts. */
export const DEEPL_KEY = "deepl-good-0123456789:fx";

/**
 * OpenAI, Anthropic and DeepL on a local server, as their APIs answer: one key each that they
 * accept. The model "leaky" fails with the key in its message; /moved answers with a redirect.
 */
export let fake: Server;
/** Every request the fake server got, in order (method, path, headers, body). */
export const asked: { method: string; path: string; headers: IncomingHttpHeaders; body: string }[] = [];

/** Registers the file's hooks: fake providers, database, both apps; the AI tables emptied before each case. */
export function useAiApp(): void {
  beforeAll(async () => {
    fake = createServer((req, res) => {
      let body = "";
      req.on("data", (c: Buffer) => (body += c.toString("latin1")));
      req.on("end", () => {
        const url = new URL(req.url!, "http://local");
        asked.push({ method: req.method!, path: url.pathname, headers: req.headers, body });
        const json = (status: number, value: unknown) =>
          res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
        const bearerOk = req.headers.authorization === `Bearer ${OPENAI_KEY}`;
        if (url.pathname.startsWith("/moved"))
          return res.writeHead(307, { location: "http://127.0.0.1:1/elsewhere" }).end();
        if (url.pathname === "/v1/messages") {
          return req.headers["x-api-key"] === ANTHROPIC_KEY
            ? json(200, { id: "msg", content: [] })
            : json(401, { type: "error", error: { message: "invalid x-api-key" } });
        }
        if (url.pathname === "/v1/models") {
          if (req.headers["x-api-key"] === ANTHROPIC_KEY)
            return json(200, {
              data: [{ id: "claude-opus-5-5", display_name: "Claude Opus 5.5", created_at: "2026-08-01T00:00:00Z" }],
              has_more: false,
            });
          if (!bearerOk) return json(401, { error: { message: "bad key" } });
          return json(200, {
            data: [
              { id: "gpt-5", created: 1_780_000_000 },
              { id: "gpt-4.1", created: 1_700_000_000 },
              { id: "text-embedding-3-small" },
              { id: "whisper-1" },
              { id: "tts-1" },
              { id: "gpt-realtime" },
            ],
          });
        }
        if (!bearerOk && url.pathname.startsWith("/v1/"))
          return json(401, { error: { message: "Incorrect API key provided" } });
        if (url.pathname === "/v1/chat/completions") {
          const model = (JSON.parse(body) as { model: string }).model;
          if (model === "leaky") return json(500, { error: { message: `overloaded for ${OPENAI_KEY}` } });
          return json(200, { choices: [{ message: { content: "pong" } }] });
        }
        if (url.pathname === "/v1/embeddings") return json(200, { data: [{ embedding: [0.1, 0.2, 0.3] }] });
        if (url.pathname === "/v1/audio/transcriptions") return json(200, { text: "", segments: [] });
        if (url.pathname === "/v1/audio/speech")
          return res.writeHead(200, { "content-type": "audio/mpeg" }).end(Buffer.from("ID3audio"));
        if (url.pathname === "/v2/usage")
          return req.headers.authorization === `DeepL-Auth-Key ${DEEPL_KEY}`
            ? json(200, { character_count: 0, character_limit: 500000 })
            : json(403, { message: "Forbidden" });
        json(404, {});
      });
    });
    await new Promise<void>((done) => fake.listen(0, "127.0.0.1", done));
    const base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
    config = {
      ...loadConfig(),
      logLevel: "silent" as const,
      consoleKey,
      ai: { anthropicUrl: base, openaiUrl: base, mistralUrl: base, geminiUrl: base, deeplUrl: base },
    };
    ({ db, sql, end } = connect(config));
    await migrate(db.admin);
    // The core schema comes without the portal's seed rows; organisations need their kind.
    await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
    app = await buildApp(config, db);
    keyless = await buildApp({ ...config, consoleKey: null }, db);
  });
  afterAll(async () => {
    await app.close();
    await keyless.close();
    await end();
    await new Promise((done) => fake.close(done));
  });
  beforeEach(async () => {
    await sql`delete from platform.ai_connections`;
    await sql`delete from platform.ai_scope_settings`;
    await sql`delete from platform.ai_task_efforts`;
    await sql`delete from platform_deepl`;
    asked.length = 0;
  });
}

/** A signed-in staff member with the given roles (two-step done) and request helpers carrying its cookie. */
export async function member(roles: Role[]) {
  const email = `ai${++n}-${Date.now()}@example.test`;
  const origin = config.origin;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  const on = (to: FastifyInstance) => {
    const send =
      (method: "POST" | "PUT" | "PATCH" | "DELETE") =>
      (url: string, payload: object = {}) =>
        to.inject({ method, url, payload, headers: { cookie, origin } });
    return {
      get: (url: string) => to.inject({ method: "GET", url, headers: { cookie } }),
      post: send("POST"),
      put: send("PUT"),
      patch: send("PATCH"),
      del: send("DELETE"),
    };
  };
  return { ...on(app), keyless: on(keyless) };
}

/** The portal's loadChains query for the platform, and its modelFor: what it serves a task with. */
export async function portalServes(purpose: string, role: string) {
  const rows = await sql<
    { purpose: string; connectionId: string; vendor: string; apiKey: string | null; endpoint: string | null }[]
  >`
    select r.purpose, c.id as connection_id, c.vendor, c.api_key, c.endpoint
    from platform.ai_task_routes r join platform.ai_connections c on c.id = r.connection_id
    where r.tenant_id is null order by r.purpose, r.position`;
  const first = rows.find((r) => r.purpose === purpose);
  if (!first) return null;
  const [m] = await sql<
    { model: string; kind: string }[]
  >`select model, kind from platform.ai_models where connection_id = ${first.connectionId} and role = ${role}`;
  // The portal's AiKeys.open for the platform: base64 of the sealed bytes, opened with the console's key.
  return {
    vendor: first.vendor,
    key: first.apiKey ? openSecret(consoleKey, Buffer.from(first.apiKey, "base64")) : null,
    model: m?.model,
    kind: m?.kind,
  };
}

/** An organisation with its own OpenAI connection, a chat model and a route for chat.default. */
export async function organisationWithProvider() {
  const [t] = await sql<
    { id: string }[]
  >`insert into tenants (slug, name) values (${`ai-${++n}-${Date.now()}`}, 'AI org') returning id`;
  const [c] = await sql<{ id: string }[]>`
    insert into ai_connections (tenant_id, name, vendor, api_key, key_hint, checked_at) values (${t!.id}, 'Their OpenAI', 'openai', 'their-sealed-key', 'sk-the…1234', now()) returning id`;
  await sql`insert into ai_models (connection_id, tenant_id, kind, role, model) values (${c!.id}, ${t!.id}, 'chat', 'standard', 'gpt-5')`;
  await sql`insert into ai_task_routes (tenant_id, purpose, position, connection_id) values (${t!.id}, 'chat.default', 0, ${c!.id})`;
  return { tenant: t!.id, connection: c!.id };
}
