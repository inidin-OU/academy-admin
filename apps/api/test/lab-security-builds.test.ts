/*
 * A lab image's security state (ADR 0028) against a stand-in registry and OSV: an image with an old package shows the
 * finding; "Build security state" makes a new version on the base's newest build, assigns nothing, and once a node
 * reports the new version's packages the check says the finding is fixed there. A node keeps running the old version
 * until someone takes the new one on.
 */
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { makeSecurityBuild, refreshBases } from "../src/lab-security-builds.js";
import type { Fetcher } from "../src/registry.js";
import { checkBuild, verdict } from "../src/security-build-check.js";
import { runWatch } from "../src/security-watch.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";

const config = { ...loadConfig(), logLevel: "silent" as const };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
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
  const email = `secbuild-${randomUUID().slice(0, 8)}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, "Security builds", roles);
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

/** The registry: debian:trixie-slim stands for digest 2 now. */
const registry: Fetcher = async (url) => {
  if (url.endsWith("/v2/")) return new Response("", { status: 200 });
  if (url.endsWith("/library/debian/manifests/trixie-slim"))
    return Response.json({ config: { digest: "cfg" } }, { headers: { "docker-content-digest": digest("2") } });
  if (url.endsWith("/blobs/cfg")) return Response.json({ created: "2026-12-09T00:00:00Z" });
  return new Response("", { status: 404 });
};

/** OSV: lodash 4.17.20 has one high advisory, fixed in 4.17.21; nothing else has any. */
const osv: Fetcher = async (url, init) => {
  const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  if (url.endsWith("/querybatch")) {
    const { queries } = JSON.parse(String(init?.body)) as { queries: { package: { name: string }; version: string }[] };
    return reply({
      results: queries.map((q) =>
        q.package.name === "lodash" && q.version === "4.17.20" ? { vulns: [{ id: "GHSA-u5-1" }] } : {},
      ),
    });
  }
  if (url.includes("/vulns/GHSA-u5-1"))
    return reply({
      id: "GHSA-u5-1",
      summary: "Prototype pollution",
      database_specific: { severity: "HIGH" },
      affected: [
        {
          package: { ecosystem: "npm", name: "lodash" },
          ranges: [{ events: [{ introduced: "0" }, { fixed: "4.17.21" }] }],
        },
      ],
    });
  return new Response("not here", { status: 404 });
};
const watchDeps = { fetch: osv, send: async () => undefined, page: "https://admin.academy.test/security" };
const lodash = (version: string) => [{ kind: "package", ecosystem: "npm", name: "lodash", version }];

describe("security builds", () => {
  it("moves pinned bases to their tag's build now and leaves unknown registries alone", async () => {
    const from = `FROM debian:trixie-slim@${digest("1")}\nFROM example.org/x:1@${digest("3")}\nRUN true\n`;
    const r = await refreshBases(from, registry);
    expect(r.bases).toEqual([{ from: `debian:trixie-slim@${digest("1")}`, to: `debian:trixie-slim@${digest("2")}` }]);
    expect(r.dockerfile).toBe(
      `FROM debian:trixie-slim@${digest("2")}\nFROM example.org/x:1@${digest("3")}\nRUN true\n`,
    );
  });

  it("says per target whether the new version still has it", () => {
    const targets = [
      { advisory: "A", package: "p", version: "1", severity: "high" },
      { advisory: "B", package: "q", version: "1", severity: "low" },
    ];
    expect(
      verdict(
        targets,
        [
          { advisory: "B", package: "q", version: "2" },
          { advisory: "C", package: "r", version: "1" },
        ],
        2,
      ),
    ).toEqual({
      findings: [
        { advisory: "A", package: "p", severity: "high", fixed: true, now: null },
        { advisory: "B", package: "q", severity: "low", fixed: false, now: "2" },
      ],
      other: 1,
      nodes: 2,
    });
  });

  it("builds a security state, checks it once reported, and assigns nothing", async () => {
    await sql`delete from lab_image_packages`;
    await db.admin`delete from admin.security_findings`;
    await db.admin`update admin.security_watch set started_at = null, finished_at = null, error = null`;
    const key = `s-${randomUUID().slice(0, 8)}`;
    const [image] = await sql<{ id: string }[]>`
      insert into platform.lab_images (key, title) values (${key}, ${key}) returning id`;
    const recipe = {
      files: { Dockerfile: b64(`FROM debian:trixie-slim@${digest("1")}\nRUN npm i lodash\n`) },
      smoke: null,
    };
    const [v1] = await sql<{ id: string }[]>`
      insert into platform.lab_image_versions (image_id, number, recipe, recipe_hash, size_bytes)
      values (${image!.id}, 1, ${sql.json(recipe)}, ${"e".repeat(16)}, 40) returning id`;
    const [node] = await sql<{ id: string }[]>`
      insert into lab_nodes (name, token_hash, status) values (${`sb-${key}`}, ${`h-${key}`}, 'active') returning id`;
    await sql`insert into lab_node_images (node_id, image_id, wanted_version, active_version)
      values (${node!.id}, ${image!.id}, ${v1!.id}, ${v1!.id})`;
    await sql`insert into lab_image_packages (node_id, version_id, items)
      values (${node!.id}, ${v1!.id}, ${JSON.stringify(lodash("4.17.20"))}::text::jsonb)`;
    await runWatch(db, watchDeps, { force: true });

    // The finding on v1 offers the build; an auditor reads, but doesn't build.
    const auditor = await member(["auditor"]);
    const seen = (await auditor.get("/api/lab/security-builds")).json();
    expect(Object.values(seen.imageOf)).toContainEqual({ id: image!.id, key });
    expect((await auditor.post(`/api/lab/images/${image!.id}/security-build`, {})).statusCode).toBe(403);

    const made = await makeSecurityBuild(db, registry, image!.id, randomUUID());
    expect(made).toMatchObject({ number: 2, targets: 1 });
    const [v2] = await sql<{ id: string; recipe: { files: { Dockerfile: string } } }[]>`
      select id, recipe from platform.lab_image_versions where image_id = ${image!.id} and number = 2`;
    expect(Buffer.from(v2!.recipe.files.Dockerfile, "base64").toString()).toContain(`@${digest("2")}`);

    // Nothing reported yet: nothing to check. The node still is to run v1.
    expect(await checkBuild(db, osv, v2!.id)).toBe("none");
    const staff = await member(["operations"]);
    const before = (await staff.get("/api/lab/security-builds")).json();
    expect(before.builds.find((b: { versionId: string }) => b.versionId === v2!.id)).toMatchObject({
      number: 2,
      fromNumber: 1,
      result: null,
      nodes: [{ nodeId: node!.id, wanted: 1, state: "waiting" }],
    });

    // The node built it beside v1 and reported its packages: the check finds the finding fixed.
    await sql`insert into lab_node_image_holds (node_id, version_id, build_finished_at, build_ok, built_at)
      values (${node!.id}, ${v2!.id}, now(), true, now())`;
    await sql`insert into lab_image_packages (node_id, version_id, items)
      values (${node!.id}, ${v2!.id}, ${JSON.stringify(lodash("4.17.21"))}::text::jsonb)`;
    const checked = await staff.post(`/api/lab/security-builds/${v2!.id}/check`, {});
    expect(checked.statusCode).toBe(200);
    const build = checked.json().builds.find((b: { versionId: string }) => b.versionId === v2!.id);
    expect(build.result.findings).toEqual([
      { advisory: "GHSA-u5-1", package: "lodash", severity: "high", fixed: true, now: null },
    ]);
    expect(build.nodes[0].state).toBe("built");
    const [wanted] = await sql<{ wanted: string }[]>`
      select wanted_version as wanted from lab_node_images where node_id = ${node!.id} and image_id = ${image!.id}`;
    expect(wanted!.wanted).toBe(v1!.id);
    const audit = await db.admin`select 1 from admin.audit where action = 'lab_image_security_check'`;
    expect(audit.length).toBeGreaterThan(0);
  });
});
