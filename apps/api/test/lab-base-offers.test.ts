/*
 * The monthly offer of newer bases (ADR 0017) against a stand-in registry: an offer for a base whose tag has a newer
 * build at least a week old, none for a younger one or an unchanged one, and taking it makes a new version.
 */
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { checkBases } from "../src/lab-base-offers.js";
import type { Fetcher } from "../src/registry.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";

const config = { ...loadConfig(), logLevel: "silent" as const };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
const now = new Date("2026-12-01T12:00:00Z");
const digest = (c: string) => `sha256:${c.repeat(64)}`;
const b64 = (s: string) => Buffer.from(s).toString("base64");

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
});
afterAll(async () => {
  await app.close();
  await end();
});

async function member(roles: Role[]) {
  const email = `bases-${randomUUID().slice(0, 8)}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, "Bases", roles);
  const origin = config.origin;
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    post: (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
  };
}

/** A platform image with one version on the given base. */
async function image(from: string) {
  const key = `b-${randomUUID().slice(0, 8)}`;
  const [i] = await sql<
    { id: string }[]
  >`insert into platform.lab_images (key, title) values (${key}, ${key}) returning id`;
  const recipe = { files: { Dockerfile: b64(`FROM ${from}\nRUN echo hi\n`) }, smoke: "true" };
  await sql`
    insert into platform.lab_image_versions (image_id, number, recipe, recipe_hash, size_bytes)
    values (${i!.id}, 1, ${sql.json(recipe)}, ${"e".repeat(16)}, 30)`;
  return { id: i!.id, key };
}

/** The registry: each tag's digest now and when it was built. */
const registry =
  (tags: Record<string, { digest: string; built: string }>): Fetcher =>
  async (url) => {
    if (url.endsWith("/v2/")) return new Response("", { status: 200 });
    const m = /\/v2\/(.+)\/manifests\/([^/]+)$/.exec(url);
    const tag = m && tags[`${m[1]}:${m[2]}`];
    if (tag)
      return Response.json(
        { config: { digest: `cfg-${m![1]}:${m![2]}` } },
        { headers: { "docker-content-digest": tag.digest } },
      );
    const b = /\/blobs\/cfg-(.+)$/.exec(url);
    if (b && tags[b[1]!]) return Response.json({ created: tags[b[1]!]!.built });
    return new Response("", { status: 404 });
  };

describe("newer bases", () => {
  it("offers a settled newer build, not a young one nor the same, and taking it makes a new version", async () => {
    const behind = await image(`debian:trixie-slim@${digest("1")}`);
    const young = await image(`python:3.12-slim@${digest("3")}`);
    const same = await image(`golang:1.27@${digest("5")}`);
    const fetch = registry({
      "library/debian:trixie-slim": { digest: digest("2"), built: "2026-11-20T00:00:00Z" },
      "library/python:3.12-slim": { digest: digest("4"), built: "2026-11-29T00:00:00Z" },
      "library/golang:1.27": { digest: digest("5"), built: "2026-10-01T00:00:00Z" },
    });
    const r = await checkBases(db, fetch, { force: true, now });
    expect(r.ran).toBe(true);
    const offers = await sql<{ imageId: string; offeredRef: string }[]>`
      select image_id, offered_ref from admin.lab_base_offers where image_id in (${behind.id}, ${young.id}, ${same.id})`;
    expect(offers).toEqual([{ imageId: behind.id, offeredRef: `debian:trixie-slim@${digest("2")}` }]);
    // Not due again by itself within the month.
    expect((await checkBases(db, fetch, { now })).ran).toBe(false);

    const staff = await member(["operations"]);
    const view = (await staff.get("/api/lab/base-offers")).json();
    expect(view.offers.find((o: { key: string }) => o.key === behind.key)).toMatchObject({
      versionNumber: 1,
      security: false,
    });
    const taken = await staff.post(`/api/lab/images/${behind.id}/take-base`, {
      currentRef: `debian:trixie-slim@${digest("1")}`,
    });
    expect(taken.statusCode).toBe(201);
    expect(taken.json().number).toBe(2);
    const [v2] = await sql<{ recipe: { files: { Dockerfile: string } } }[]>`
      select recipe from platform.lab_image_versions where image_id = ${behind.id} and number = 2`;
    expect(Buffer.from(v2!.recipe.files.Dockerfile, "base64").toString()).toBe(
      `FROM debian:trixie-slim@${digest("2")}\nRUN echo hi\n`,
    );
    // Taken once; the next look offers nothing for the new version.
    expect(
      (await staff.post(`/api/lab/images/${behind.id}/take-base`, { currentRef: `debian:trixie-slim@${digest("1")}` }))
        .statusCode,
    ).toBe(404);
    await checkBases(db, fetch, { force: true, now });
    const open = await sql`select 1 from admin.lab_base_offers where image_id = ${behind.id} and taken_at is null`;
    expect(open).toHaveLength(0);
  });

  it("lets auditors read the offers, and only operations and administrators take one", async () => {
    const auditor = await member(["auditor"]);
    expect((await auditor.get("/api/lab/base-offers")).statusCode).toBe(200);
    expect((await auditor.post(`/api/lab/images/${randomUUID()}/take-base`, { currentRef: "x" })).statusCode).toBe(403);
  });
});
