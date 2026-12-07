// Exercises the operator's settings with in-process HTTP requests.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { LAB_POLICY_DEFAULTS, OPERATOR_SETTINGS, ORGANISATION_DEFAULTS } from "../src/operator-settings.js";
import { IMPORTED_VARIABLES, importPortalSettings, parseImportedVariables } from "../src/settings-import.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { openSecret } from "../src/org-audit.js";
import { connect } from "./db.js";

/**
 * The operator's settings that were the portal's environment: edited here, and
 * imported once from the portal's settings file, never over a value saved here.
 */
const config = { ...loadConfig(), logLevel: "silent" as const, consoleKey: Buffer.alloc(32, 9) };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
let n = 0;
const KEYS = ["sourceAgent", "organisationDefaults", "labPolicy", "publicCatalogOrg"];

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
  await sql`delete from platform_settings where key = any(${KEYS})`;
  // The core schema comes without the portal's seed rows: the organisation kind a tenant needs.
  await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
  await sql`insert into tenants (slug, name) values ('catalog-org', 'Catalogue Org') on conflict do nothing`;
  await sql`insert into platform_operator (id) values (true) on conflict (id) do nothing`;
});
afterAll(async () => {
  await sql`delete from platform_settings where key = any(${KEYS})`;
  await app.close();
  await end();
});

async function member(roles: Role[]) {
  const email = `os${++n}-${Date.now()}@example.test`;
  const origin = config.origin;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Operator ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    put: (url: string, payload: object) => app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
    del: (url: string) => app.inject({ method: "DELETE", url, headers: { cookie, origin } }),
  };
}

const stored = async (key: string) =>
  (await sql<{ value: unknown }[]>`select value from platform_settings where key = ${key}`)[0]?.value;

/** A sound value of each setting other than its defaults, and one each that the route refuses. */
const CASES = [
  {
    path: "source-agent",
    key: "sourceAgent",
    value: { enabled: false, verifyMonthlyEur: 12.5, scoutMonthlyEur: 0 },
    wrong: [{ verifyMonthlyEur: -1 }, { scoutMonthlyEur: 1001 }, { enabled: "yes" }],
  },
  {
    path: "organisation-defaults",
    key: "organisationDefaults",
    value: {
      aiDailyTokens: 750_000,
      aiUserRequestsPerMinute: 7,
      knowledgeDocuments: 40,
      knowledgeStorageMb: 64,
      knowledgeFileReadsPerDay: 12,
    },
    wrong: [{ aiDailyTokens: 0 }, { knowledgeStorageMb: 1.5 }, { aiUserRequestsPerMinute: 10_001 }],
  },
  {
    path: "lab-policy",
    key: "labPolicy",
    value: { externalLearners: "false", dailyRunsPerUser: 40, maxActivePerUser: 2 },
    wrong: [{ externalLearners: "sometimes" }, { dailyRunsPerUser: 0 }, { maxActivePerUser: 10_001 }],
  },
  {
    path: "public-catalog",
    key: "publicCatalogOrg",
    value: { slug: "catalog-org" },
    // Not an address name, and one of no organisation.
    wrong: [{ slug: "Not A Slug!" }, { slug: "nobody-here" }],
  },
];

describe("the operator's settings", () => {
  it("are read by the team, changed by operations, checked and logged", async () => {
    const ops = await member(["operations"]);
    const auditor = await member(["auditor"]);
    for (const { path, key, value, wrong } of CASES) {
      const { defaults } = OPERATOR_SETTINGS.find((s) => s.key === key)!;
      const url = `/api/settings/${path}`;
      expect((await auditor.get(url)).json()).toEqual({ setting: defaults, defaults });
      expect((await auditor.put(url, value)).statusCode).toBe(403);
      for (const w of wrong) expect((await ops.put(url, { ...value, ...w })).statusCode).toBe(400);
      expect((await ops.put(url, {})).statusCode).toBe(400);
      expect((await ops.put(url, value)).json().setting).toEqual(value);
      expect(await stored(key)).toEqual(value);
      expect((await auditor.get(url)).json().setting).toEqual(value);
      const [logged] = await sql<{ detail: unknown }[]>`
        select detail from admin.audit where action = 'operator_setting_changed' order by at desc, id desc limit 1`;
      expect(logged!.detail).toEqual({ setting: key, value });
      // A field stored wrong (by hand) reads as its default, the others as stored.
      const first = Object.keys(value)[0]!;
      await sql`update platform_settings set value = ${sql.json({ ...value, [first]: "a lot" } as never)} where key = ${key}`;
      expect((await auditor.get(url)).json().setting).toEqual({
        ...value,
        [first]: (defaults as Record<string, unknown>)[first],
      });
    }
  });

  it("the operator's inbox for data requests and security contact are saved on the Operator page", async () => {
    const ops = await member(["operations"]);
    for (const securityContact of ["http://operator.test/report", "not an address"])
      expect((await ops.put("/api/operator", { securityContact })).statusCode).toBe(400);
    expect((await ops.put("/api/operator", { contactEmail: "nope" })).statusCode).toBe(400);
    const saved = await ops.put("/api/operator", {
      contactEmail: "Inbox@Operator.test",
      securityContact: "https://operator.test/report",
    });
    expect(saved.json().operator).toMatchObject({
      contactEmail: "inbox@operator.test",
      securityContact: "https://operator.test/report",
    });
    await ops.put("/api/operator", { contactEmail: "", securityContact: "security@operator.test" });
    expect(await landed("platform_operator", "contact_email")).toBeNull();
    expect(await landed("platform_operator", "security_contact")).toBe("security@operator.test");
    await clearOperator();
  });

  it("give the organisations without their own AI budget the console's default", async () => {
    const ops = await member(["operations"]);
    await sql`delete from platform_settings where key = 'organisationDefaults'`;
    expect((await ops.get("/api/organisations")).json().defaultAiDailyTokenBudget).toBe(
      ORGANISATION_DEFAULTS.aiDailyTokens,
    );
    await ops.put("/api/settings/organisation-defaults", { ...ORGANISATION_DEFAULTS, aiDailyTokens: 1234 });
    expect((await ops.get("/api/organisations")).json().defaultAiDailyTokenBudget).toBe(1234);
  });
});

/** A portal settings file that sets every imported variable to a value other than the default. */
const PORTAL_FILE: Record<string, string> = {
  KIT_VERIFY_MONTHLY_EUR: "7.5",
  KIT_SCOUT_MONTHLY_EUR: "0",
  AI_DAILY_TOKEN_BUDGET: "3000000",
  AI_USER_RPM: "9",
  KNOWLEDGE_DEFAULT_MAX_DOCUMENTS: "100",
  KNOWLEDGE_DEFAULT_MAX_STORAGE_MB: "200",
  KNOWLEDGE_DEFAULT_MAX_FILE_READS: "300",
  LAB_EXTERNAL_LEARNERS: "true",
  LAB_DAILY_RUNS_PER_USER: "50",
  LAB_MAX_ACTIVE_PER_USER: "4",
  PUBLIC_CATALOG_ORG: "catalog-org",
  CONTACT_EMAIL: "requests@operator.test",
  SECURITY_CONTACT: "https://operator.test/report",
  SOURCE_CODE_URL: "https://git.operator.test/academy",
  ASR_PROVIDER: "whisper-http",
  ASR_URL: "https://speech.operator.test/",
  ASR_API_KEY: "sk-speech-0123456789abcdef",
  ASR_MODEL: "whisper-large-v3",
  OAUTH_GOOGLE_CLIENT_ID: "google-id",
  OAUTH_GOOGLE_CLIENT_SECRET: "google-secret",
  OAUTH_MICROSOFT_CLIENT_ID: "microsoft-id",
  OAUTH_MICROSOFT_CLIENT_SECRET: "microsoft-secret",
  OAUTH_MICROSOFT_TENANT: "organizations",
  OAUTH_GITHUB_CLIENT_ID: "github-id",
  OAUTH_GITHUB_CLIENT_SECRET: "github-secret",
};
/** The sign-in apps' variables: they become rows of platform_oauth_apps, checked below too. */
const OAUTH = Object.keys(PORTAL_FILE).filter((k) => k.startsWith("OAUTH_"));
/** The speech server's variables: they become a provider of the platform's AI, checked apart below. */
const ASR = ["ASR_PROVIDER", "ASR_URL", "ASR_API_KEY", "ASR_MODEL"];
/**
 * Where each variable lands. The portal's test/operator-settings.test.ts has the same table and
 * checks that each field lays over the config value its variable set.
 */
const LANDS: Record<string, [key: string, field: string, value: unknown]> = {
  KIT_VERIFY_MONTHLY_EUR: ["sourceAgent", "verifyMonthlyEur", 7.5],
  KIT_SCOUT_MONTHLY_EUR: ["sourceAgent", "scoutMonthlyEur", 0],
  AI_DAILY_TOKEN_BUDGET: ["organisationDefaults", "aiDailyTokens", 3_000_000],
  AI_USER_RPM: ["organisationDefaults", "aiUserRequestsPerMinute", 9],
  KNOWLEDGE_DEFAULT_MAX_DOCUMENTS: ["organisationDefaults", "knowledgeDocuments", 100],
  KNOWLEDGE_DEFAULT_MAX_STORAGE_MB: ["organisationDefaults", "knowledgeStorageMb", 200],
  KNOWLEDGE_DEFAULT_MAX_FILE_READS: ["organisationDefaults", "knowledgeFileReadsPerDay", 300],
  LAB_EXTERNAL_LEARNERS: ["labPolicy", "externalLearners", "true"],
  LAB_DAILY_RUNS_PER_USER: ["labPolicy", "dailyRunsPerUser", 50],
  LAB_MAX_ACTIVE_PER_USER: ["labPolicy", "maxActivePerUser", 4],
  PUBLIC_CATALOG_ORG: ["publicCatalogOrg", "slug", "catalog-org"],
  // The operator's row (platform_operator) rather than platform_settings.
  CONTACT_EMAIL: ["platform_operator", "contact_email", "requests@operator.test"],
  SECURITY_CONTACT: ["platform_operator", "security_contact", "https://operator.test/report"],
  SOURCE_CODE_URL: ["platform_operator", "source_code_url", "https://git.operator.test/academy"],
};

/** A field of a setting, or a column of the operator's row. */
async function landed(key: string, field: string): Promise<unknown> {
  if (key !== "platform_operator") return ((await stored(key)) as Record<string, unknown> | undefined)?.[field];
  const [row] = await sql<Record<string, unknown>[]>`select ${sql(field)} as v from platform_operator where id`;
  return row?.v;
}
const OPERATOR_COLUMNS = ["contact_email", "security_contact", "source_code_url"];
const clearOperator = () =>
  sql`update platform_operator set contact_email = null, security_contact = null, source_code_url = null where id`;

/** The platform's providers with speech recognition, as the import leaves them (the key opened). */
async function speechServer() {
  const rows = await sql<
    { vendor: string; endpoint: string | null; apiKey: string | null; model: string; routed: boolean }[]
  >`
    select c.vendor, c.endpoint, c.api_key, m.model,
      exists (select 1 from platform.ai_task_routes r where r.tenant_id is null and r.purpose = 'transcription.media' and r.connection_id = c.id) as routed
    from platform.ai_connections c join platform.ai_models m on m.connection_id = c.id and m.role = 'transcription'
    where c.tenant_id is null`;
  expect(rows.length).toBeLessThanOrEqual(1);
  const r = rows[0];
  if (!r) return null;
  const key = r.apiKey === null ? null : openSecret(config.consoleKey, Buffer.from(r.apiKey, "base64"));
  return { vendor: r.vendor, endpoint: r.endpoint, key, model: r.model, routed: r.routed };
}
const clearAi = async () => {
  await sql`delete from platform.ai_task_routes where tenant_id is null`;
  await sql`delete from platform.ai_models where tenant_id is null`;
  await sql`delete from platform.ai_connections where tenant_id is null`;
};

describe("the import from the portal's settings", () => {
  it("reads only the imported variables of the portal's file", () => {
    const file = [
      "DATABASE_URL=postgres://secret@db/academy",
      'KIT_VERIFY_MONTHLY_EUR="7.5"',
      "KIT_SCOUT_MONTHLY_EUR=1",
      "KIT_SCOUT_MONTHLY_EUR=0",
      "# KIT_VERIFY_MONTHLY_EUR=99",
    ].join("\r\n");
    expect(parseImportedVariables(file)).toEqual({ KIT_VERIFY_MONTHLY_EUR: "7.5", KIT_SCOUT_MONTHLY_EUR: "0" });
    expect(Object.keys(PORTAL_FILE).sort()).toEqual([...IMPORTED_VARIABLES].sort());
    expect([...Object.keys(LANDS), ...ASR, ...OAUTH].sort()).toEqual([...IMPORTED_VARIABLES].sort());
  });

  it("takes every variable of the portal's file into its setting", async () => {
    await sql`delete from platform_settings where key = any(${KEYS})`;
    await clearOperator();
    await clearAi();
    await sql`delete from platform_oauth_apps`;
    const file = Object.entries(PORTAL_FILE)
      .map(([k, v]) => `${k}=${v}`)
      .join("\n");
    const result = await importPortalSettings(db.core, parseImportedVariables(file), config.consoleKey);
    expect(result).toMatchObject({ kept: [], unset: [], failed: [] });
    expect(result.imported).toHaveLength(KEYS.length + OPERATOR_COLUMNS.length + 1 + 3);
    for (const [variable, [key, field, value]] of Object.entries(LANDS))
      expect([variable, await landed(key, field)]).toEqual([variable, value]);
    expect(await speechServer()).toEqual({
      vendor: "compatible",
      endpoint: "https://speech.operator.test",
      key: PORTAL_FILE.ASR_API_KEY,
      model: "whisper-large-v3",
      routed: true,
    });
    const apps = await sql<{ provider: string; clientId: string; clientSecret: Buffer; tenant: string | null }[]>`
      select provider, client_id, client_secret, tenant from platform_oauth_apps order by provider`;
    expect(apps.map((a) => [a.provider, a.clientId, openSecret(config.consoleKey, a.clientSecret), a.tenant])).toEqual([
      ["github", "github-id", "github-secret", null],
      ["google", "google-id", "google-secret", null],
      ["microsoft", "microsoft-id", "microsoft-secret", "organizations"],
    ]);
    await clearAi();
    await sql`delete from platform_oauth_apps`;
  });

  it("fills only the operator's empty columns, and refuses what the Operator page refuses", async () => {
    await clearOperator();
    await sql`update platform_operator set contact_email = 'set@operator.test' where id`;
    const result = await importPortalSettings(db.core, {
      CONTACT_EMAIL: "requests@operator.test",
      SECURITY_CONTACT: "not an address",
      SOURCE_CODE_URL: "https://git.operator.test/academy",
    });
    expect(result.kept).toEqual(["the inbox for data requests (Operator)"]);
    expect(result.failed.map((f) => f.name)).toEqual(["the security contact (Operator)"]);
    expect(result.imported).toEqual(["the source code's address (Operator)"]);
    expect(await landed("platform_operator", "contact_email")).toBe("set@operator.test");
    expect(await landed("platform_operator", "security_contact")).toBeNull();
    await clearOperator();
  });

  it("writes each setting once and never over the console's value", async () => {
    await sql`delete from platform_settings where key = any(${KEYS})`;
    // Nothing set in the portal's file: nothing written (the defaults are the portal's).
    expect(await importPortalSettings(db.core, {})).toMatchObject({ imported: [], kept: [], failed: [] });
    expect(await stored("sourceAgent")).toBeUndefined();
    // One of a setting's variables set: the others are the defaults.
    const first = await importPortalSettings(db.core, { KIT_SCOUT_MONTHLY_EUR: "0", LAB_EXTERNAL_LEARNERS: "false" });
    expect(first.imported).toHaveLength(2);
    expect(await stored("sourceAgent")).toEqual({ enabled: true, verifyMonthlyEur: 5, scoutMonthlyEur: 0 });
    expect(await stored("labPolicy")).toEqual({ ...LAB_POLICY_DEFAULTS, externalLearners: "false" });
    // Run again, or with other values: the rows stay as they are.
    const again = await importPortalSettings(db.core, { KIT_VERIFY_MONTHLY_EUR: "9", LAB_EXTERNAL_LEARNERS: "true" });
    expect(again).toMatchObject({ imported: [], failed: [] });
    expect(again.kept).toHaveLength(2);
    expect(await stored("sourceAgent")).toEqual({ enabled: true, verifyMonthlyEur: 5, scoutMonthlyEur: 0 });
    expect(await stored("labPolicy")).toEqual({ ...LAB_POLICY_DEFAULTS, externalLearners: "false" });
    // A value the console can't take fails that setting alone and writes nothing.
    await sql`delete from platform_settings where key = any(${KEYS})`;
    const wrong = await importPortalSettings(db.core, { KIT_VERIFY_MONTHLY_EUR: "5000", AI_USER_RPM: "12" });
    expect(wrong.failed).toHaveLength(1);
    expect(wrong.imported).toHaveLength(1);
    expect(await stored("sourceAgent")).toBeUndefined();
    expect(await stored("organisationDefaults")).toEqual({ ...ORGANISATION_DEFAULTS, aiUserRequestsPerMinute: 12 });
  });
});

describe("the import of the portal's speech recognition server", () => {
  const asr = { ASR_PROVIDER: "whisper-http", ASR_URL: "https://api.openai.com/v1", ASR_MODEL: "whisper-1" };

  it("becomes a platform provider for speech recognition, unless the platform has one", async () => {
    await clearAi();
    // Without the speech server (none, or no address): nothing.
    expect((await importPortalSettings(db.core, { ASR_PROVIDER: "none" }, config.consoleKey)).unset).toContain(
      "the speech recognition server (AI: a platform provider for speech recognition)",
    );
    expect(await speechServer()).toBeNull();
    // OpenAI's address is OpenAI; with the platform's AI off, the team hears it needs switching on.
    await sql`update platform.ai_scope_settings set enabled = false where tenant_id is null`;
    const first = await importPortalSettings(
      db.core,
      { ...asr, ASR_API_KEY: "sk-openai-0123456789abcdef" },
      config.consoleKey,
    );
    expect(first.imported).toEqual(["the speech recognition server (AI: a platform provider for speech recognition)"]);
    expect(first.notes).toHaveLength(1);
    expect(await speechServer()).toEqual({
      vendor: "openai",
      endpoint: null,
      key: "sk-openai-0123456789abcdef",
      model: "whisper-1",
      routed: true,
    });
    // Run again: the platform has speech recognition, nothing more is added.
    const again = await importPortalSettings(
      db.core,
      { ...asr, ASR_URL: "https://other.operator.test" },
      config.consoleKey,
    );
    expect(again.kept).toHaveLength(1);
    expect((await speechServer())!.vendor).toBe("openai");
    await clearAi();
  });

  it("needs the console's key to seal a key, and an http(s) address", async () => {
    await clearAi();
    const noKey = await importPortalSettings(db.core, { ...asr, ASR_API_KEY: "sk-0123456789abcdef" }, null);
    expect(noKey.failed).toHaveLength(1);
    const wrong = await importPortalSettings(db.core, { ...asr, ASR_URL: "ftp://speech" }, config.consoleKey);
    expect(wrong.failed).toHaveLength(1);
    expect(await speechServer()).toBeNull();
    // A server of one's own without a key needs no console key.
    const own = await importPortalSettings(
      db.core,
      { ASR_PROVIDER: "whisper-http", ASR_URL: "https://speech.operator.test" },
      null,
    );
    expect(own.imported).toHaveLength(1);
    expect(await speechServer()).toMatchObject({ vendor: "compatible", key: null, model: "whisper-1" });
    await clearAi();
  });
});

describe("the platform's sign-in apps", () => {
  const secretOf = async (provider: string) => {
    const [r] = await sql<
      { clientSecret: Buffer }[]
    >`select client_secret from platform_oauth_apps where provider = ${provider}`;
    return r ? openSecret(config.consoleKey, r.clientSecret) : null;
  };

  it("are saved by operations with the secret sealed, kept, replaced and removed", async () => {
    await sql`delete from platform_oauth_apps`;
    const ops = await member(["operations"]);
    const auditor = await member(["auditor"]);
    const url = "/api/settings/sign-in-apps";
    expect((await auditor.get(url)).json().apps.google).toMatchObject({ configured: false, clientId: null });
    expect((await auditor.put(`${url}/google`, { clientId: "g-id", clientSecret: "g-secret-1" })).statusCode).toBe(403);
    // A new app needs its secret; an unknown provider and spaces are refused.
    expect((await ops.put(`${url}/google`, { clientId: "g-id" })).json().error).toBe("oauth_secret_required");
    expect((await ops.put(`${url}/facebook`, { clientId: "f", clientSecret: "f-secret-1" })).statusCode).toBe(400);
    expect((await ops.put(`${url}/google`, { clientId: "g id", clientSecret: "g-secret-1" })).statusCode).toBe(400);
    const saved = await ops.put(`${url}/google`, { clientId: "g-id", clientSecret: "g-secret-1" });
    expect(saved.json().apps.google).toMatchObject({ configured: true, clientId: "g-id", tenant: null });
    expect(JSON.stringify(saved.json())).not.toContain("g-secret-1");
    expect(await secretOf("google")).toBe("g-secret-1");
    // The same app without a secret keeps it; another app needs one again.
    await ops.put(`${url}/google`, { clientId: "g-id" });
    expect(await secretOf("google")).toBe("g-secret-1");
    expect((await ops.put(`${url}/google`, { clientId: "g-other" })).statusCode).toBe(400);
    // Microsoft keeps its directory, common unless given.
    await ops.put(`${url}/microsoft`, { clientId: "m-id", clientSecret: "m-secret-1" });
    expect((await auditor.get(url)).json().apps.microsoft.tenant).toBe("common");
    await ops.put(`${url}/microsoft`, { clientId: "m-id", tenant: "contoso.example" });
    expect((await auditor.get(url)).json().apps.microsoft).toMatchObject({ tenant: "contoso.example" });
    expect((await ops.del(`${url}/google`)).json().apps.google.configured).toBe(false);
    await sql`delete from platform_oauth_apps`;
  });

  it("are imported from the portal's OAUTH_* once each, with both id and secret only", async () => {
    await sql`delete from platform_oauth_apps`;
    await sql`insert into platform_oauth_apps (provider, client_id, client_secret) values ('github', 'set-here', ${Buffer.from([0])})`;
    const result = await importPortalSettings(
      db.core,
      {
        OAUTH_GOOGLE_CLIENT_ID: "g-id",
        OAUTH_GOOGLE_CLIENT_SECRET: "g-secret-1",
        OAUTH_MICROSOFT_CLIENT_ID: "m-id",
        OAUTH_GITHUB_CLIENT_ID: "gh-id",
        OAUTH_GITHUB_CLIENT_SECRET: "gh-secret-1",
      },
      config.consoleKey,
    );
    expect(result.imported).toEqual(["the platform's Google sign-in app (Settings → Sign-up and sign-in)"]);
    expect(result.unset).toContain("the platform's Microsoft sign-in app (Settings → Sign-up and sign-in)");
    expect(result.kept).toEqual(["the platform's GitHub sign-in app (Settings → Sign-up and sign-in)"]);
    expect(await secretOf("google")).toBe("g-secret-1");
    const [gh] = await sql<{ clientId: string }[]>`select client_id from platform_oauth_apps where provider = 'github'`;
    expect(gh!.clientId).toBe("set-here");
    await sql`delete from platform_oauth_apps`;
  });
});
