// Exercises “organisations' own mascots (portal ADR 0370)” with in-process HTTP requests.
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";

/**
 * Organisations' own mascots as the platform sees them (the portal's ADR 0370, migration 0413):
 * read by the moderation readers, blocked and unblocked by administrators only, never removed or
 * changed (the portal's ADR 0375, migration 0416), with a reason that reaches the organisation as a
 * statement of reasons and in its audit trail.
 */
const config = { ...loadConfig(), logLevel: "silent" as const };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
const origin = config.origin;
let n = 0;

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
  await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
  for (const [key, position, features] of [
    ["free", 0, []],
    ["business", 2, ["own_mascot"]],
  ] as const) {
    await sql`insert into pricing_plans (key, position, monthly_cents, learners, features) values (${key}, ${position}, 0, 0, ${features as unknown as string[]})
      on conflict (key) do update set features = excluded.features`;
  }
});
afterAll(async () => {
  await app.close();
  await end();
});

async function member(roles: Role[]) {
  const email = `orgmascot${++n}-${Date.now()}@example.test`;
  const { id, startPassword } = await new Auth(db.admin, config).createStaff(email, `Mascot reader ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    id,
    email,
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    post: (url: string, payload: object = {}) =>
      app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
    del: (url: string, payload: object = {}) =>
      app.inject({ method: "DELETE", url, payload, headers: { cookie, origin } }),
  };
}

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const bytesOf = (label: string) => Buffer.concat([Buffer.from("RIFF\0\0\0\0WEBPVP8 "), Buffer.from(label)]);

/** An organisation with a live set (two slots, one speech loop) and, if asked, a draft that holds the same slots. */
async function organisation(
  opts: { plan?: "business" | "free"; choice?: "own" | "operator" | "neutral"; draft?: boolean } = {},
) {
  const slug = `orgmascot-${++n}-${Date.now()}`;
  const [t] = await sql<
    { id: string }[]
  >`insert into tenants (slug, name, mascot) values (${slug}, ${`Mascot org ${n}`}, ${opts.choice ?? "own"}) returning id`;
  const tenantId = t!.id;
  if (opts.plan !== "free")
    await sql`insert into organisation_plans (tenant_id, plan) values (${tenantId}, ${opts.plan ?? "business"})`;
  const [admin] = await sql<{ id: string }[]>`
    insert into users (tenant_id, email, name, roles) values (${tenantId}, ${`ga@${slug}.test`}, 'Grace Global', '{global_admin}') returning id`;
  const files = {
    "happy.128.webp": bytesOf("happy128"),
    "happy.256.webp": bytesOf("happy256"),
    "wave.128.webp": bytesOf("wave128"),
    "speech.nod.192.webm": Buffer.from("1a45dfa38b4282847765626d42878102", "hex"),
    "speech.nod.192.sprite.webp": bytesOf("sprite"),
  };
  const manifest = (version: string) => ({
    stillScale: 0.9,
    stills: {
      "emoji.smile": { alt: { en: "Rexi smiles" }, files: { "128": "happy.128.webp", "256": "happy.256.webp" } },
      "pose.hello": { alt: { en: "Rexi waves" }, files: { "128": "wave.128.webp" } },
    },
    speech: [
      {
        variant: "nod",
        frames: [{ ms: 100, mouth: 1 }],
        files: { "192": { webm: "speech.nod.192.webm", sprite: "speech.nod.192.sprite.webp", columns: 1, rows: 1 } },
      },
    ],
    persona: { about: { en: "Rexi is the team's dinosaur.", de: "Rexi ist der Dino des Teams." } },
    files: Object.entries(files).map(([path, b]) => ({ path, sha256: sha(b), bytes: b.length })),
    ...(version.startsWith("d") ? { draft: { slots: ["pose.hello"], speech: [] } } : {}),
  });
  const live = `v${n}a`,
    draft = `d${n}b`;
  await sql`insert into tenant_mascot (tenant_id, name, spoken_name, manifest, version, pending_manifest, pending_version, rights_by, rights_at, updated_by)
    values (${tenantId}, 'Rexi', 'Rexee', ${sql.json(manifest(live) as never)}, ${live}, ${opts.draft ? sql.json(manifest(draft) as never) : null},
      ${opts.draft ? draft : null}, ${admin!.id}, now(), ${admin!.id})`;
  for (const version of opts.draft ? [live, draft] : [live]) {
    for (const [name, b] of Object.entries(files)) {
      const type = name.endsWith(".webm") ? "video/webm" : "image/webp";
      await sql`insert into tenant_mascot_files (tenant_id, version, name, content_type, bytes, sha256, byte_size) values (${tenantId}, ${version}, ${name}, ${type}, ${b}, ${sha(b)}, ${b.length})`;
    }
  }
  return { tenantId, live, draft, name: `Mascot org ${n}` };
}

const BLOCK = {
  part: "set",
  reason: "The pictures show a protected figure of another company.",
  ground: "law",
  rule: "Copyright Act § 13",
};

describe("organisations' own mascots (portal ADR 0370)", () => {
  it("lets the moderation readers in and keeps the rest out", async () => {
    const org = await organisation();
    // Each member signs in once (slow on purpose): the readers are used again for blocking below.
    const readers = new Map<Role, Awaited<ReturnType<typeof member>>>();
    for (const role of ["admin", "support", "operations", "auditor"] as Role[]) {
      const m = await member([role]);
      readers.set(role, m);
      expect((await m.get("/api/organisation-mascots")).statusCode, role).toBe(200);
      expect((await m.get(`/api/organisation-mascots/${org.tenantId}`)).statusCode, role).toBe(200);
    }
    for (const role of ["content", "accounting", "reviewer"] as Role[]) {
      const m = await member([role]);
      expect((await m.get("/api/organisation-mascots")).statusCode, role).toBe(403);
      expect(
        (await m.get(`/api/organisation-mascots/${org.tenantId}/files/${org.live}/happy.128.webp`)).statusCode,
        role,
      ).toBe(403);
    }
    expect((await app.inject({ method: "GET", url: "/api/organisation-mascots" })).statusCode).toBe(401);
    // Blocking and lifting are the administrators' alone.
    const [held] = await sql<{ id: string }[]>`
      insert into tenant_mascot_blocks (tenant_id, part, key, facts, ground, rule, name, blocked_by)
      values (${org.tenantId}, 'speech', 'nod', 'A block for the readers test.', 'terms', 'Terms § 7', 'Rexi', 'someone@platform.test') returning id`;
    for (const role of ["support", "operations", "auditor"] as Role[]) {
      const m = readers.get(role)!;
      expect((await m.post(`/api/organisation-mascots/${org.tenantId}/blocks`, BLOCK)).statusCode, role).toBe(403);
      expect(
        (
          await m.post(`/api/organisation-mascots/${org.tenantId}/blocks`, {
            ...BLOCK,
            part: "slot",
            key: "emoji.smile",
          })
        ).statusCode,
        role,
      ).toBe(403);
      expect(
        (
          await m.post(`/api/organisation-mascots/${org.tenantId}/blocks/${held!.id}/lift`, {
            note: "Lifted by a reader.",
          })
        ).statusCode,
        role,
      ).toBe(403);
    }
    expect(
      await sql`select 1 from tenant_mascot_blocks where tenant_id = ${org.tenantId} and lifted_at is null`,
    ).toHaveLength(1);
  });

  it("lists who chose their own or has a set, with the plan's function, sizes and the rights' confirmation", async () => {
    const own = await organisation();
    const downgraded = await organisation({ plan: "free" });
    const neutral = await organisation({ choice: "neutral" });
    const [plain] = await sql<
      { id: string }[]
    >`insert into tenants (slug, name) values (${`plain-${Date.now()}`}, 'No mascot org') returning id`;
    const ops = await member(["operations"]);
    const res = await ops.get("/api/organisation-mascots");
    expect(res.statusCode, res.body).toBe(200);
    const list = res.json().organisations as {
      id: string;
      choice: string;
      feature: boolean;
      shown: string;
      set: {
        name: string;
        version: string;
        files: number;
        bytes: number;
        rights: { name: string; at: string } | null;
      } | null;
    }[];
    const of = (id: string) => list.find((o) => o.id === id)!;
    expect(of(own.tenantId)).toMatchObject({
      choice: "own",
      feature: true,
      shown: "own",
      set: { name: "Rexi", version: own.live, files: 5, rights: { name: "Grace Global" } },
    });
    expect(of(own.tenantId).set!.bytes).toBeGreaterThan(0);
    expect(of(downgraded.tenantId)).toMatchObject({ choice: "own", feature: false, shown: "operator" });
    expect(of(neutral.tenantId)).toMatchObject({ choice: "neutral", shown: "neutral" });
    expect(list.some((o) => o.id === plain!.id)).toBe(false);
    // The list holds no pictures and no texts.
    expect(res.body).not.toContain("team's dinosaur");
  });

  it("shows one live set with thumbnails, About texts and names, and logs the opening", async () => {
    const org = await organisation({ draft: true });
    const support = await member(["support"]);
    const res = await support.get(`/api/organisation-mascots/${org.tenantId}`);
    expect(res.statusCode, res.body).toBe(200);
    const v = res.json();
    expect(v.organisation).toMatchObject({ id: org.tenantId, choice: "own", feature: true, shown: "own" });
    expect(v.set).toMatchObject({
      name: "Rexi",
      spokenName: "Rexee",
      rights: { name: "Grace Global" },
      draft: { version: org.draft, slots: ["pose.hello"] },
    });
    expect(v.live.slots).toEqual([
      { slot: "emoji.smile", group: "emoji", thumbnail: "happy.128.webp", alt: { en: "Rexi smiles" }, block: null },
      { slot: "pose.hello", group: "pose", thumbnail: "wave.128.webp", alt: { en: "Rexi waves" }, block: null },
    ]);
    expect(v.live.speech).toEqual([
      { variant: "nod", webm: "speech.nod.192.webm", sprite: "speech.nod.192.sprite.webp", frames: 1, block: null },
    ]);
    expect(v.blocks).toEqual({ inForce: [], history: [] });
    expect(v.live.about).toEqual({ en: "Rexi is the team's dinosaur.", de: "Rexi ist der Dino des Teams." });
    const [logged] = await db.admin<{ detail: { tenantId: string } }[]>`
      select detail from admin.audit where staff_id = ${support.id} and action = 'organisation_mascot_viewed'`;
    expect(logged?.detail.tenantId).toBe(org.tenantId);
    expect((await support.get("/api/organisation-mascots/00000000-0000-4000-8000-000000000000")).statusCode).toBe(404);
  });

  it("serves a live file for the preview with its stored type, nosniff, a sandbox and no caching", async () => {
    const org = await organisation({ draft: true });
    const other = await organisation();
    const ops = await member(["operations"]);
    const res = await ops.get(`/api/organisation-mascots/${org.tenantId}/files/${org.live}/happy.128.webp`);
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("image/webp");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["content-security-policy"]).toBe("default-src 'none'; sandbox");
    expect(res.headers["cache-control"]).toContain("no-store");
    expect(res.rawPayload.equals(bytesOf("happy128"))).toBe(true);
    expect(
      (await ops.get(`/api/organisation-mascots/${org.tenantId}/files/${org.live}/speech.nod.192.webm`)).headers[
        "content-type"
      ],
    ).toBe("video/webm");
    // Only the live version, only of that organisation, only names a set may have.
    expect(
      (await ops.get(`/api/organisation-mascots/${org.tenantId}/files/${org.draft}/happy.128.webp`)).statusCode,
    ).toBe(404);
    expect(
      (await ops.get(`/api/organisation-mascots/${other.tenantId}/files/${org.live}/happy.128.webp`)).statusCode,
    ).toBe(404);
    expect(
      (await ops.get(`/api/organisation-mascots/${org.tenantId}/files/${org.live}/..%2Fhappy.128.webp`)).statusCode,
    ).toBe(404);
    expect((await ops.get(`/api/organisation-mascots/${org.tenantId}/files/${org.live}/happy.svg`)).statusCode).toBe(
      404,
    );
  });

  it("blocks a whole set with its reason: nothing of the set changes, logged, the organisation told", async () => {
    const org = await organisation({ draft: true });
    const admin = await member(["admin"]);
    const url = `/api/organisation-mascots/${org.tenantId}/blocks`;
    const before =
      await sql`select m.*, t.mascot from tenant_mascot m join tenants t on t.id = m.tenant_id where m.tenant_id = ${org.tenantId}`;
    const files =
      await sql`select tenant_id, version, name, sha256 from tenant_mascot_files where tenant_id = ${org.tenantId} order by version, name`;
    expect((await admin.post(url, { part: "set" })).json().error).toBe("validation_failed");
    expect((await admin.post(url, { ...BLOCK, reason: "too short" })).json().error).toBe("validation_failed");
    expect((await admin.post(url, { ...BLOCK, rule: "" })).json().error).toBe("validation_failed");
    expect((await admin.post(url, { ...BLOCK, key: "emoji.smile" })).json().error).toBe("validation_failed");
    const res = await admin.post(url, BLOCK);
    expect(res.statusCode, res.body).toBe(201);
    const out = res.json();
    expect(out).toMatchObject({
      blocked: "set",
      key: null,
      view: { organisation: { choice: "own", shown: "operator" }, set: { name: "Rexi" }, live: { version: org.live } },
    });
    expect(out.view.blocks.inForce).toEqual([
      expect.objectContaining({
        id: out.id,
        part: "set",
        key: null,
        name: "Rexi",
        version: org.live,
        facts: BLOCK.reason,
        ground: "law",
        rule: BLOCK.rule,
        statement: out.statement.ref,
        blockedBy: admin.email,
        lifted: null,
      }),
    ]);

    // Nothing of the organisation's is removed or changed: its set, its files, its choice.
    expect(
      await sql`select m.*, t.mascot from tenant_mascot m join tenants t on t.id = m.tenant_id where m.tenant_id = ${org.tenantId}`,
    ).toEqual(before);
    expect(
      await sql`select tenant_id, version, name, sha256 from tenant_mascot_files where tenant_id = ${org.tenantId} order by version, name`,
    ).toEqual(files);

    // The statement of reasons, unsent: the portal's sweep mails it to the organisation's global administrators in their language.
    const [s] = await sql<
      Record<string, unknown>[]
    >`select * from statements_of_reasons where tenant_id = ${org.tenantId}`;
    expect(s).toMatchObject({
      decidedBy: "platform",
      operator: admin.email,
      action: "visibility_restricted",
      itemKind: "organisation_mascot",
      itemId: out.id,
      itemLabel: "Mascot “Rexi”",
      facts: BLOCK.reason,
      ground: "law",
      rule: BLOCK.rule,
      accountId: null,
      userId: null,
      sentAt: null,
      undeliverable: false,
    });
    expect(out.statement.ref).toBe(Number(s!.ref));
    const [b] = await sql<
      { statementId: string }[]
    >`select statement_id from tenant_mascot_blocks where id = ${out.id}`;
    expect(b!.statementId).toBe(s!.id);
    // The organisation's audit trail, which its administrators read in the portal.
    const [entry] = await sql<
      { action: string; actorId: string | null; target: string; details: Record<string, unknown> }[]
    >`
      select action, actor_id, target, details from audit_log where tenant_id = ${org.tenantId} order by seq desc limit 1`;
    expect(entry).toMatchObject({
      action: "operator.mascot_blocked",
      actorId: null,
      target: `mascot_block:${out.id}`,
      details: {
        operator: admin.email,
        part: "set",
        version: org.live,
        reason: BLOCK.reason,
        ground: "law",
        rule: BLOCK.rule,
        statement: Number(s!.ref),
      },
    });
    // The console's log.
    const [logged] = await db.admin<{ detail: Record<string, unknown> }[]>`
      select detail from admin.audit where staff_id = ${admin.id} and action = 'organisation_mascot_blocked'`;
    expect(logged?.detail).toMatchObject({
      tenantId: org.tenantId,
      blockId: out.id,
      part: "set",
      reason: BLOCK.reason,
      statement: Number(s!.ref),
    });
    // The list says so.
    const listed = (await admin.get("/api/organisation-mascots"))
      .json()
      .organisations.find((o: { id: string }) => o.id === org.tenantId);
    expect(listed).toMatchObject({ shown: "operator", blocked: { set: true, parts: 0 } });
    // The platform's team still sees what it blocked.
    expect(
      (await admin.get(`/api/organisation-mascots/${org.tenantId}/files/${org.live}/happy.128.webp`)).statusCode,
    ).toBe(200);

    expect((await admin.post(url, BLOCK)).json().error).toBe("mascot_block_exists");
  });

  it("blocks one slot and one speech loop of the set; the rest stays, and a part the set lacks can't be blocked", async () => {
    const org = await organisation({ draft: true });
    const admin = await member(["admin"]);
    const url = `/api/organisation-mascots/${org.tenantId}/blocks`;
    const manifests = await sql`select manifest, pending_manifest from tenant_mascot where tenant_id = ${org.tenantId}`;
    const slot = await admin.post(url, { ...BLOCK, part: "slot", key: "pose.hello" });
    expect(slot.statusCode, slot.body).toBe(201);
    expect(slot.json()).toMatchObject({ blocked: "slot", key: "pose.hello", view: { organisation: { shown: "own" } } });
    const slots = slot.json().view.live.slots as { slot: string; block: string | null }[];
    expect(slots.map((s) => [s.slot, s.block])).toEqual([
      ["emoji.smile", null],
      ["pose.hello", slot.json().id],
    ]);
    const speech = await admin.post(url, { ...BLOCK, part: "speech", key: "nod" });
    expect(speech.statusCode, speech.body).toBe(201);
    expect(speech.json().view.live.speech[0].block).toBe(speech.json().id);
    expect(await sql`select manifest, pending_manifest from tenant_mascot where tenant_id = ${org.tenantId}`).toEqual(
      manifests,
    );
    const labels = (
      await sql<
        { itemLabel: string }[]
      >`select item_label from statements_of_reasons where tenant_id = ${org.tenantId} order by created_at`
    ).map((s) => s.itemLabel);
    expect(labels).toEqual(["Mascot “Rexi”, picture “pose.hello”", "Mascot “Rexi”, speech loop “nod”"]);
    expect(
      (
        await sql<{ details: { part: string; key: string } }[]>`
      select details from audit_log where tenant_id = ${org.tenantId} and action = 'operator.mascot_blocked' order by seq`
      ).map((e) => [e.details.part, e.details.key]),
    ).toEqual([
      ["slot", "pose.hello"],
      ["speech", "nod"],
    ]);

    expect((await admin.post(url, { ...BLOCK, part: "slot", key: "pose.hello" })).json().error).toBe(
      "mascot_block_exists",
    );
    expect((await admin.post(url, { ...BLOCK, part: "slot", key: "role.courses.portrait" })).json().error).toBe(
      "mascot_slot_empty",
    );
    expect((await admin.post(url, { ...BLOCK, part: "slot", key: "BAD!" })).json().error).toBe("mascot_slot_unknown");
    expect((await admin.post(url, { ...BLOCK, part: "speech", key: "shout" })).json().error).toBe(
      "mascot_speech_unknown",
    );
    const none = await organisation();
    await sql`delete from tenant_mascot where tenant_id = ${none.tenantId}`;
    expect((await admin.post(`/api/organisation-mascots/${none.tenantId}/blocks`, BLOCK)).json().error).toBe(
      "organisation_mascot_none",
    );
  });

  it("lifts a block with a note: the history stays, logged, the portal's sweep tells the organisation", async () => {
    const org = await organisation();
    const admin = await member(["admin"]);
    const blocked = (
      await admin.post(`/api/organisation-mascots/${org.tenantId}/blocks`, {
        ...BLOCK,
        part: "slot",
        key: "emoji.smile",
      })
    ).json();
    const url = `/api/organisation-mascots/${org.tenantId}/blocks/${blocked.id}/lift`;
    expect((await admin.post(url, {})).json().error).toBe("validation_failed");
    const res = await admin.post(url, { note: "The organisation showed it holds the rights." });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ lifted: "slot", key: "emoji.smile", view: { blocks: { inForce: [] } } });
    expect(res.json().view.blocks.history).toEqual([
      expect.objectContaining({
        id: blocked.id,
        lifted: expect.objectContaining({
          by: admin.email,
          note: "The organisation showed it holds the rights.",
          notifiedAt: null,
        }),
      }),
    ]);
    expect(res.json().view.live.slots.every((s: { block: string | null }) => s.block === null)).toBe(true);
    const [row] = await sql<
      { liftedBy: string; liftNotifiedAt: Date | null }[]
    >`select lifted_by, lift_notified_at from tenant_mascot_blocks where id = ${blocked.id}`;
    expect(row).toMatchObject({ liftedBy: admin.email, liftNotifiedAt: null });
    const [entry] = await sql<{ action: string; details: Record<string, unknown> }[]>`
      select action, details from audit_log where tenant_id = ${org.tenantId} order by seq desc limit 1`;
    expect(entry).toMatchObject({
      action: "operator.mascot_unblocked",
      details: {
        operator: admin.email,
        part: "slot",
        key: "emoji.smile",
        note: "The organisation showed it holds the rights.",
      },
    });
    const [logged] = await db.admin<{ detail: Record<string, unknown> }[]>`
      select detail from admin.audit where staff_id = ${admin.id} and action = 'organisation_mascot_unblocked'`;
    expect(logged?.detail).toMatchObject({
      tenantId: org.tenantId,
      blockId: blocked.id,
      part: "slot",
      key: "emoji.smile",
    });
    // Lifted once; it can be blocked again, a new row.
    expect((await admin.post(url, { note: "again" })).statusCode).toBe(404);
    expect(
      (
        await admin.post(`/api/organisation-mascots/${org.tenantId}/blocks`, {
          ...BLOCK,
          part: "slot",
          key: "emoji.smile",
        })
      ).statusCode,
    ).toBe(201);
    expect(await sql`select 1 from tenant_mascot_blocks where tenant_id = ${org.tenantId}`).toHaveLength(2);
    // Another organisation's block can't be lifted through this one.
    const other = await organisation();
    const theirs = (await admin.post(`/api/organisation-mascots/${other.tenantId}/blocks`, BLOCK)).json();
    expect(
      (await admin.post(`/api/organisation-mascots/${org.tenantId}/blocks/${theirs.id}/lift`, { note: "not yours" }))
        .statusCode,
    ).toBe(404);
  });

  it("has no way to delete an organisation's set, a picture or a speech loop", async () => {
    const org = await organisation();
    const admin = await member(["admin"]);
    for (const url of [
      `/api/organisation-mascots/${org.tenantId}`,
      `/api/organisation-mascots/${org.tenantId}/slots/emoji.smile`,
      `/api/organisation-mascots/${org.tenantId}/speech/nod`,
    ]) {
      expect((await admin.del(url, BLOCK)).statusCode, url).toBe(404);
    }
    expect(await sql`select 1 from tenant_mascot_files where tenant_id = ${org.tenantId}`).toHaveLength(5);
  });

  it("answers portal_outdated while the portal has no blocks for organisations' mascots (its migration 0416)", async () => {
    const org = await organisation();
    const admin = await member(["admin"]);
    await sql`alter table tenant_mascot_blocks rename to tenant_mascot_blocks_away`;
    try {
      for (const res of [
        await admin.get("/api/organisation-mascots"),
        await admin.get(`/api/organisation-mascots/${org.tenantId}`),
        await admin.get(`/api/organisation-mascots/${org.tenantId}/files/${org.live}/happy.128.webp`),
        await admin.post(`/api/organisation-mascots/${org.tenantId}/blocks`, BLOCK),
      ])
        expect([res.statusCode, res.json().error]).toEqual([409, "portal_outdated"]);
    } finally {
      await sql`alter table tenant_mascot_blocks_away rename to tenant_mascot_blocks`;
    }
  });
});
