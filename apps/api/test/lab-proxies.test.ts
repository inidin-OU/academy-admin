// The console's lab and proxy routes: the Slack app's sealed secrets, the platform proxies, the standard
// material list and the lab (images, joins, tunnels, sandboxes). The set-up (app, database, refusing proxy,
// staff helper) is in lab-proxies-setup.ts; this file holds the cases.
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { openSecret } from "../src/org-audit.js";
import { currentBases } from "../src/lab-bases.js";
import { asked, config, consoleKey, member, proxy, sql, useLabProxiesApp } from "./lab-proxies-setup.js";

useLabProxiesApp();
// The cases' own counter for unique names (the helpers count in lab-proxies-setup.ts).
let n = 0;

describe("the Slack app", () => {
  it("keeps its secrets sealed, and keeps them when the client id stays", async () => {
    const ops = await member(["operations"]);
    const auditor = await member(["auditor"]);
    const support = await member(["support"]);
    expect((await support.get("/api/slack")).statusCode).toBe(403);
    expect((await auditor.put("/api/slack", { clientId: "1.2" })).statusCode).toBe(403);
    expect((await ops.put("/api/slack", { clientId: "123.456" })).json().error).toBe("slack_secrets_required");

    const saved = (
      await ops.put("/api/slack", {
        clientId: "123.456",
        clientSecret: "client secret 0123456789",
        signingSecret: "signing secret 0123456789",
      })
    ).json();
    expect(saved.slack).toMatchObject({
      configured: true,
      clientId: "123.456",
      eventsUrl: "https://api.academy.test/v1/slack/events",
      redirectUrl: "https://api.academy.test/v1/slack/oauth/callback",
    });
    expect(JSON.stringify(saved)).not.toContain("secret 0123");
    const stored = async () =>
      (
        await sql<
          { clientSecret: Buffer; signingSecret: Buffer; updatedBy: string | null }[]
        >`select client_secret, signing_secret, updated_by from platform_slack`
      )[0]!;
    const first = await stored();
    expect(openSecret(consoleKey, first.clientSecret)).toBe("client secret 0123456789");
    expect(first.updatedBy).toBeNull();

    expect((await auditor.get("/api/slack")).json().slack.clientId).toBe("123.456");
    expect(
      (await ops.put("/api/slack", { clientId: "123.456", signingSecret: "another signing secret" })).statusCode,
    ).toBe(200);
    const second = await stored();
    expect(second.clientSecret.equals(first.clientSecret)).toBe(true);
    expect(openSecret(consoleKey, second.signingSecret)).toBe("another signing secret");
    expect((await ops.put("/api/slack", { clientId: "999.1" })).json().error).toBe("slack_secrets_required");

    expect((await ops.del("/api/slack")).statusCode).toBe(200);
    expect((await ops.get("/api/slack")).json().slack.configured).toBe(false);
  }, 60_000);
});

describe("the proxies", () => {
  it("seals the address, never shows it, orders them and sets the areas", async () => {
    const ops = await member(["operations"]);
    const auditor = await member(["auditor"]);
    const content = await member(["content"]);
    expect((await content.get("/api/proxies")).statusCode).toBe(403);
    expect((await auditor.post("/api/proxies", { name: "A", url: "http://u:p@127.0.0.1:1" })).statusCode).toBe(403);
    expect((await ops.post("/api/proxies", { name: "Bad", url: "ftp://x" })).statusCode).toBe(400);

    const port = (proxy.address() as AddressInfo).port;
    const added = await ops.post("/api/proxies", {
      name: "First",
      url: `http://alice:s%40cret@127.0.0.1:${port}`,
      monthlyRequests: 10,
    });
    expect(added.statusCode).toBe(201);
    expect(added.body).not.toContain("s%40cret");
    expect(added.body).not.toContain("alice");
    await ops.post("/api/proxies", { name: "Second", url: "https://bob:pw@proxy.example.test:8443" });
    const list = (await auditor.get("/api/proxies")).json().proxies;
    const [a, b] = list.proxies as { id: string; name: string; host: string }[];
    expect([a!.name, b!.name, a!.host, b!.host]).toEqual([
      "First",
      "Second",
      `127.0.0.1:${port}`,
      "proxy.example.test:8443",
    ]);
    const [row] = await sql<
      { proxyUrl: Buffer; updatedBy: string | null }[]
    >`select proxy_url, updated_by from platform_proxies where id = ${a!.id}`;
    expect(openSecret(consoleKey, row!.proxyUrl)).toBe(`http://alice:s%40cret@127.0.0.1:${port}/`);
    expect(row!.updatedBy).toBeNull();

    const ordered = (await ops.put("/api/proxies/order", { ids: [b!.id] }))
      .json()
      .proxies.proxies.map((p: { name: string }) => p.name);
    expect(ordered).toEqual(["Second", "First"]);
    expect(
      (await ops.put("/api/proxies/areas", { areas: ["previews", "commons", "commons"] })).json().proxies.areas,
    ).toEqual(["commons", "previews"]);
    expect((await ops.put("/api/proxies/areas", { areas: ["shops"] })).statusCode).toBe(400);

    // Changed without an address: the sealed one stays.
    expect(
      (await ops.put(`/api/proxies/${a!.id}`, { name: "First, renamed", enabled: false, monthlyRequests: 5 }))
        .statusCode,
    ).toBe(200);
    const [kept] = await sql<{ proxyUrl: Buffer }[]>`select proxy_url from platform_proxies where id = ${a!.id}`;
    expect(kept!.proxyUrl.equals(row!.proxyUrl)).toBe(true);

    // The check opens the address and signs in at the proxy with it, also when it is switched off, and counts as a use.
    const checked = await ops.post(`/api/proxies/${a!.id}/check`);
    const check = checked.json();
    expect(check).toMatchObject({ ok: false, detail: expect.stringContaining("407") });
    expect(check.detail).not.toContain("cret");
    expect(asked.at(-1)!.url).toBe("www.wikipedia.org:443");
    expect(asked.at(-1)!.headers["proxy-authorization"]).toBe(
      `Basic ${Buffer.from("alice:s@cret").toString("base64")}`,
    );
    const after = (await ops.get("/api/proxies")).json().proxies;
    expect(after.proxies.find((p: { id: string }) => p.id === a!.id).usedThisMonth).toBe(1);
    expect(after.recent[0]).toMatchObject({
      proxy: "First, renamed",
      host: "www.wikipedia.org",
      reason: "check",
      area: "commons",
    });

    expect((await ops.del(`/api/proxies/${b!.id}`)).statusCode).toBe(200);
    expect((await ops.del(`/api/proxies/${b!.id}`)).statusCode).toBe(404);
    const log = await sql<{ action: string }[]>`select action from admin.audit where action like 'proxy_%'`;
    expect(log.map((e) => e.action)).toEqual(
      expect.arrayContaining([
        "proxy_added",
        "proxy_ordered",
        "proxy_areas",
        "proxy_changed",
        "proxy_checked",
        "proxy_removed",
      ]),
    );
  }, 60_000);
});

describe("the standard material list", () => {
  it("is the course team's: add, change, archive, and queue pictures only with an OpenAI provider", async () => {
    const content = await member(["content"]);
    const auditor = await member(["auditor"]);
    const ops = await member(["operations"]);
    expect((await ops.get("/api/material-standard")).statusCode).toBe(403);
    expect((await auditor.post("/api/material-standard", { names: { en: "Glue" } })).statusCode).toBe(403);
    expect((await content.post("/api/material-standard", { names: {} })).statusCode).toBe(400);

    const added = await content.post("/api/material-standard", {
      category: "crafting",
      names: { en: "Glue stick", de: "Klebestift" },
      unitPriceCents: 129,
    });
    expect(added.statusCode).toBe(201);
    const id = added.json().entry.id as string;
    expect(added.json().entry).toMatchObject({
      category: "crafting",
      names: { en: "Glue stick", de: "Klebestift", fr: "" },
      unitPriceCents: 129,
      archived: false,
      pictureQueued: false,
    });

    const changed = (
      await content.put(`/api/material-standard/${id}`, {
        category: "office",
        names: { en: "Glue stick" },
        link: "https://shop.example.test/glue",
      })
    ).json().entry;
    expect(changed).toMatchObject({ category: "office", link: "https://shop.example.test/glue", unitPriceCents: null });
    expect((await content.patch(`/api/material-standard/${id}`, { archived: true })).json().entry.archived).toBe(true);
    expect((await content.patch(`/api/material-standard/${id}`, { archived: false })).json().entry.archived).toBe(
      false,
    );

    const list = (await auditor.get("/api/material-standard")).json();
    expect(list.entries.some((e: { id: string }) => e.id === id)).toBe(true);
    expect(list.picturesPossible).toBe(false);
    expect(
      (await content.post("/api/material-standard/pictures/generate", { missing: true, confirm: true })).json().error,
    ).toBe("platform_openai_missing");
    await sql`insert into platform.ai_connections (tenant_id, name, vendor, api_key) values (null, 'OpenAI', 'openai', 'sealed-elsewhere')`;
    expect((await content.post("/api/material-standard/pictures/generate", { confirm: true })).json().error).toBe(
      "validation_failed",
    );
    const queued = (
      await content.post("/api/material-standard/pictures/generate", { ids: [id], confirm: true })
    ).json();
    expect(queued.queued).toBe(1);
    const [row] = await sql<
      { pictureQueued: boolean; updatedBy: string | null }[]
    >`select picture_queued, updated_by from material_standard_entries where id = ${id}`;
    expect(row).toEqual({ pictureQueued: true, updatedBy: null });
    await sql`delete from platform.ai_connections`;
  }, 60_000);
});

describe("the lab", () => {
  it("builds environments for the course team: versions by their choice, images queued for the nodes", async () => {
    const content = await member(["content"]);
    const ops = await member(["operations"]);
    expect((await ops.get("/api/lab/environments")).statusCode).toBe(403);
    expect(
      (await content.get("/api/lab/environments/catalog"))
        .json()
        .catalog.bases.some((b: { key: string }) => b.key === "php-8.4"),
    ).toBe(true);
    expect(
      (
        await content.post("/api/lab/environments/resolve", {
          spec: { base: "php-8.4", blocks: ["pytest"], preview: { kind: "none" } },
        })
      ).json().error,
    ).toBe("env_block_base");

    const spec = { base: "php-8.4", blocks: ["sqlite"], preview: { kind: "web-http" } };
    const created = await content.post("/api/lab/environments", {
      key: `php-${++n}`,
      title: "PHP with SQLite",
      template: true,
      spec,
    });
    expect(created.statusCode).toBe(201);
    const env = created.json().environment;
    expect(env).toMatchObject({
      tenantId: null,
      template: true,
      versions: 1,
      latest: { version: 1, imageStatus: "pending" },
    });
    const [image] = await sql<
      { status: string; dockerfile: string }[]
    >`select status, dockerfile from lab_environment_images where hash = ${env.latest.resolution.hash}`;
    expect(image!.status).toBe("pending");
    // On the php version an active node runs, else `:latest` until one does (ADR 0020).
    const php = (await currentBases(sql)).get("php");
    expect(image!.dockerfile).toContain(`FROM ${php ?? "academy-lab/php:latest"}\n`);
    expect(env.latest.unpinned).toBe(!php);
    expect((await content.post("/api/lab/environments", { key: env.key, title: "Again", spec })).json().error).toBe(
      "env_key_taken",
    );

    expect((await content.post(`/api/lab/environments/${env.id}/versions`, { spec })).json().created).toBe(false);
    const v2 = await content.post(`/api/lab/environments/${env.id}/versions`, {
      spec: { ...spec, blocks: ["sqlite", "composer"] },
    });
    expect(v2.statusCode).toBe(201);
    expect(
      (await content.get(`/api/lab/environments/${env.id}/versions`))
        .json()
        .versions.map((v: { version: number }) => v.version),
    ).toEqual([2, 1]);
    expect(
      (await content.patch(`/api/lab/environments/${env.id}`, { title: "PHP lab" })).json().environment.title,
    ).toBe("PHP lab");

    const hash = v2.json().environment.latest.resolution.hash as string;
    await sql`update lab_environment_images set status = 'failed', error = 'smoke test' where hash = ${hash}`;
    // Each node keeps its own state of the image (the portal's ADR 0493): a rebuild clears it on every node.
    const nodeState = () => sql`select status from lab_node_environment_images where hash = ${hash}`;
    await sql`insert into lab_node_environment_images (node_id, hash, status) values
      (gen_random_uuid(), ${hash}, 'failed'), (gen_random_uuid(), ${hash}, 'ready')`;
    expect((await content.post(`/api/lab/environments/${env.id}/build`)).json().environment.latest).toMatchObject({
      imageStatus: "pending",
      imageError: null,
    });
    expect(await nodeState()).toHaveLength(0);
    await sql`update lab_environment_images set status = 'ready' where hash = ${hash}`;
    await sql`insert into lab_node_environment_images (node_id, hash, status) values (gen_random_uuid(), ${hash}, 'ready')`;
    expect((await content.post(`/api/lab/environments/${env.id}/build`)).json().error).toBe("env_image_ready");
    expect(await nodeState()).toHaveLength(1);
    expect(
      (await content.post(`/api/lab/environments/${env.id}/build`, { force: true })).json().environment.latest
        .imageStatus,
    ).toBe("pending");
    expect(await nodeState()).toHaveLength(0);
  }, 60_000);

  it("lets the course team go on with or stop a play-through", async () => {
    const content = await member(["content"]);
    const auditor = await member(["auditor"]);
    const [t] = await sql<
      { id: string }[]
    >`insert into tenants (slug, name) values (${`lab-${++n}-${Date.now()}`}, 'Lab org') returning id`;
    const [u] = await sql<
      { id: string }[]
    >`insert into users (tenant_id, email, name, roles) values (${t!.id}, ${`t${n}@lab.test`}, 'Tess', '{trainer}') returning id`;
    const [p] = await sql<
      { id: string }[]
    >`insert into lab_projects (tenant_id, owner_id, title, language) values (${t!.id}, ${u!.id}, 'Reference', 'php') returning id`;
    const [r] = await sql<
      { id: string }[]
    >`insert into lab_playthroughs (project_id, kind, status, cost_eur, cost_cap_eur) values (${p!.id}, 'agent', 'waiting', 1.5, 2) returning id`;

    expect(
      (await auditor.get("/api/lab/playthroughs")).json().playthroughs.find((x: { id: string }) => x.id === r!.id),
    ).toMatchObject({ project: "Reference", status: "waiting", costEur: 1.5 });
    // One project's runs, as the link from Reference projects asks for them.
    const [other] = await sql<
      { id: string }[]
    >`insert into lab_projects (tenant_id, owner_id, title, language) values (${t!.id}, ${u!.id}, 'Other', 'php') returning id`;
    await sql`insert into lab_playthroughs (project_id, kind, status) values (${other!.id}, 'control', 'passed')`;
    const only = (await auditor.get(`/api/lab/playthroughs?projectId=${p!.id}`)).json().playthroughs as {
      projectId: string;
    }[];
    expect(only.map((x) => x.projectId)).toEqual([p!.id]);
    expect((await auditor.post(`/api/lab/playthroughs/${r!.id}/resume`, { costCap: 3 })).statusCode).toBe(403);
    expect((await content.post(`/api/lab/playthroughs/${r!.id}/resume`, { costCap: 1 })).json().error).toBe(
      "cost_cap_too_low",
    );
    expect(
      (await content.post(`/api/lab/playthroughs/${r!.id}/resume`, { costCap: 3 })).json().playthrough,
    ).toMatchObject({ status: "queued", costCapEur: 3 });
    expect((await content.post(`/api/lab/playthroughs/${r!.id}/cancel`)).json().playthrough.status).toBe("cancelled");
    expect((await content.post(`/api/lab/playthroughs/${r!.id}/cancel`)).json().error).toBe("lab_playthrough_finished");
  }, 60_000);

  it("shows operations the nodes, pools, joins and old own projects, and lets it drain nodes and make joins", async () => {
    const ops = await member(["operations"]);
    const auditor = await member(["auditor"]);
    const content = await member(["content"]);
    const name = `node-${++n}`;
    const [node] = await sql<
      { id: string }[]
    >`insert into lab_nodes (name, token_hash, last_seen_at, capacity) values (${name}, 'x', now(), ${sql.json({ cpus: 4, memTotalMb: 8000, memFreeMb: 2000, sessions: 2 })}) returning id`;

    expect((await content.get("/api/lab/nodes")).statusCode).toBe(403);
    const listed = (await auditor.get("/api/lab/nodes")).json().nodes.find((x: { id: string }) => x.id === node!.id);
    expect(listed).toMatchObject({ name, up: true, cpus: 4, memUsedPct: 75, sessions: 2, pool: null });
    expect((await auditor.get("/api/lab/pools")).json().pools[0]).toMatchObject({
      pool: null,
      nodesUp: expect.any(Number),
    });
    expect((await auditor.get(`/api/lab/nodes/${node!.id}/history?range=7d`)).json()).toMatchObject({
      node: name,
      step: "minute",
      points: [],
    });
    expect((await auditor.get("/api/lab/own-projects")).json().report).toMatchObject({ projects: expect.any(Number) });

    expect((await auditor.put(`/api/lab/nodes/${node!.id}/status`, { status: "draining" })).statusCode).toBe(403);
    expect((await ops.put(`/api/lab/nodes/${node!.id}/status`, { status: "draining" })).json().node.status).toBe(
      "draining",
    );

    expect((await ops.post("/api/lab/joins", { name: "Not A Name" })).statusCode).toBe(400);
    expect((await ops.post("/api/lab/joins", { name })).json().error).toBe("join_name_taken");
    const { createHash } = await import("node:crypto");
    const hashOf = async (id: string) =>
      (await sql<{ tokenHash: string }[]>`select token_hash from lab_node_joins where id = ${id}`)[0]!.tokenHash;
    try {
      // A self-hoster's tunnel only: the lab node's installer (its own repository, the portal's ADR 0497)
      // with the token and the portal API's host (the installer's default is the private network).
      const tunnelled = await ops.post("/api/lab/joins", { name: `remote-${n}` });
      expect(tunnelled.statusCode).toBe(201);
      expect(tunnelled.json()).toMatchObject({ way: "wireguard" });
      const token = /--tunnel (lj_\S+)$/.exec(tunnelled.json().command)?.[1];
      expect(tunnelled.json().command).toMatch(/^sudo API_HOST=api\.academy\.test \.\/install\.sh --tunnel lj_/);
      expect(tunnelled.json().token).toBe(token);
      expect(await hashOf(tunnelled.json().join.id)).toBe(createHash("sha256").update(token!).digest("hex"));
      expect((await auditor.get("/api/lab/joins")).json()).toMatchObject({ way: "wireguard", door: null });

      // Nodes in the private network (ADR 0213 and its addendum) join only by their pairing (portal ADR 0492, K6):
      // a plain join with a token is refused and makes nothing; the tunnel no longer counts.
      config.labDoor = "https://10.20.30.10:4443";
      const plain = await ops.post("/api/lab/joins", { name: `inside-${n}` });
      expect(plain.statusCode).toBe(400);
      expect(plain.json().error).toBe("lab_pair_required");
      expect(plain.body).not.toContain("lj_");
      expect(await sql`select 1 from lab_node_joins where name = ${`inside-${n}`}`).toHaveLength(0);
      const joins = (await auditor.get("/api/lab/joins")).json();
      expect(joins).toMatchObject({ way: "internal", door: "https://10.20.30.10:4443" });
      expect(JSON.stringify(joins)).not.toContain(token);
      // The door needs no public API address: the refusal is the pairing's, not the address's.
      config.portalApiUrl = null;
      expect((await ops.post("/api/lab/joins", { name: `inside-b-${n}` })).json().error).toBe("lab_pair_required");

      // A node's pairing code (portal ADR 0492) is checked before a join is made: past its time, or
      // without the door's lab CA to hand over, there is none.
      const soon = Math.floor(Date.now() / 1000) + 3600;
      const pairCode = (at: number) =>
        `lp1_${Buffer.from(`10.20.30.31:7071:${"ab".repeat(32)}:${"0".repeat(32)}:${at}`).toString("base64url")}`;
      const paired = `paired-${n}`;
      expect((await ops.post("/api/lab/joins", { name: paired, code: pairCode(soon - 7200) })).json().error).toBe(
        "lab_pair_expired",
      );
      expect((await ops.post("/api/lab/joins", { name: paired, code: "lp1_nonsense" })).json().error).toBe(
        "lab_pair_code",
      );
      expect((await ops.post("/api/lab/joins", { name: paired, code: pairCode(soon) })).json().error).toBe(
        "lab_door_ca_missing",
      );
      expect(await sql`select 1 from lab_node_joins where name = ${paired}`).toHaveLength(0);

      // Neither a door nor a tunnel: no join.
      config.labDoor = null;
      config.labTunnel = false;
      expect((await auditor.get("/api/lab/joins")).json().way).toBeNull();
      expect((await ops.post("/api/lab/joins", { name: `none-${n}` })).json().error).toBe("lab_way_off");

      expect((await ops.del(`/api/lab/joins/${tunnelled.json().join.id}`)).statusCode).toBe(200);
      expect((await ops.del(`/api/lab/joins/${tunnelled.json().join.id}`)).statusCode).toBe(404);
    } finally {
      config.labDoor = null;
      config.labTunnel = true;
      config.portalApiUrl = "https://api.academy.test";
    }
  }, 60_000);

  it("shows each node's sandbox as it reports it: runtime, gVisor and storage only (the portal's ADR 0445, 0493)", async () => {
    const ops = await member(["operations"]);
    const auditor = await member(["auditor"]);
    const remote = `sandbox-${++n}`;
    const local = `sandbox-local-${n}`;
    const storage = { dir: "/data/var/lib/docker", totalMb: 102400, freeMb: 61440, usedMb: 3072 };
    // An agent from before K6 still names its images' digests: they are left out.
    const [node] = await sql<{ id: string }[]>`
      insert into lab_nodes (name, token_hash, last_seen_at, tunnel_ip, sandbox) values (${remote}, ${`t-${remote}`}, now(), ${`10.10.20.${20 + n}`},
        ${sql.json({
          runtime: "container",
          gvisor: "20261109.0",
          images: [{ language: "python", digest: `sha256:${"a".repeat(64)}` }],
          storage,
        })}) returning id`;
    const [main] = await sql<
      { id: string }[]
    >`insert into lab_nodes (name, token_hash, last_seen_at) values (${local}, ${`t-${local}`}, now()) returning id`;

    const listed = (await auditor.get("/api/lab/nodes")).json().nodes;
    const mine = listed.find((x: { id: string }) => x.id === node!.id);
    expect(mine).toMatchObject({ remote: true, images: 0 });
    expect(mine.sandbox).toEqual({ runtime: "container", gvisor: "20261109.0", storage });
    for (const gone of ["baseImages", "behind", "assigned", "provision", "storage"])
      expect(mine).not.toHaveProperty(gone);
    expect(listed.find((x: { id: string }) => x.id === main!.id)).toMatchObject({ remote: false, sandbox: null });

    // Neither provisioning nor the per-language images are asked for from the console any more.
    expect((await ops.post(`/api/lab/nodes/${node!.id}/provision`, {})).statusCode).toBe(404);
    expect((await ops.put(`/api/lab/nodes/${node!.id}/images`, { images: ["go"] })).statusCode).toBe(404);
    expect((await ops.get("/api/lab/base-images")).statusCode).toBe(404);
    await sql`delete from lab_nodes where name in (${remote}, ${local})`;
  }, 60_000);
});

describe("environments on fixed bases (the portal's ADR 0517, ADR 0020)", () => {
  it("builds a new environment on the base and relay versions an active node runs, and lists them", async () => {
    const content = await member(["content"]);
    const ops = await member(["operations"]);
    const [node] = await sql<{ id: string }[]>`
      insert into lab_nodes (name, token_hash, status, last_seen_at) values (${`pin-${++n}-${Date.now()}`}, ${`t${n}${Date.now()}`}, 'active', now())
      returning id`;
    // The platform's php and relay images (made here unless an earlier run made them), on that node, running.
    const ids: string[] = [];
    for (const key of ["php", "relay"]) {
      const [had] = await sql<{ id: string }[]>`select id from lab_images where tenant_id is null and key = ${key}`;
      const id =
        had?.id ??
        ((
          await ops.post("/api/lab/images", {
            key,
            title: key,
            recipe: { files: [{ path: "Dockerfile", text: `FROM alpine:3.20\nRUN echo ${key}\n` }] },
          })
        ).json().id as string);
      ids.push(id);
      const [newest] = await sql<{ number: number }[]>`
        select number from lab_image_versions where image_id = ${id} order by number desc limit 1`;
      expect((await ops.put(`/api/lab/images/${id}/nodes/${node!.id}`, { version: newest!.number })).statusCode).toBe(
        200,
      );
    }
    await sql`
      update lab_node_images set active_version = wanted_version, build_ok = true, built_at = now()
      where node_id = ${node!.id}`;
    const bases = await currentBases(sql);
    expect(bases.get("php")).toMatch(/^academy-img\/platform\/php:v\d+-[0-9a-f]{16}$/);

    const made = await content.post("/api/lab/environments", {
      key: `pinned-${n}`,
      title: "PHP, pinned",
      spec: { base: "php-8.4", blocks: [], preview: { kind: "none" } },
    });
    expect(made.statusCode).toBe(201);
    const env = made.json().environment;
    expect(env.latest.unpinned).toBe(false);
    const [image] = await sql<{ dockerfile: string; bases: string[] }[]>`
      select dockerfile, bases from lab_environment_images where hash = ${env.latest.resolution.hash}`;
    expect(image!.dockerfile).not.toMatch(/:latest\b/);
    expect(image!.dockerfile).toContain(`FROM ${bases.get("php")}\n`);
    expect(image!.dockerfile).toContain(`COPY --from=${bases.get("relay")} `);
    const versions = await sql<{ id: string; key: string; number: number; recipeHash: string }[]>`
      select v.id, i.key, v.number, v.recipe_hash from lab_image_versions v join lab_images i on i.id = v.image_id
      where i.tenant_id is null and i.key in ('php', 'relay')`;
    const named = versions.filter(
      (v) => bases.get(v.key) === `academy-img/platform/${v.key}:v${v.number}-${v.recipeHash}`,
    );
    expect([...image!.bases].sort()).toEqual(named.map((v) => v.id).sort());
    expect(named).toHaveLength(2);

    await sql`delete from lab_node_images where node_id = ${node!.id}`;
    await sql`update lab_nodes set status = 'removed' where id = ${node!.id}`;
  }, 60_000);
});
