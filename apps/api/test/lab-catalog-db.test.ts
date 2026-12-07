/**
 * Lab → Catalogue (the portal's ADR 0493 K4c): the environments' catalogue kept in the console's tables.
 * The portal's update writes its stock there (here as it would); an entry is checked by its kind, a
 * newer template is only offered, and new resolutions use the catalogue as it is kept.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { loadCatalog } from "../src/lab-catalog-db.js";
import { CODE_CATALOG, resolveEnvironment, type EnvSpec } from "../src/lab-catalog.js";
import { connect } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

const config = { ...loadConfig(), logLevel: "silent" as const, consoleKey: Buffer.alloc(32, 9) };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
const origin = config.origin;
let n = 0;
const spec = {
  base: "php-8.4",
  blocks: ["composer"],
  resources: "S",
  lifecycle: "session",
  preview: { kind: "web-http" },
  tests: [],
} as EnvSpec;

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
  await sql`delete from lab_env_catalog`;
  await sql`delete from lab_env_catalog_templates`;
  // The stock as the portal's update writes it (its catalog-db.ts importCatalogTemplates).
  const entries = [
    ...CODE_CATALOG.bases.map((b, i) => ["base", b.key, i, b] as const),
    ...CODE_CATALOG.blocks.map((b, i) => ["block", b.key, i, b] as const),
    ...Object.entries(CODE_CATALOG.resources).map(([k, r], i) => ["resource", k, i, r] as const),
    ...Object.entries(CODE_CATALOG.renamed).map(([k, to], i) => ["alias", k, i, { to }] as const),
  ];
  for (const [kind, key, position, data] of entries) {
    await sql`insert into lab_env_catalog_templates (kind, key, position, data, hash)
      values (${kind}, ${key}, ${position}, ${JSON.stringify(data)}::text::json, ${"0".repeat(16)})`;
    await sql`insert into lab_env_catalog (kind, key, position, data, template_hash)
      values (${kind}, ${key}, ${position}, ${JSON.stringify(data)}::text::json, ${"0".repeat(16)})`;
  }
});
afterAll(async () => {
  await sql`delete from lab_env_catalog`;
  await sql`delete from lab_env_catalog_templates`;
  await app.close();
  await end();
});

async function member(roles: Role[]) {
  const email = `cat${++n}-${Date.now()}@example.test`;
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

describe("the environment catalogue", () => {
  it("is the stock until changed here, and new resolutions use it as kept", async () => {
    expect(resolveEnvironment(spec, await loadCatalog(sql)).hash).toBe(resolveEnvironment(spec, CODE_CATALOG).hash);
    const content = await member(["content"]);
    const auditor = await member(["auditor"]);
    const view = (await auditor.get("/api/lab/catalog")).json();
    expect(view.entries.filter((e: { kind: string }) => e.kind === "base")).toHaveLength(CODE_CATALOG.bases.length);

    const composer = CODE_CATALOG.blocks.find((b) => b.key === "composer")!;
    const changed = { ...composer, recipe: { "*": ["RUN echo composer from the console"] } };
    expect((await auditor.put("/api/lab/catalog/block/composer", { data: changed })).statusCode).toBe(403);
    const put = await content.put("/api/lab/catalog/block/composer", { data: changed });
    expect(put.statusCode, put.body).toBe(200);
    expect(resolveEnvironment(spec, await loadCatalog(sql)).dockerfile).toContain("RUN echo composer from the console");
    // The checks: by kind, and a block's own key is its entry's.
    expect(
      (await content.put("/api/lab/catalog/block/composer", { data: { ...changed, kind: "magic" } })).json().error,
    ).toBe("lab_catalog_invalid");
    expect((await content.put("/api/lab/catalog/block/other", { data: changed })).json().error).toBe(
      "lab_catalog_key_mismatch",
    );

    // A template newer than the entry is offered, and taken only when asked.
    await sql`update lab_env_catalog_templates set hash = ${"1".repeat(16)} where kind = 'block' and key = 'composer'`;
    const offered = (await content.get("/api/lab/catalog"))
      .json()
      .entries.find((e: { key: string }) => e.key === "composer");
    expect(offered.templateNewer).toBe(true);
    expect((await content.post("/api/lab/catalog/block/composer/take-template")).statusCode).toBe(200);
    expect(resolveEnvironment(spec, await loadCatalog(sql)).dockerfile).not.toContain("from the console");

    // Archived: gone from the catalogue new environments are made from.
    expect((await content.post("/api/lab/catalog/base/go-1.25/archive", { archived: true })).statusCode).toBe(200);
    expect((await loadCatalog(sql)).bases.some((b) => b.key === "go-1.25")).toBe(false);
    expect((await content.post("/api/lab/catalog/base/go-1.25/archive", { archived: false })).statusCode).toBe(200);
  });
});
