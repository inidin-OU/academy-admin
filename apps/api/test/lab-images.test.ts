/**
 * The image builder (the portal's ADR 0493, plan step K3): images as recipes, their versions (never
 * changed), a newer template only when asked, which version each node is to have, a rebuild,
 * archiving, and a node's build proxy. The portal's part (the nodes' builds) is tested there.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { heldState, nodeState, recipeHash, recipeOf } from "../src/lab-images.js";
import { connect } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

const config = { ...loadConfig(), logLevel: "silent" as const, consoleKey: Buffer.alloc(32, 9) };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
const origin = config.origin;
let n = 0;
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
  const email = `img${++n}-${Date.now()}@example.test`;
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

describe("a recipe", () => {
  it("hashes as the portal does, and holds a Dockerfile, each file once, at most 1 MB", () => {
    const files = { Dockerfile: b64("FROM scratch\n"), "etc/a.txt": b64("a") };
    const lines = ["./Dockerfile", "./etc/a.txt"]
      .map(
        (p, i) =>
          `${createHash("sha256")
            .update(i ? "a" : "FROM scratch\n")
            .digest("hex")}  ${p}\n`,
      )
      .join("");
    expect(recipeHash(files)).toBe(createHash("sha256").update(lines).digest("hex").slice(0, 16));
    expect(recipeOf({ files: [{ path: "Dockerfile", text: "FROM scratch\n" }], smoke: "" })).toMatchObject({
      recipe: { files: { Dockerfile: b64("FROM scratch\n") }, smoke: null },
      bytes: 13,
    });
    expect(() => recipeOf({ files: [{ path: "a.txt", text: "x" }], smoke: null })).toThrow(
      expect.objectContaining({ code: "lab_image_no_dockerfile" }),
    );
    expect(() =>
      recipeOf({
        files: [
          { path: "Dockerfile", text: "a" },
          { path: "Dockerfile", text: "b" },
        ],
        smoke: null,
      }),
    ).toThrow(expect.objectContaining({ code: "lab_image_file_twice" }));
    expect(() =>
      recipeOf({
        files: [{ path: "Dockerfile", base64: randomBytes(1024 * 1024 + 1).toString("base64") }],
        smoke: null,
      }),
    ).toThrow(expect.objectContaining({ code: "lab_image_too_large" }));
  });

  it("gives a node's state as the portal hands its builds out", () => {
    const row = {
      wanted: 2,
      active: 1,
      buildNumber: null,
      rebuildRequestedAt: null,
      buildStartedAt: null,
      buildFinishedAt: null,
      buildOk: null,
      buildLog: null,
      builtAt: null,
      sizeMb: null,
    };
    const now = Date.now();
    expect(nodeState(row)).toBe("waiting");
    expect(nodeState({ ...row, buildNumber: 2, buildStartedAt: new Date(now - 60_000) })).toBe("building");
    // Without an answer for 90 minutes the build is lost: waiting again.
    expect(nodeState({ ...row, buildNumber: 2, buildStartedAt: new Date(now - 91 * 60_000) })).toBe("waiting");
    const failed = {
      ...row,
      buildNumber: 2,
      buildStartedAt: new Date(now - 60_000),
      buildFinishedAt: new Date(),
      buildOk: false,
    };
    expect(nodeState(failed)).toBe("failed");
    expect(nodeState({ ...row, active: 2 })).toBe("active");
    expect(nodeState({ ...row, wanted: null })).toBe("removing");
  });

  it("gives a held version's state as the portal hands held builds out (ADR 0014, 0020)", () => {
    const now = Date.now();
    const row = { buildStartedAt: new Date(now - 60_000), buildFinishedAt: null, buildOk: null };
    expect(heldState(row)).toBe("building");
    // Without an answer past the lease the portal hands it out again: waiting.
    expect(heldState({ ...row, buildStartedAt: new Date(now - 91 * 60_000) })).toBe("waiting");
    expect(heldState({ ...row, buildFinishedAt: new Date(now), buildOk: true })).toBe("built");
    // A failed one stays failed: the portal never hands it out again by itself.
    expect(
      heldState({
        ...row,
        buildStartedAt: new Date(now - 91 * 60_000),
        buildFinishedAt: new Date(now),
        buildOk: false,
      }),
    ).toBe("failed");
  });
});

describe("the image builder", () => {
  it("makes images, versions and choices for nodes, for operations only to change", async () => {
    const ops = await member(["operations"]);
    const auditor = await member(["auditor"]);
    const key = `py${Date.now().toString(36)}`;
    // A template as the portal's update writes it.
    const tplFiles = { Dockerfile: b64("FROM python:3.12-slim\n") };
    await sql`
      insert into lab_image_templates (key, recipe, recipe_hash, size_bytes)
      values (${key}, ${sql.json({ files: tplFiles, smoke: "python3 -V" })}, ${recipeHash(tplFiles)}, 22)`;
    const [node] = await sql<{ id: string }[]>`
      insert into lab_nodes (name, token_hash, status) values (${`img-${key}`}, ${randomBytes(16).toString("hex")}, 'active')
      returning id`;

    expect((await auditor.post("/api/lab/images", { key, title: key, template: key })).statusCode).toBe(403);
    const made = await ops.post("/api/lab/images", { key, title: "Python", template: key });
    expect(made.statusCode).toBe(201);
    const id = made.json().id as string;
    expect((await ops.post("/api/lab/images", { key, title: "again", template: key })).json().error).toBe(
      "lab_image_key_taken",
    );
    let image = (await auditor.get("/api/lab/images")).json().images.find((i: { id: string }) => i.id === id);
    expect(image).toMatchObject({ key, title: "Python", templateKey: key, templateNewer: false, nodes: [] });
    expect(image.versions).toHaveLength(1);

    // A new version from the first one's files; the first stays as it was.
    const v1 = (await auditor.get(`/api/lab/images/${id}/versions/1`)).json();
    expect(v1).toMatchObject({ smoke: "python3 -V", files: [{ path: "Dockerfile", text: "FROM python:3.12-slim\n" }] });
    const two = await ops.post(`/api/lab/images/${id}/versions`, {
      files: [...v1.files, { path: "requirements.txt", text: "numpy\n" }],
      smoke: "python3 -c 'import numpy'",
    });
    expect(two.json().number).toBe(2);
    expect((await ops.post(`/api/lab/images/${id}/versions`, { files: [{ path: "../x", text: "" }] })).statusCode).toBe(
      400,
    );

    // A node is to have v2; then a rebuild; then off it again.
    expect((await ops.put(`/api/lab/images/${id}/nodes/${node!.id}`, { version: 2 })).statusCode).toBe(200);
    image = (await ops.get("/api/lab/images")).json().images.find((i: { id: string }) => i.id === id);
    expect(image.nodes).toMatchObject([
      { nodeId: node!.id, wanted: 2, active: null, state: "waiting", outdated: false },
    ]);
    expect((await ops.post(`/api/lab/images/${id}/nodes/${node!.id}/rebuild`)).statusCode).toBe(200);
    const [asked] = await sql`select rebuild_requested_at from lab_node_images where node_id = ${node!.id}`;
    expect(asked!.rebuildRequestedAt).toBeInstanceOf(Date);
    expect((await ops.put(`/api/lab/images/${id}/nodes/${node!.id}`, { version: 9 })).statusCode).toBe(404);

    // A newer template is an offer: shown, and taken only when asked.
    const newer = { Dockerfile: b64("FROM python:3.13-slim\n") };
    await sql`update lab_image_templates set recipe = ${sql.json({ files: newer, smoke: null })}, recipe_hash = ${recipeHash(newer)}
      where key = ${key}`;
    image = (await ops.get("/api/lab/images")).json().images.find((i: { id: string }) => i.id === id);
    expect(image).toMatchObject({ templateNewer: true, versions: [{ number: 2 }, { number: 1 }] });
    expect((await ops.post(`/api/lab/images/${id}/take-template`)).json().number).toBe(3);
    image = (await ops.get("/api/lab/images")).json().images.find((i: { id: string }) => i.id === id);
    expect(image.templateNewer).toBe(false);
    expect(image.nodes[0]).toMatchObject({ wanted: 2, outdated: true });

    // Archived only once no node is to have it.
    expect((await ops.post(`/api/lab/images/${id}/archive`, { archived: true })).json().error).toBe("lab_image_in_use");
    await ops.put(`/api/lab/images/${id}/nodes/${node!.id}`, { version: null });
    expect((await ops.post(`/api/lab/images/${id}/archive`, { archived: true })).statusCode).toBe(200);
    expect(
      (await ops.post(`/api/lab/images/${id}/versions`, { files: [{ path: "Dockerfile", text: "x" }] })).json().error,
    ).toBe("lab_image_archived");

    // The node's build proxy: http(s)://host[:port] or none.
    expect((await ops.put(`/api/lab/nodes/${node!.id}/build-proxy`, { proxy: "ftp://x" })).json().error).toBe(
      "lab_build_proxy",
    );
    expect(
      (await ops.put(`/api/lab/nodes/${node!.id}/build-proxy`, { proxy: "http://proxy.internal:3128" })).statusCode,
    ).toBe(200);
    expect(
      (await auditor.get("/api/lab/images")).json().nodes.find((x: { id: string }) => x.id === node!.id).buildProxy,
    ).toBe("http://proxy.internal:3128");
    await ops.put(`/api/lab/nodes/${node!.id}/build-proxy`, { proxy: "" });
    const [proxy] = await sql`select build_proxy from lab_nodes where id = ${node!.id}`;
    expect(proxy!.buildProxy).toBeNull();

    await sql`update lab_nodes set status = 'removed' where id = ${node!.id}`;
  });
});

describe("Lab → Nodes: what is on a node", () => {
  it("counts the images a node runs and is to have, per pool too, and reads them again on refresh", async () => {
    const ops = await member(["operations"]);
    const auditor = await member(["auditor"]);
    const key = `nl${Date.now().toString(36)}`;
    const [node] = await sql<{ id: string }[]>`
      insert into lab_nodes (name, token_hash, status, last_seen_at) values (${`live-${key}`}, ${randomBytes(16).toString("hex")}, 'active', now())
      returning id`;
    const images: string[] = [];
    for (const k of [`${key}a`, `${key}b`]) {
      const recipe = { files: [{ path: "Dockerfile", text: "FROM alpine:3.20\n" }] };
      const made = await ops.post("/api/lab/images", { key: k, title: k, recipe });
      expect(made.statusCode).toBe(201);
      images.push(made.json().id);
      await ops.put(`/api/lab/images/${made.json().id}/nodes/${node!.id}`, { version: 1 });
    }
    // The first one built and running, as the portal notes a node's answer; the second still waiting.
    await sql`
      update lab_node_images set active_version = wanted_version, build_version = wanted_version, build_started_at = now(),
        build_finished_at = now(), build_ok = true, built_at = now(), size_mb = 42
      where node_id = ${node!.id} and image_id = ${images[0]!}`;

    const listed = (await auditor.get("/api/lab/nodes")).json().nodes.find((x: { id: string }) => x.id === node!.id);
    expect(listed).toMatchObject({ images: 1, imagesWanted: 2 });
    expect(listed.imageList).toMatchObject([
      { key: `${key}a`, own: false, wanted: 1, active: 1, state: "active", sizeMb: 42 },
      { key: `${key}b`, own: false, wanted: 1, active: null, state: "waiting" },
    ]);
    const shared = (await auditor.get("/api/lab/pools")).json().pools.find((p: { pool: unknown }) => p.pool === null);
    expect(shared.images).toBeGreaterThanOrEqual(1);

    // Without the probe's client certificate (as here): the images, and why the host wasn't read.
    const refreshed = await auditor.post(`/api/lab/nodes/${node!.id}/refresh`);
    expect(refreshed.statusCode).toBe(200);
    expect(refreshed.json()).toMatchObject({ live: null, why: "no_probe_certificate" });
    expect(refreshed.json().images).toHaveLength(2);
    expect((await auditor.post(`/api/lab/nodes/${randomUUID()}/refresh`)).statusCode).toBe(404);

    for (const id of images) await ops.put(`/api/lab/images/${id}/nodes/${node!.id}`, { version: null });
    await sql`delete from lab_node_images where node_id = ${node!.id}`;
    await sql`update lab_nodes set status = 'removed' where id = ${node!.id}`;
  });
});

describe("held versions (ADR 0014, 0020)", () => {
  it("shows the older versions a node keeps for running courses, and builds a failed one again on request", async () => {
    const ops = await member(["operations"]);
    const auditor = await member(["auditor"]);
    const key = `hd${Date.now().toString(36)}`;
    const [node] = await sql<{ id: string }[]>`
      insert into lab_nodes (name, token_hash, status, last_seen_at) values (${`held-${key}`}, ${randomBytes(16).toString("hex")}, 'active', now())
      returning id`;
    const made = await ops.post("/api/lab/images", {
      key,
      title: key,
      recipe: { files: [{ path: "Dockerfile", text: "FROM alpine:3.20\n" }] },
    });
    const id = made.json().id as string;
    for (const text of ["FROM alpine:3.21\n", "FROM alpine:3.22\n"])
      await ops.post(`/api/lab/images/${id}/versions`, { files: [{ path: "Dockerfile", text }] });
    await ops.put(`/api/lab/images/${id}/nodes/${node!.id}`, { version: 3 });
    await sql`
      update lab_node_images set active_version = wanted_version, build_version = wanted_version, build_started_at = now(),
        build_finished_at = now(), build_ok = true, built_at = now(), size_mb = 40
      where node_id = ${node!.id} and image_id = ${id}`;
    // As the portal writes them: v2 built for a running course, v1's build failed.
    const versions = await sql<{ id: string; number: number }[]>`
      select id, number from lab_image_versions where image_id = ${id}`;
    const v = (k: number) => versions.find((x) => x.number === k)!.id;
    await sql`
      insert into lab_node_image_holds (node_id, version_id, build_started_at, build_finished_at, build_ok, build_log, built_at, size_mb)
      values (${node!.id}, ${v(2)}, now(), now(), true, 'ok', now(), 38),
             (${node!.id}, ${v(1)}, now(), now(), false, 'apk: no such package', null, null)`;

    const image = (await auditor.get("/api/lab/images")).json().images.find((i: { id: string }) => i.id === id);
    expect(image.nodes[0].held).toMatchObject([
      { number: 2, state: "built", sizeMb: 38 },
      { number: 1, state: "failed", log: "apk: no such package", builtAt: null },
    ]);
    const listed = (await auditor.get("/api/lab/nodes")).json().nodes.find((x: { id: string }) => x.id === node!.id);
    expect(listed.imageList[0].held).toEqual([
      { number: 2, state: "built" },
      { number: 1, state: "failed" },
    ]);

    // Build again: for operations only, only a failed one; its row goes, so the portal hands the build out anew.
    const retry = (k: number) => `/api/lab/images/${id}/nodes/${node!.id}/held/${k}/retry`;
    expect((await auditor.post(retry(1))).statusCode).toBe(403);
    expect((await ops.post(retry(2))).json().error).toBe("lab_image_held_not_failed");
    const done = await ops.post(retry(1));
    expect(done.statusCode).toBe(200);
    expect(done.json().images.find((i: { id: string }) => i.id === id).nodes[0].held).toMatchObject([{ number: 2 }]);
    const left = await sql`select version_id from lab_node_image_holds where node_id = ${node!.id}`;
    expect(left.map((r) => r.versionId)).toEqual([v(2)]);
    expect((await ops.post(retry(1))).json().error).toBe("lab_image_held_not_failed");

    await sql`delete from lab_node_image_holds where node_id = ${node!.id}`;
    await ops.put(`/api/lab/images/${id}/nodes/${node!.id}`, { version: null });
    await sql`delete from lab_node_images where node_id = ${node!.id}`;
    await sql`update lab_nodes set status = 'removed' where id = ${node!.id}`;
  });
});
