// Exercises the price sync of the platform's models (portal ADR 0421) with in-process HTTP requests.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { syncPrices } from "../src/price-sync.js";
import { connect } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

let config: ReturnType<typeof loadConfig>;
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
let lists: Server;
let n = 0;
/** What the lists answer; a test changes them. */
let openrouter: unknown;
let litellm: unknown;
let ecbDown = false;
/** The lists' addresses asked for, in order. */
const asked: string[] = [];
/** While set, the first list answers only once this opens: a run that is still under way. */
let listGate: Promise<void> | null = null;

const ECB = `<gesmes:Envelope><Cube><Cube time='2026-11-17'><Cube currency='USD' rate='1.2500'/></Cube></Cube></gesmes:Envelope>`;

beforeAll(async () => {
  lists = createServer((req, res) => {
    asked.push(req.url ?? "");
    if (listGate && req.url === "/openrouter") {
      void listGate.then(() =>
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(openrouter)),
      );
      return;
    }
    const json = (v: unknown) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(v));
    if (req.url === "/openrouter") return json(openrouter);
    if (req.url === "/litellm") return json(litellm);
    if (req.url === "/ecb")
      return ecbDown ? res.writeHead(503).end() : res.writeHead(200, { "content-type": "application/xml" }).end(ECB);
    res.writeHead(404).end();
  });
  await new Promise<void>((done) => lists.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(lists.address() as AddressInfo).port}`;
  config = {
    ...loadConfig(),
    logLevel: "silent" as const,
    prices: { openrouter: `${base}/openrouter`, litellm: `${base}/litellm`, ecb: `${base}/ecb` },
  };
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
});
afterAll(async () => {
  await sql`delete from platform.ai_connections`;
  await app.close();
  await end();
  await new Promise((done) => lists.close(done));
});

async function member(roles: Role[]) {
  const email = `prices${++n}-${Date.now()}@example.test`;
  const origin = config.origin;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  const send =
    (method: "POST" | "PUT") =>
    (url: string, payload: object = {}) =>
      app.inject({ method, url, payload, headers: { cookie, origin } });
  return {
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    post: send("POST"),
    put: send("PUT"),
  };
}

/** A platform provider with models, prices as given (null: none), stored as the console stores it. */
async function provider(
  vendor: string,
  models: { role: string; model: string; input: number | null; output: number | null }[],
) {
  const [c] = await sql<
    { id: string }[]
  >`insert into platform.ai_connections (tenant_id, name, vendor, checked_at) values (null, ${`${vendor} ${++n}`}, ${vendor}, now()) returning id`;
  const ids: string[] = [];
  for (const m of models) {
    const [row] = await sql<
      { id: string }[]
    >`insert into platform.ai_models (connection_id, tenant_id, kind, role, model, input_price, output_price) values (${c!.id}, null, 'chat', ${m.role}, ${m.model}, ${m.input}, ${m.output}) returning id`;
    ids.push(row!.id);
  }
  return ids;
}
const priceOf = async (id: string) =>
  (
    await sql<
      { inputPrice: string | null; outputPrice: string | null; cacheReadPrice: string | null }[]
    >`select input_price, output_price, cache_read_price from platform.ai_models where id = ${id}`
  )[0]!;

describe("the price sync of the platform's models (portal ADR 0421)", () => {
  it("sets agreed list prices where there are none, keeps a person's, and flags what waits for a person", async () => {
    await sql`delete from platform.ai_connections`;
    // Dollars at 1.25 a euro: $5 → 4 €.
    openrouter = {
      data: [
        {
          id: "anthropic/claude-opus-4.5",
          pricing: {
            prompt: "0.000005",
            completion: "0.000025",
            input_cache_read: "0.0000005",
            input_cache_write: "0.00000625",
          },
        },
        { id: "anthropic/claude-sonnet-4.5", pricing: { prompt: "0.000003", completion: "0.000015" } },
        { id: "openai/gpt-4.1", pricing: { prompt: "0.000002", completion: "0.000008" } },
        { id: "mistralai/mistral-large-2411", pricing: { prompt: "0.000002", completion: "0.000006" } },
      ],
    };
    litellm = {
      "claude-opus-4-5-20251101": {
        litellm_provider: "anthropic",
        mode: "chat",
        input_cost_per_token: 5e-6,
        output_cost_per_token: 2.5e-5,
        cache_read_input_token_cost: 5e-7,
        cache_creation_input_token_cost: 6.25e-6,
      },
      "claude-sonnet-4-5": {
        litellm_provider: "anthropic",
        mode: "chat",
        input_cost_per_token: 3e-6,
        output_cost_per_token: 1.5e-5,
      },
      "gpt-4.1": { litellm_provider: "openai", mode: "chat", input_cost_per_token: 2e-6, output_cost_per_token: 8e-6 },
      "mistral/mistral-large-2411": {
        litellm_provider: "mistral",
        mode: "chat",
        input_cost_per_token: 3e-6,
        output_cost_per_token: 6e-6,
      },
    };
    const [opus, sonnet] = await provider("anthropic", [
      { role: "reasoning", model: "claude-opus-4-5-20251101", input: null, output: null },
      // A known mistake: cache prices entered as the model's own.
      { role: "standard", model: "claude-sonnet-4-5", input: 0.24, output: 1.2 },
    ]);
    const [gpt] = await provider("openai", [{ role: "standard", model: "gpt-4.1", input: 1.5, output: 6 }]);
    const [mistral, unknown] = await provider("mistral", [
      { role: "standard", model: "mistral-large-2411", input: null, output: null },
      { role: "fast", model: "mistral-tiny-9", input: null, output: null },
    ]);

    const ai = await member(["ai"]);
    const auditor = await member(["auditor"]);
    expect((await auditor.post("/api/ai/prices/sync")).statusCode).toBe(403);
    // Public installations leave automatic price updates off; this test opts in.
    expect((await ai.put("/api/ai/prices/settings", { autoApply: true, tolerance: 0.05 })).statusCode).toBe(200);
    const synced = (await ai.post("/api/ai/prices/sync")).json().prices;
    expect(synced.run).toMatchObject({
      usdPerEur: 1.25,
      rateDate: "2026-11-17",
      error: null,
      counts: { models: 5, found: 4, applied: 1, below_list: 1, manual: 1, differs: 1, not_found: 1 },
    });
    expect(synced.models[opus!]).toMatchObject({
      status: "applied",
      confident: { input: 4, output: 20, cacheRead: 0.4, cacheWrite: 5 },
    });
    expect(await priceOf(opus!)).toEqual({ inputPrice: "4.0000", outputPrice: "20.0000", cacheReadPrice: "0.4000" });
    expect(synced.models[sonnet!]).toMatchObject({ status: "below_list", confident: { input: 2.4, output: 12 } });
    expect(await priceOf(sonnet!)).toMatchObject({ inputPrice: "0.2400" });
    expect(synced.models[gpt!].status).toBe("manual");
    expect(synced.models[mistral!]).toMatchObject({
      status: "differs",
      sources: { openrouter: { input: 1.6 }, litellm: { input: 2.4 } },
    });
    expect(synced.models[unknown!].status).toBe("not_found");
    const [log] = await db.admin<
      { staffId: string | null; detail: { model?: string } }[]
    >`select staff_id, detail from admin.audit where action = 'ai.price_synced' order by at desc limit 1`;
    expect(log).toMatchObject({ staffId: null, detail: { model: "claude-opus-4-5-20251101" } });

    // A person takes the list price, or one list's where they differ.
    expect((await ai.post(`/api/ai/prices/${sonnet}/apply`, {})).json().prices.models[sonnet!].status).toBe("applied");
    expect(await priceOf(sonnet!)).toMatchObject({ inputPrice: "2.4000", outputPrice: "12.0000" });
    expect((await ai.post(`/api/ai/prices/${mistral}/apply`, {})).statusCode).toBe(404);
    expect((await ai.post(`/api/ai/prices/${mistral}/apply`, { source: "litellm" })).statusCode).toBe(200);
    expect(await priceOf(mistral!)).toMatchObject({ inputPrice: "2.4000" });
    const [approved] = await db.admin<
      { detail: { source?: string } }[]
    >`select detail from admin.audit where action = 'ai.price_applied' order by at desc limit 1`;
    expect(approved!.detail.source).toBe("litellm");

    // The lists change: what the sync set follows them, but a fall by more than half waits; a person's stays.
    openrouter = {
      data: [
        { id: "anthropic/claude-opus-4.5", pricing: { prompt: "0.000001", completion: "0.000005" } },
        { id: "openai/gpt-4.1", pricing: { prompt: "0.000002", completion: "0.000008" } },
      ],
    };
    litellm = {
      "claude-opus-4-5": {
        litellm_provider: "anthropic",
        mode: "chat",
        input_cost_per_token: 1e-6,
        output_cost_per_token: 5e-6,
      },
      "gpt-4.1": { litellm_provider: "openai", mode: "chat", input_cost_per_token: 2e-6, output_cost_per_token: 8e-6 },
    };
    const again = (await ai.post("/api/ai/prices/sync")).json().prices;
    expect(again.models[opus!].status).toBe("pending");
    expect(await priceOf(opus!)).toMatchObject({ inputPrice: "4.0000" });
    expect(again.models[gpt!].status).toBe("manual");

    // Automatic setting off: an empty model's agreed price waits too.
    expect((await auditor.put("/api/ai/prices/settings", { autoApply: false })).statusCode).toBe(403);
    expect(
      (await ai.put("/api/ai/prices/settings", { autoApply: false, tolerance: 0.1 })).json().prices.settings,
    ).toEqual({ autoApply: false, tolerance: 0.1 });
    await sql`update platform.ai_models set input_price = null, output_price = null where id = ${gpt!}`;
    expect((await ai.post("/api/ai/prices/sync")).json().prices.models[gpt!].status).toBe("pending");
    await ai.put("/api/ai/prices/settings", { autoApply: true, tolerance: 0.05 });
    expect((await auditor.get("/api/ai/prices")).statusCode).toBe(200);
  }, 60_000);

  it("runs once at a time, and says when the rate can't be read", async () => {
    const audit = async () => {};
    const ai = await member(["ai"]);
    // A run under way (the daily one): neither another daily run nor "Sync now" starts beside it.
    await db.admin`update admin.ai_price_sync set started_at = now(), finished_at = now() - interval '1 minute' where id`;
    expect((await syncPrices(db, { urls: config.ai, production: false }, config.prices, audit)).ran).toBe(false);
    const forced = await syncPrices(db, { urls: config.ai, production: false }, config.prices, audit, { force: true });
    expect(forced).toMatchObject({ ran: false, running: { since: expect.any(String) } });
    asked.length = 0;
    const busy = await ai.post("/api/ai/prices/sync");
    expect([busy.statusCode, busy.json().error]).toEqual([409, "price_sync_running"]);
    expect(busy.json().message).toMatch(/is running since/);
    expect(asked).toEqual([]);
    // Two people at once, while the lists take their time: one runs, the other hears that it does.
    await db.admin`update admin.ai_price_sync set started_at = now() - interval '2 minutes', finished_at = now() - interval '1 minute' where id`;
    // The lists answer once the other click has its answer (at most 20 s): no race with the machine's load.
    let open = () => {};
    listGate = new Promise<void>((r) => {
      open = r;
      setTimeout(r, 20_000).unref();
    });
    const sync = () => ai.post("/api/ai/prices/sync").then((r) => (r.statusCode === 409 && open(), r));
    const both = await Promise.all([sync(), sync()]);
    listGate = null;
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    // Finished a moment ago: the daily run still waits its half hour, "Sync now" goes.
    await db.admin`update admin.ai_price_sync set started_at = now() - interval '2 minutes', finished_at = now() - interval '1 minute' where id`;
    expect((await syncPrices(db, { urls: config.ai, production: false }, config.prices, audit)).ran).toBe(false);
    expect((await ai.post("/api/ai/prices/sync")).statusCode).toBe(200);
    // A run whose process died counts as running for half an hour only.
    await db.admin`update admin.ai_price_sync set started_at = now() - interval '31 minutes', finished_at = now() - interval '1 day' where id`;
    expect((await ai.post("/api/ai/prices/sync")).statusCode).toBe(200);
    ecbDown = true;
    const failed = await ai.post("/api/ai/prices/sync");
    expect([failed.statusCode, failed.json().error]).toEqual([502, "price_sync_failed"]);
    expect((await ai.get("/api/ai/prices")).json().prices.run.error).toMatch(/503/);
    ecbDown = false;
  }, 60_000);

  it("keeps the vendors' models from the same file for the website assistant's lists (migration 0028)", async () => {
    openrouter = { data: [] };
    litellm = {
      "claude-sonnet-5-5": {
        litellm_provider: "anthropic",
        mode: "chat",
        input_cost_per_token: 2e-6,
        output_cost_per_token: 1e-5,
        supports_reasoning: true,
      },
      "mistral/voxtral-mini-tts-3": {
        litellm_provider: "mistral",
        mode: "audio_speech",
        input_cost_per_character: 1.3e-5,
      },
      "gpt-live-transcribe": {
        litellm_provider: "openai",
        mode: "audio_transcription",
        input_cost_per_second: 0.000283333333333,
        supported_endpoints: ["/v1/realtime/transcription_sessions"],
      },
    };
    const ai = await member(["ai"]);
    expect((await ai.post("/api/ai/prices/sync")).statusCode).toBe(200);
    const listed = (await ai.get("/api/site-assistant/models")).json();
    expect(listed.checkedAt).toEqual(expect.any(String));
    expect(listed.offers).toEqual({
      chat: { anthropic: [{ model: "claude-sonnet-5-5", price: { in: 1.6, out: 8 }, reasoning: true }] },
      transcription: {},
      speech: { mistral: [{ model: "voxtral-mini-tts-3", price: { millionChars: 10.4 } }] },
      realtime: { openai: [{ model: "gpt-live-transcribe", price: { minute: 0.0136 } }] },
    });
    // A file that changed its form keeps the last list.
    litellm = "not a price file";
    expect((await ai.post("/api/ai/prices/sync")).statusCode).toBe(200);
    expect((await ai.get("/api/site-assistant/models")).json().offers.chat.anthropic).toHaveLength(1);
    expect((await app.inject({ method: "GET", url: "/api/site-assistant/models" })).statusCode).toBe(401);
  }, 30_000);
});
