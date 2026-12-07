/**
 * The learning app's models (the portal's companion_models, its migration 0419, ADR 0378): added,
 * changed, listed or hidden, fetched again and removed by operations, read by the auditor, closed to
 * the rest; checked as the table checks; logged; the catalog's public keys shown without the private
 * one; and portal_outdated while the portal lacks the table.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig, type Config } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";

let config: Config;
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
let n = 0;

beforeAll(async () => {
  config = { ...loadConfig(), logLevel: "silent" as const };
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
  // The portal's migration inserts the catalog's one state row (a schema-only dump has none).
  await sql`insert into companion_catalog_state default values on conflict do nothing`;
});
afterAll(async () => {
  await sql`delete from companion_models`;
  await sql`delete from companion_model_cleanup`;
  await sql`delete from companion_catalog_keys`;
  await app.close();
  await end();
});
beforeEach(async () => {
  await sql`delete from companion_models`;
  await sql`delete from companion_model_cleanup`;
  await sql`delete from companion_catalog_keys`;
});

async function member(roles: Role[]) {
  const email = `cm${++n}-${Date.now()}@example.test`;
  const origin = config.origin;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  const [staff] = await db.admin<{ id: string }[]>`select id from admin.staff where email = ${email}`;
  return {
    id: staff!.id,
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    post: (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
    put: (url: string, payload: object) => app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
    del: (url: string) => app.inject({ method: "DELETE", url, headers: { cookie, origin } }),
  };
}

const audit = (staffId: string) => db.admin<{ action: string; detail: Record<string, unknown> }[]>`
  select action, detail from admin.audit where staff_id = ${staffId} and action like 'companion_model_%' order by at, id`;

const SHA = "9ed150d4367e68df0ac8e1540f6ddc65b42d0ee26378329d1ecbca60f93fc5f8";
const MODEL = {
  id: "ministral-3-3b-instruct-2512-q4_k_m",
  displayName: "Ministral 3  3B Instruct",
  family: "ministral-3",
  provider: "Mistral AI",
  licenseSpdx: "Apache-2.0",
  licenseUrl: "https://www.apache.org/licenses/LICENSE-2.0",
  modelCardUrl: "https://huggingface.co/mistralai/Ministral-3-3B-Instruct-2512-GGUF",
  minRamMb: 6144,
  fileName: "Ministral-3-3B-Instruct-2512-Q4_K_M.gguf",
  sizeBytes: 2147023008,
  sha256: SHA.toUpperCase(),
  sourceUrl:
    "https://huggingface.co/mistralai/Ministral-3-3B-Instruct-2512-GGUF/resolve/main/Ministral-3-3B-Instruct-2512-Q4_K_M.gguf",
};
const { id: _id, ...FIELDS } = MODEL;
const URL_OF = `/api/companion-models/${MODEL.id}`;
const version = async () =>
  Number((await sql<{ version: string }[]>`select version from companion_catalog_state`)[0]!.version);

// Each test signs in up to three team members (password hashing): slow on a busy machine.
describe("the learning app's models", { timeout: 60_000 }, () => {
  it("are added, changed, listed, fetched again and removed by operations, read by the auditor, closed to the rest, logged", async () => {
    const ops = await member(["operations"]);
    const auditor = await member(["auditor"]);
    const support = await member(["support"]);

    expect((await auditor.get("/api/companion-models")).json()).toMatchObject({ models: [], keys: [] });
    expect((await support.get("/api/companion-models")).statusCode).toBe(403);
    expect((await auditor.post("/api/companion-models", MODEL)).statusCode).toBe(403);
    expect((await support.post("/api/companion-models", MODEL)).statusCode).toBe(403);

    const v0 = await version();
    const added = await ops.post("/api/companion-models", MODEL);
    expect(added.statusCode, added.body).toBe(200);
    expect(added.json().models).toHaveLength(1);
    expect(added.json().models[0]).toMatchObject({
      id: MODEL.id,
      displayName: "Ministral 3 3B Instruct",
      format: "gguf",
      sha256: SHA,
      sizeBytes: 2147023008,
      listed: false,
      state: "pending",
      fetchedBytes: 0,
      error: null,
      fetchedAt: null,
    });
    expect(added.json().version).toBeGreaterThan(v0);
    expect((await ops.post("/api/companion-models", MODEL)).json().error).toBe("model_exists");

    // The portal fetches: progress, then ready.
    await sql`update companion_models set state = 'fetching', fetched_bytes = 1000000, fetch_started_at = now() where id = ${MODEL.id}`;
    expect((await auditor.get("/api/companion-models")).json().models[0]).toMatchObject({
      state: "fetching",
      fetchedBytes: 1000000,
    });
    await sql`update companion_models set state = 'ready', fetched_bytes = size_bytes, fetched_at = now() where id = ${MODEL.id}`;

    // Listed and hidden; operations only.
    expect((await auditor.post(`${URL_OF}/listed`, { listed: true })).statusCode).toBe(403);
    const listed = await ops.post(`${URL_OF}/listed`, { listed: true });
    expect(listed.statusCode, listed.body).toBe(200);
    expect(listed.json().models[0]).toMatchObject({ listed: true, state: "ready" });
    expect((await ops.post(`${URL_OF}/listed`, { listed: "yes" })).statusCode).toBe(400);
    expect((await ops.post("/api/companion-models/no-such-model/listed", { listed: true })).statusCode).toBe(404);

    // A change of name keeps the file; a new hash fetches it anew and the old one leaves the store.
    const renamed = await ops.put(URL_OF, { ...FIELDS, displayName: "Ministral 3B" });
    expect(renamed.statusCode, renamed.body).toBe(200);
    expect(renamed.json()).toMatchObject({ refetch: false });
    expect(renamed.json().models[0]).toMatchObject({ displayName: "Ministral 3B", state: "ready", listed: true });
    const other = "a".repeat(64);
    const rehashed = (await ops.put(URL_OF, { ...FIELDS, displayName: "Ministral 3B", sha256: other })).json();
    expect(rehashed.refetch).toBe(true);
    expect(rehashed.models[0]).toMatchObject({
      sha256: other,
      state: "pending",
      fetchedBytes: 0,
      fetchedAt: null,
      listed: true,
    });
    expect(await sql`select object_key from companion_model_cleanup`).toEqual([
      { objectKey: `companion-models/${MODEL.id}/${SHA.slice(0, 16)}` },
    ]);
    expect((await auditor.put(URL_OF, FIELDS)).statusCode).toBe(403);
    expect((await ops.put("/api/companion-models/no-such-model", FIELDS)).statusCode).toBe(404);
    // The id stays.
    expect((await ops.put(URL_OF, { ...FIELDS, id: "another-id" })).statusCode).toBe(400);

    // Only a failed file is fetched again.
    expect((await ops.post(`${URL_OF}/refetch`, {})).json().error).toBe("model_not_failed");
    await sql`update companion_models set state = 'failed', error = 'size or SHA-256 differ' where id = ${MODEL.id}`;
    expect((await auditor.post(`${URL_OF}/refetch`, {})).statusCode).toBe(403);
    const refetch = await ops.post(`${URL_OF}/refetch`, {});
    expect(refetch.statusCode, refetch.body).toBe(200);
    expect(refetch.json().models[0]).toMatchObject({ state: "pending", error: null });

    // Saved by the console: updated_at set, updated_by empty (the team are no portal accounts).
    const [row] = await sql<{ updatedBy: string | null; fresh: boolean }[]>`
      select updated_by, updated_at > created_at as fresh from companion_models where id = ${MODEL.id}`;
    expect(row).toEqual({ updatedBy: null, fresh: true });

    expect((await auditor.del(URL_OF)).statusCode).toBe(403);
    const before = await version();
    const gone = await ops.del(URL_OF);
    expect(gone.statusCode, gone.body).toBe(200);
    expect(gone.json().models).toEqual([]);
    expect(gone.json().version).toBeGreaterThan(before);
    expect(
      (await sql`select object_key from companion_model_cleanup order by object_key`).map((r) => r.objectKey),
    ).toEqual([
      `companion-models/${MODEL.id}/${SHA.slice(0, 16)}`,
      `companion-models/${MODEL.id}/${other.slice(0, 16)}`,
    ]);
    expect((await ops.del(URL_OF)).statusCode).toBe(404);
    expect((await ops.del("/api/companion-models/Not An Id")).statusCode).toBe(400);

    const log = await audit(ops.id);
    expect(log.map((a) => a.action)).toEqual([
      "companion_model_added",
      "companion_model_listed",
      "companion_model_changed",
      "companion_model_changed",
      "companion_model_refetch",
      "companion_model_removed",
    ]);
    expect(log[0]!.detail).toMatchObject({ id: MODEL.id, sha256: SHA, sizeBytes: 2147023008 });
    expect(log[2]!.detail).toEqual({
      id: MODEL.id,
      changed: ["displayName"],
      refetch: false,
      displayName: "Ministral 3B",
    });
    expect(log[3]!.detail).toEqual({ id: MODEL.id, changed: ["sha256"], refetch: true, sha256: other });
    expect(log[4]!.detail).toEqual({ id: MODEL.id, error: "size or SHA-256 differ" });
    expect(log[5]!.detail).toMatchObject({ id: MODEL.id, displayName: "Ministral 3B", listed: true });
  });

  it("hides a model without touching its file", async () => {
    const ops = await member(["operations"]);
    await ops.post("/api/companion-models", MODEL);
    await sql`update companion_models set state = 'ready', fetched_bytes = size_bytes, fetched_at = now() where id = ${MODEL.id}`;
    await ops.post(`${URL_OF}/listed`, { listed: true });
    const hidden = (await ops.post(`${URL_OF}/listed`, { listed: false })).json();
    expect(hidden.models[0]).toMatchObject({ listed: false, state: "ready", fetchedBytes: MODEL.sizeBytes });
    expect(await sql`select 1 from companion_model_cleanup`).toHaveLength(0);
    expect((await audit(ops.id)).map((a) => a.action)).toEqual([
      "companion_model_added",
      "companion_model_listed",
      "companion_model_hidden",
    ]);
  });

  it("takes a LiteRT-LM bundle, its file ending like its format (the portal's ADR 0405)", async () => {
    const ops = await member(["operations"]);
    const gemma = {
      ...MODEL,
      id: "gemma-4-e2b-it-litertlm",
      displayName: "Gemma 4 E2B",
      family: "gemma-4",
      format: "litertlm",
      provider: "Google",
      fileName: "gemma-4-E2B-it.litertlm",
      sizeBytes: 2588147712,
      sourceUrl:
        "https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm/resolve/main/gemma-4-E2B-it.litertlm",
    };
    const made = await ops.post("/api/companion-models", gemma);
    expect(made.statusCode, made.body).toBe(200);
    expect(made.json().models.find((m: { id: string }) => m.id === gemma.id)).toMatchObject({
      format: "litertlm",
      fileName: "gemma-4-E2B-it.litertlm",
    });
    const { id: _gid, ...fields } = gemma;
    const wrong = await ops.put(`/api/companion-models/${gemma.id}`, { ...fields, fileName: "gemma-4-E2B-it.gguf" });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error ?? wrong.json().code).toBe("format_mismatch");
    expect((await ops.post("/api/companion-models", { ...MODEL, format: "litertlm" })).statusCode).toBe(400);
  });

  it("shows the catalog's public keys, never the private one", async () => {
    const ops = await member(["operations"]);
    await sql`insert into companion_catalog_keys (kid, private_key, public_jwk, created_at, retired_at) values
      ('old-key-0001', '\\x01'::bytea, ${sql.json({ kty: "EC", crv: "P-256", x: "oldx", y: "oldy" })}, now() - interval '2 days', now() - interval '1 day'),
      ('new-key-0002', '\\x02'::bytea, ${sql.json({ kty: "EC", crv: "P-256", x: "newx", y: "newy", d: "secret-d", alg: "ES256" })}, now(), null)`;
    const res = await ops.get("/api/companion-models");
    expect(res.statusCode, res.body).toBe(200);
    const { keys } = res.json();
    expect(
      keys.map((k: { kid: string; x: string; y: string; retiredAt: string | null }) => [
        k.kid,
        k.x,
        k.y,
        !!k.retiredAt,
      ]),
    ).toEqual([
      ["new-key-0002", "newx", "newy", false],
      ["old-key-0001", "oldx", "oldy", true],
    ]);
    expect(keys[0]).toMatchObject({ kty: "EC", crv: "P-256" });
    expect(res.body).not.toContain("secret-d");
    expect(res.body).not.toContain("privateKey");
  });

  it("refuses what the table's checks would refuse, and HTML", async () => {
    const ops = await member(["operations"]);
    const bad = async (patch: Record<string, unknown>) =>
      (await ops.post("/api/companion-models", { ...MODEL, ...patch })).statusCode;
    expect(await bad({ id: "Upper-Case" })).toBe(400);
    expect(await bad({ id: "-leading" })).toBe(400);
    expect(await bad({ id: "x".repeat(81) })).toBe(400);
    expect(await bad({ displayName: " " })).toBe(400);
    expect(await bad({ displayName: "x".repeat(121) })).toBe(400);
    expect(await bad({ displayName: "<b>Bold</b>" })).toBe(400);
    expect(await bad({ family: "Ministral 3" })).toBe(400);
    expect(await bad({ format: "safetensors" })).toBe(400);
    expect(await bad({ provider: "" })).toBe(400);
    expect(await bad({ licenseSpdx: "Apache 2.0" })).toBe(400);
    expect(await bad({ licenseUrl: "http://www.apache.org/licenses/LICENSE-2.0" })).toBe(400);
    expect(await bad({ licenseUrl: `https://example.test/${"x".repeat(500)}` })).toBe(400);
    expect(await bad({ modelCardUrl: "javascript:alert(1)" })).toBe(400);
    expect(await bad({ minRamMb: 256 })).toBe(400);
    expect(await bad({ minRamMb: 70000 })).toBe(400);
    expect(await bad({ minRamMb: 1024.5 })).toBe(400);
    expect(await bad({ fileName: "model.bin" })).toBe(400);
    expect(await bad({ fileName: "../model.gguf" })).toBe(400);
    expect(await bad({ fileName: "a model.gguf" })).toBe(400);
    expect(await bad({ sizeBytes: 0 })).toBe(400);
    expect(await bad({ sizeBytes: 20_000_000_001 })).toBe(400);
    expect(await bad({ sizeBytes: "2147023008" })).toBe(400);
    expect(await bad({ sha256: "abc" })).toBe(400);
    expect(await bad({ sha256: "g".repeat(64) })).toBe(400);
    expect(await bad({ sourceUrl: "http://huggingface.co/model.gguf" })).toBe(400);
    expect(await bad({ sourceUrl: "https://huggingface.co/a model.gguf" })).toBe(400);
    expect(await bad({ sourceUrl: `https://example.test/${"x".repeat(1000)}` })).toBe(400);
    expect(await bad({ listed: true })).toBe(400);
    expect(await bad({ state: "ready" })).toBe(400);
    expect(await bad({ updatedBy: "00000000-0000-0000-0000-000000000000" })).toBe(400);
    expect(await sql`select 1 from companion_models`).toHaveLength(0);
    // No model card is fine; an empty one is none.
    expect(await bad({ modelCardUrl: "" })).toBe(200);
    expect(
      (await sql<{ modelCardUrl: string | null }[]>`select model_card_url from companion_models`)[0]!.modelCardUrl,
    ).toBeNull();
  });

  it("keeps what the model is, from its maker's card, and logs each change (the portal's ADR 0392)", async () => {
    const ops = await member(["operations"]);
    const added = (await ops.post("/api/companion-models", MODEL)).json();
    // Without details: empty, the app shows only name, maker and licence.
    expect(added.models[0]).toMatchObject({
      version: null,
      parameterCount: null,
      quantization: null,
      contextTokens: null,
      languages: [],
      capabilities: [],
      summaryDe: null,
      summaryEn: null,
      releasedOn: null,
    });
    const DETAILS = {
      version: "25.12",
      parameterCount: 3_400_000_000,
      quantization: "Q4_K_M",
      contextTokens: 262144,
      languages: ["en", "fr", "de", "de"],
      capabilities: ["chat", "instructions", "tools", "json"],
      summaryDe: "Kleines,   sparsames Sprachmodell.",
      summaryEn: "A small, efficient language model.",
      releasedOn: "2025-12-02",
    };
    const v0 = await version();
    const saved = await ops.put(URL_OF, { ...FIELDS, ...DETAILS });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().models[0]).toMatchObject({
      ...DETAILS,
      languages: ["en", "fr", "de"],
      summaryDe: "Kleines, sparsames Sprachmodell.",
    });
    expect(saved.json()).toMatchObject({ refetch: false });
    expect(saved.json().version).toBeGreaterThan(v0);
    const log = await audit(ops.id);
    expect(log.at(-1)!.detail).toMatchObject({
      changed: [
        "version",
        "parameterCount",
        "quantization",
        "contextTokens",
        "languages",
        "capabilities",
        "summaryDe",
        "summaryEn",
        "releasedOn",
      ],
      refetch: false,
      version: "25.12",
      languages: ["en", "fr", "de"],
    });
    // Saved again unchanged: nothing changed (also the lists).
    await ops.put(URL_OF, { ...FIELDS, ...DETAILS });
    expect((await audit(ops.id)).at(-1)!.detail).toMatchObject({ changed: [] });
    // Emptied again: null and empty lists.
    const cleared = (
      await ops.put(URL_OF, {
        ...FIELDS,
        version: "",
        summaryDe: " ",
        releasedOn: null,
        languages: [],
        capabilities: [],
      })
    ).json();
    expect(cleared.models[0]).toMatchObject({
      version: null,
      summaryDe: null,
      releasedOn: null,
      languages: [],
      capabilities: [],
    });

    const bad = async (patch: Record<string, unknown>) => (await ops.put(URL_OF, { ...FIELDS, ...patch })).statusCode;
    expect(await bad({ version: "two words" })).toBe(400);
    expect(await bad({ parameterCount: 3.4 })).toBe(400);
    expect(await bad({ parameterCount: 1000 })).toBe(400);
    expect(await bad({ quantization: "Q4 K M" })).toBe(400);
    expect(await bad({ contextTokens: 100 })).toBe(400);
    expect(await bad({ languages: ["German"] })).toBe(400);
    expect(await bad({ capabilities: ["mind_reading"] })).toBe(400);
    expect(await bad({ summaryDe: "<b>fett</b>" })).toBe(400);
    expect(await bad({ summaryEn: "x".repeat(401) })).toBe(400);
    expect(await bad({ releasedOn: "02.12.2025" })).toBe(400);
  });

  it("says the portal is outdated only for its format rule; another rule of the portal is the value's mistake", async () => {
    const ops = await member(["operations"]);
    await sql`alter table companion_models add constraint companion_models_test_rule check (display_name <> 'Not this name')`;
    try {
      const res = await ops.post("/api/companion-models", {
        ...MODEL,
        id: "test-rule-model",
        displayName: "Not this name",
      });
      expect([res.statusCode, res.json().error]).toEqual([400, "validation_failed"]);
    } finally {
      await sql`alter table companion_models drop constraint companion_models_test_rule`;
    }
  });

  it("says the portal is outdated while its table is missing", async () => {
    const ops = await member(["operations"]);
    await sql`alter table companion_models rename to companion_models_away`;
    try {
      const res = await ops.get("/api/companion-models");
      expect([res.statusCode, res.json().error]).toEqual([409, "portal_outdated"]);
      expect((await ops.post("/api/companion-models", MODEL)).json().error).toBe("portal_outdated");
      expect((await ops.put(URL_OF, FIELDS)).json().error).toBe("portal_outdated");
      expect((await ops.post(`${URL_OF}/listed`, { listed: true })).json().error).toBe("portal_outdated");
      expect((await ops.post(`${URL_OF}/refetch`, {})).json().error).toBe("portal_outdated");
      expect((await ops.del(URL_OF)).json().error).toBe("portal_outdated");
    } finally {
      await sql`alter table companion_models_away rename to companion_models`;
    }
  });
});
