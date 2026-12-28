// Exercises the console without a portal with in-process HTTP requests.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { Auth } from "../src/auth.js";
import { loadConfig, type Config } from "../src/config.js";
import { createDb, endDb, migrate, platformGrants, portalState, type Db } from "../src/db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

/*
 * The console installed first and alone (the portal's ADR 0449): a database with no portal in it, the
 * console's roles and schemas from deploy/database-role*.sql, its migrations and the rights on
 * `platform`. The platform is set up from here: settings and the beta mode, mail, prices, legal texts,
 * operator data, providers, the team, beta codes, maintenance and lab nodes. Areas that show the
 * portal's data say the portal isn't there yet, they don't fail.
 */
const superuser = new URL(process.env.TEST_SUPERUSER_URL!);
const name = `${superuser.pathname.slice(1)}_alone`;
const at = (url: string) => {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.href;
};
let config: Config;
let db: Db;
let app: FastifyInstance;
/** Stripe's and DeepL's APIs as far as the console asks them when it saves a key: one key each that they accept. */
let fake: Server;
const STRIPE_KEY = "sk_test_alone0123456789abcdef";
const WHSEC = "whsec_alone0123456789abcdef";
const DEEPL_KEY = "alone-deepl-key-0123456789:fx";

beforeAll(async () => {
  fake = createServer((req, res) => {
    const json = (status: number, value: unknown) =>
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
    const bearer = String(req.headers.authorization ?? "");
    if (req.url === "/v1/account")
      return bearer === `Bearer ${STRIPE_KEY}`
        ? json(200, { id: "acct_alone", settings: { dashboard: { display_name: "Alone Ltd" } } })
        : json(401, { error: { message: "Invalid API Key" } });
    // An own OpenAI-compatible server for the platform's AI: it answers the one tiny request a set-up is checked with.
    if (req.url === "/v1/chat/completions") return json(200, { choices: [{ message: { content: "pong" } }] });
    if (req.url === "/v2/usage")
      return bearer === `DeepL-Auth-Key ${DEEPL_KEY}` ? json(200, { character_count: 0 }) : json(403, {});
    json(404, {});
  });
  await new Promise<void>((done) => fake.listen(0, "127.0.0.1", done));
  const role = new URL(process.env.DATABASE_URL!);
  const core = new URL(process.env.CORE_DATABASE_URL!);
  const server = postgres({
    host: superuser.hostname,
    port: Number(superuser.port || 5432),
    username: decodeURIComponent(superuser.username),
    password: decodeURIComponent(superuser.password),
    database: "postgres",
    max: 1,
    onnotice: () => {},
  });
  await server.unsafe(`drop database if exists "${name}" with (force)`);
  await server.unsafe(`create database "${name}"`);
  await server.end();
  const su = postgres(at(superuser.href), { max: 1, onnotice: () => {} });
  const fill = (text: string) =>
    text
      .replaceAll("{{role}}", decodeURIComponent(role.username))
      .replaceAll("{{password}}", decodeURIComponent(role.password))
      .replaceAll("{{core_role}}", decodeURIComponent(core.username))
      .replaceAll("{{core_password}}", decodeURIComponent(core.password))
      .replaceAll("{{database}}", name)
      // The portal's role isn't there: it comes later.
      .replaceAll("{{owner}}", "academy_portal_not_yet");
  for (const file of ["database-role.sql", "database-role-split.sql", "db/platform-move.sql"]) {
    await su.unsafe(fill(await readFile(fileURLToPath(new URL(`../../../deploy/${file}`, import.meta.url)), "utf8")));
  }
  await su.end();
  const base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  const loaded = loadConfig({ ...process.env, DATABASE_URL: at(role.href), CORE_DATABASE_URL: at(core.href) });
  config = {
    ...loaded,
    logLevel: "silent" as const,
    consoleKey: Buffer.alloc(32, 9),
    payments: { ...loaded.payments, stripeUrl: base },
    ai: { ...loaded.ai, deeplUrl: base },
  };
  db = createDb(config);
  await migrate(db.admin);
  await platformGrants(db.admin, decodeURIComponent(core.username));
  app = await buildApp(config, db);
});
afterAll(async () => {
  await new Promise((done) => (fake ? fake.close(done) : done(null)));
  await app?.close();
  if (db) await endDb(db);
  const server = postgres({
    host: superuser.hostname,
    port: Number(superuser.port || 5432),
    username: decodeURIComponent(superuser.username),
    password: decodeURIComponent(superuser.password),
    database: "postgres",
    max: 1,
    onnotice: () => {},
  });
  await server.unsafe(`drop database if exists "${name}" with (force)`);
  await server.end();
});

async function admin() {
  const email = `alone-${Date.now()}@example.test`;
  const origin = config.origin;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, "Alone", ["admin"]);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    post: (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
    put: (url: string, payload: object) => app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
  };
}

describe("the console without a portal", () => {
  it("finds no portal and has the operator's tables in its own schema, with beta mode off until configured", async () => {
    expect(await portalState(db.core, config.coreSchemaMin)).toBe("missing");
    const [t] = await db.core<{ n: number }[]>`select count(*)::int as n from pg_tables where schemaname = 'platform'`;
    // The 20 moved from the portal (ADR 0449; migration 0012's lab_image_mirror and 0030's lab_base_images came
    // and went again with 0031 and 0034) and
    // ticket_assignments (migration 0013, the portal's ADR 0450), mail_settings (migration 0014, ADR 0002);
    // mail_senders came and platform_mail_relay went (migration 0015, ADR 0003); the ticket system's six
    // tables and its mail outbox (migration 0016, ADR 0004); wave 2a's 28 (migration 0017, the portal's
    // ADR 0459); mail_answers_state came and mail_server_state went (migration 0019, ADR 0006); wave 2b's four,
    // vouchers, restore checks, scanner alerts (migration 0021, ADR 0463); wave 3's nine, the platform's AI and
    // knowledge providers (migration 0022, ADR 0467); service_state, what the portal's API reports of its malware
    // scanner (migration 0023, ADR 0008); the live relay's nodes (migration 0024) and the RTC targets (migration 0026,
    // ADR 0010); platform_oauth_apps, the platform's sign-in apps (migration 0027); the lab images' four tables
    // (migration 0032, the portal's ADR 0493); the environments' catalogue and its templates (migration 0033); the
    // inventory of servers and lab images (migration 0036, ADR 0012); the lab image versions nodes keep for running
    // courses (migration 0038, ADR 0014); the AI chains' total outages (migration 0041, the portal's ADR 0547) and
    // their alarm (migration 0042, ADR 0023); the lab images' security builds (migration 0046, ADR 0028);
    // the platform's errors and events (migration 0054, ADR 0049: kinds, samples and organisations); the mail log
    // (migration 0055, ADR 0050).
    expect(t!.n).toBe(91);
    // None of the operator's tables is left in the portal's schema (which isn't there).
    const [left] = await db.core<{ n: number }[]>`select count(*)::int as n from pg_tables where schemaname = 'public'`;
    expect(left!.n).toBe(0);
    // The sandbox's column on lab_nodes comes at the start (db.ts platformColumns); the provisioning's are gone (migration 0034).
    const cols = await db.core<{ name: string }[]>`
      select column_name as name from information_schema.columns where table_schema = 'platform' and table_name = 'lab_nodes'
        and (column_name = 'sandbox' or column_name like 'provision%')`;
    expect(cols.map((c) => c.name)).toEqual(["sandbox"]);
    const [beta] = await db.core<{ value: unknown }[]>`select value from platform_settings where key = 'betaMode'`;
    expect(beta!.value).toBe(false);
    const plans = await db.core<{ key: string }[]>`select key from pricing_plans order by position`;
    expect(plans.map((p) => p.key)).toEqual(["free", "pro", "business", "enterprise"]);
  });

  it("sets the platform up: settings, mail, prices, legal texts, operator, providers, team, beta codes, maintenance, lab nodes", async () => {
    const a = await admin();
    for (const url of [
      "/api/settings",
      "/api/mail",
      "/api/pricing",
      "/api/legal",
      "/api/operator",
      "/api/providers",
      "/api/team",
      "/api/beta-codes",
      "/api/maintenance",
      "/api/maintenance/current",
      "/api/lab/joins",
      "/api/lab/nodes",
      "/api/lab/images",
    ]) {
      const r = await a.get(url);
      expect(r.statusCode, `${url}: ${r.body}`).toBe(200);
    }
    const settings = (await a.get("/api/settings")).json().settings;
    expect((await a.put("/api/settings", { ...settings, betaMode: false })).statusCode).toBe(200);
    expect((await a.get("/api/settings")).json().settings.betaMode).toBe(false);
    const codes = await a.post("/api/beta-codes", { count: 2 });
    expect(codes.statusCode, codes.body).toBe(201);
    const starts = new Date(Date.now() + 3 * 86_400_000);
    const window = await a.post("/api/maintenance", {
      startsAt: starts.toISOString(),
      plannedEndAt: new Date(starts.getTime() + 3_600_000).toISOString(),
      reason: "Database upgrade",
    });
    expect(window.statusCode, window.body).toBe(201);
  });

  it("saves a Stripe key, a DeepL key, a Slack app, a proxy and the mascot with no portal, in platform", async () => {
    const a = await admin();
    // Stripe: the key is asked from Stripe, then kept sealed.
    const stripe = await a.put("/api/finance/stripe", {
      secretKey: STRIPE_KEY,
      webhookSecret: WHSEC,
      automaticTax: false,
      invoices: false,
    });
    expect(stripe.statusCode, stripe.body).toBe(200);
    expect(stripe.body).not.toContain(STRIPE_KEY);
    const [s] = await db.core<
      { accountId: string; secretKey: Buffer }[]
    >`select account_id, secret_key from platform.platform_stripe`;
    expect(s!.accountId).toBe("acct_alone");
    expect(s!.secretKey.includes(Buffer.from(STRIPE_KEY))).toBe(false);
    expect((await a.get("/api/finance/stripe")).statusCode).toBe(200);
    // DeepL.
    const deepl = await a.put("/api/deepl", { apiKey: DEEPL_KEY });
    expect(deepl.statusCode, deepl.body).toBe(200);
    expect(deepl.json()).toMatchObject({ configured: true });
    // The Slack app.
    const slack = await a.put("/api/slack", {
      clientId: "1234567890.1234567890",
      clientSecret: "slack-client-secret-0123456789",
      signingSecret: "slack-signing-secret-0123456789",
    });
    expect(slack.statusCode, slack.body).toBe(200);
    expect(slack.body).not.toContain("slack-client-secret");
    // A proxy, and the order of the list.
    const proxy = await a.post("/api/proxies", { name: "Alone proxy", url: "http://user:pw@proxy.alone.test:3128" });
    expect(proxy.statusCode, proxy.body).toBe(201);
    expect(proxy.body).not.toContain("user:pw");
    // The mascot starts with its names.
    const mascot = await a.put("/api/mascot", { name: "Alone", spokenName: "Alone" });
    expect(mascot.statusCode, mascot.body).toBe(200);
    // Everything is in the console's schema (there is no other here), one row each.
    for (const table of [
      "platform_stripe",
      "platform_deepl",
      "platform_slack",
      "platform_proxies",
      "platform_mascot",
    ]) {
      const [r] = await db.core.unsafe<{ n: number }[]>(`select count(*)::int as n from platform.${table}`);
      expect(r!.n, table).toBe(1);
    }
    // The price list of the paid features and the retention plan come with the console's migration (with the error
    // events' row of migration 0054 and the mail log's of migration 0055).
    const [features] = await db.core<{ n: number }[]>`select count(*)::int as n from platform.course_features`;
    expect(features!.n).toBe(3);
    const [plan] = await db.core<{ n: number }[]>`select count(*)::int as n from platform.platform_retention_plan`;
    expect(plan!.n).toBe(11);
  });

  it("sets up the platform's AI providers, knowledge providers and live approvals with no portal, in platform", async () => {
    const a = await admin();
    const base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
    // The platform's own AI: an own server (checked with one tiny request), its model, the task that uses it, the switch.
    const ai = await a.put("/api/ai/platform", {
      vendor: "compatible",
      endpoint: base,
      apiKey: "own-server-key-0123456789",
      model: "llama",
      enabled: true,
    });
    expect(ai.statusCode, ai.body).toBe(200);
    expect(ai.body).not.toContain("own-server-key-0123456789");
    const [c] = await db.core<
      { id: string; apiKey: string; tenantId: string | null }[]
    >`select id, api_key, tenant_id from platform.ai_connections`;
    expect(c!.tenantId).toBeNull();
    // Sealed: the key is not in the row in the clear.
    expect(Buffer.from(c!.apiKey, "base64").includes(Buffer.from("own-server-key-0123456789"))).toBe(false);
    const [m] = await db.core<
      { model: string; role: string }[]
    >`select model, role from platform.ai_models where connection_id = ${c!.id}`;
    expect(m).toEqual({ model: "llama", role: "standard" });
    expect(
      await db.core`select purpose from platform.ai_task_routes where connection_id = ${c!.id} and purpose = 'chat.default'`,
    ).toHaveLength(1);
    expect(await db.core`select enabled from platform.ai_scope_settings`).toEqual([{ enabled: true }]);
    // A knowledge provider with its contract, its key sealed; one more of the same kind may be called later by the portal.
    const provider = await a.post("/api/commons/providers", {
      name: "Alone Lexicon",
      protocol: "rest",
      endpoint: "https://api.alone.test/search",
      authHeader: "X-API-Key",
      secret: "knowledge-secret-0123456789",
      rest: { method: "GET", queryParam: "q", resultsPath: "data.items" },
      rights: "Read for the course at hand",
      duties: ["Name the source"],
      languages: ["en"],
      enabled: true,
      costPerCall: 0.02,
      monthlyEur: 10,
    });
    expect(provider.statusCode, provider.body).toBe(201);
    expect(provider.body).not.toContain("knowledge-secret-0123456789");
    const [p] = await db.core<
      { secret: string }[]
    >`select secret from platform.knowledge_providers where name = 'Alone Lexicon'`;
    expect(Buffer.from(p!.secret, "base64").includes(Buffer.from("knowledge-secret-0123456789"))).toBe(false);
    // A live provider's approval, which opens a live mode of the platform's AI.
    const approval = await a.put("/api/live-providers/openai/live_conversation", {
      legalBasis: "Art. 6(1)(b) GDPR: the live conversation the learner starts",
      dpaReference: "OpenAI Data Processing Addendum, 2026-10-01, contract folder",
      transferBasis: "adequacy",
      transferDetails: "OpenAI OpCo, LLC, certified under the EU-US Data Privacy Framework for the API platform",
      dataFlows: "Audio and transcript of the session; not kept after it, not used for training",
    });
    expect(approval.statusCode, approval.body).toBe(200);
    expect(await db.core`select provider from platform.live_provider_approvals`).toEqual([{ provider: "openai" }]);
    // The effort of a task and the cost estimate's table are there for the console's pages too.
    expect((await a.get("/api/ai")).statusCode).toBe(200);
    expect(await db.core`select count(*)::int as n from platform.ai_cost_estimates`).toEqual([{ n: 0 }]);
    // None of these tables exists in the portal's schema (there is no portal).
    const [left] = await db.core<{ n: number }[]>`select count(*)::int as n from pg_tables where schemaname = 'public'`;
    expect(left!.n).toBe(0);
  });

  it("says the portal isn't there in the areas that show the portal's data", async () => {
    const a = await admin();
    const r = await a.get("/api/organisations");
    expect(r.statusCode).toBe(503);
    expect(r.json()).toMatchObject({ error: "portal_missing" });
  });
});
