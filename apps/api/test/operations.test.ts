// Exercises “operations” with in-process HTTP requests.
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { kindOf } from "../src/logs.js";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, sessionTimeZone, type Db, type Sql } from "../src/db.js";
import { connect } from "./db.js";
import { FakePortal } from "./portal-worker.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

const consoleKey = Buffer.alloc(32, 9);
const config = {
  ...loadConfig(),
  logLevel: "silent" as const,
  consoleKey,
  mail: { siteName: "Academy" },
  // Nobody listens there: saved Termly ids fail to fetch at once, and no test calls the real Termly (legal-texts.test.ts has a stand-in).
  termlyUrl: "http://127.0.0.1:9/api",
};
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
  // The core schema comes without the portal's seed rows; these are the few the tests need.
  await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
  await sql`insert into age_groups (key, min_age, max_age, minor, sort) values ('adult', 18, null, false, 1) on conflict do nothing`;
  await sql`insert into organisation_kind_age_groups (kind, age_group) values ('business', 'adult') on conflict do nothing`;
  await sql`insert into pricing_plans (key, position, monthly_cents, learners) values ('business', 3, 69900, 250) on conflict do nothing`;
});
afterAll(async () => {
  await app.close();
  await end();
});

async function member(roles: Role[]) {
  const email = `o${++n}-${Date.now()}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Operator ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    email,
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    post: (url: string, payload: object = {}) =>
      app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
    put: (url: string, payload: object) => app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
  };
}

/** An organisation with an admin and a customer, as the portal would have them. */
async function organisation() {
  const slug = `org-${++n}-${Date.now()}`;
  const [t] = await sql<
    { id: string }[]
  >`insert into tenants (slug, name) values (${slug}, ${`Org ${n}`}) returning id`;
  const [admin] = await sql<
    { id: string }[]
  >`insert into users (tenant_id, email, name, roles) values (${t!.id}, ${`admin@${slug}.test`}, 'Ada Admin', '{org_admin}') returning id`;
  const [customer] = await sql<
    { id: string }[]
  >`insert into users (tenant_id, email, name, roles, external) values (${t!.id}, ${`c@${slug}.test`}, 'Cy Customer', '{student}', true) returning id`;
  return { id: t!.id, admin: admin!.id, customer: customer!.id };
}

/** The portal's own check of an organisation's audit trail (its compliance/audit.ts), rewritten here. */
async function chainValid(tenantId: string) {
  const canonical = (v: unknown): string =>
    Array.isArray(v)
      ? `[${v.map(canonical).join(",")}]`
      : v && typeof v === "object"
        ? `{${Object.keys(v)
            .sort()
            .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
            .join(",")}}`
        : JSON.stringify(v);
  const rows = await sql<
    {
      seq: string;
      actorId: string | null;
      action: string;
      target: string | null;
      details: unknown;
      createdAt: Date;
      prevHash: string;
      hash: string;
    }[]
  >`
    select seq, actor_id, action, target, details, created_at, prev_hash, hash from audit_log where tenant_id = ${tenantId} order by seq`;
  let prev = "0".repeat(64);
  for (const [i, r] of rows.entries()) {
    const body = canonical({
      tenantId,
      seq: Number(r.seq),
      actorId: r.actorId,
      action: r.action,
      target: r.target,
      details: r.details,
      createdAt: r.createdAt.toISOString(),
      prevHash: r.prevHash,
    });
    if (Number(r.seq) !== i + 1 || r.prevHash !== prev || createHash("sha256").update(body).digest("hex") !== r.hash)
      return false;
    prev = r.hash;
  }
  return rows.length > 0;
}

describe("operations", () => {
  it("switches the portal's settings for operations, and only shows them to auditors", async () => {
    const ops = await member(["operations"]);
    const auditor = await member(["auditor"]);
    const support = await member(["support"]);
    expect((await auditor.get("/api/settings")).json().settings.passkeys).toBe(true);
    expect((await support.get("/api/settings")).statusCode).toBe(403);
    expect((await auditor.put("/api/settings", { passkeys: false })).statusCode).toBe(403);

    const changed = (
      await ops.put("/api/settings", { passkeys: false, oauth: { github: false }, twoFactorForAdmins: true })
    ).json().settings;
    expect(changed).toMatchObject({
      passkeys: false,
      oauth: { google: true, microsoft: true, github: false },
      twoFactorForAdmins: true,
    });
    const rows = await sql<
      { key: string; value: unknown; updatedBy: string | null }[]
    >`select key, value, updated_by from platform_settings where key in ('passkeys', 'oauth', 'twoFactorForAdminsSince')`;
    expect(rows.find((r) => r.key === "passkeys")).toMatchObject({ value: false, updatedBy: null });
    expect(rows.find((r) => r.key === "oauth")?.value).toEqual({ google: true, microsoft: true, github: false });
    expect(rows.some((r) => r.key === "twoFactorForAdminsSince")).toBe(true);
    await ops.put("/api/settings", { passkeys: true, oauth: { github: true }, twoFactorForAdmins: false });

    // What a guest from another learning platform may use per visit (the portal's ADR 0429): defaults
    // without a row, each limit on its own, within 0 to 10,000, logged like the other settings.
    await sql`delete from platform_settings where key = 'lmsGuestLimits'`;
    expect((await auditor.get("/api/settings")).json()).toMatchObject({
      settings: { lmsGuestLimits: { aiRequests: 50, voiceMinutes: 15 } },
      defaults: { lmsGuestLimits: { aiRequests: 50, voiceMinutes: 15 } },
    });
    expect((await auditor.put("/api/settings", { lmsGuestLimits: { aiRequests: 10 } })).statusCode).toBe(403);
    for (const bad of [{ aiRequests: -1 }, { voiceMinutes: 10_001 }, { aiRequests: 2.5 }])
      expect((await ops.put("/api/settings", { lmsGuestLimits: bad })).statusCode, JSON.stringify(bad)).toBe(400);
    expect(
      (await ops.put("/api/settings", { lmsGuestLimits: { aiRequests: 20 } })).json().settings.lmsGuestLimits,
    ).toEqual({ aiRequests: 20, voiceMinutes: 15 });
    expect(
      (await ops.put("/api/settings", { lmsGuestLimits: { voiceMinutes: 0 } })).json().settings.lmsGuestLimits,
    ).toEqual({ aiRequests: 20, voiceMinutes: 0 });
    const [stored] = await sql<{ value: unknown }[]>`select value from platform_settings where key = 'lmsGuestLimits'`;
    expect(stored!.value).toEqual({ aiRequests: 20, voiceMinutes: 0 });
    const [logged] = await sql<
      { detail: Record<string, unknown> }[]
    >`select detail from admin.audit where action = 'settings_changed' and detail ? 'lmsGuestLimits' order by id desc limit 1`;
    expect(logged!.detail).toMatchObject({
      changed: ["lmsGuestLimits"],
      lmsGuestLimits: { aiRequests: 20, voiceMinutes: 0 },
    });
    await sql`delete from platform_settings where key = 'lmsGuestLimits'`;

    // What AI agents may create in material kits per organisation and day (the portal's ADR 0530):
    // the same rules, within 0 to 100,000, in the row the portal reads.
    await sql`delete from platform_settings where key = 'agentKitLimits'`;
    expect((await auditor.get("/api/settings")).json()).toMatchObject({
      settings: { agentKitLimits: { topicsPerDay: 20, versionsPerDay: 300 } },
      defaults: { agentKitLimits: { topicsPerDay: 20, versionsPerDay: 300 } },
    });
    expect((await auditor.put("/api/settings", { agentKitLimits: { topicsPerDay: 5 } })).statusCode).toBe(403);
    for (const bad of [{ topicsPerDay: -1 }, { versionsPerDay: 100_001 }, { topicsPerDay: 1.5 }])
      expect((await ops.put("/api/settings", { agentKitLimits: bad })).statusCode, JSON.stringify(bad)).toBe(400);
    expect(
      (await ops.put("/api/settings", { agentKitLimits: { topicsPerDay: 5 } })).json().settings.agentKitLimits,
    ).toEqual({ topicsPerDay: 5, versionsPerDay: 300 });
    const [kits] = await sql<{ value: unknown }[]>`select value from platform_settings where key = 'agentKitLimits'`;
    expect(kits!.value).toEqual({ topicsPerDay: 5, versionsPerDay: 300 });
    const [kitsLogged] = await sql<
      { detail: Record<string, unknown> }[]
    >`select detail from admin.audit where action = 'settings_changed' and detail ? 'agentKitLimits' order by id desc limit 1`;
    expect(kitsLogged!.detail).toMatchObject({
      changed: ["agentKitLimits"],
      agentKitLimits: { topicsPerDay: 5, versionsPerDay: 300 },
    });
    await sql`delete from platform_settings where key = 'agentKitLimits'`;
  }, 60_000);

  it("sets the limits for files of knowledge sources the portal reads live (portal ADR 0393, 0473–0475)", async () => {
    const ops = await member(["operations"]);
    const auditor = await member(["auditor"]);
    await sql`delete from platform_settings where key = 'knowledgeFiles'`;
    const defaults = {
      maxFileMb: 50,
      maxUnpackedMb: 500,
      maxEntries: 10_000,
      maxImageMegapixels: 40,
      maxPictures: 20,
      maxMediaMinutes: 120,
      maxBatchFiles: 200,
      maxBatchMb: 1000,
      maxTextMb: 10_240,
      maxOfficeMb: 2048,
      maxPdfMb: 2048,
      maxPdfPages: 5000,
      largeFileMb: 100,
      maxUnpackedTableMb: 8192,
      vectorRowsPerSheet: 20_000,
      maxRowsPerSheet: 5_000_000,
      scanBlockMb: 64,
    };
    expect((await auditor.get("/api/settings/knowledge-files")).json()).toEqual({ limits: defaults, defaults });
    const chosen = {
      ...defaults,
      maxFileMb: 20,
      maxUnpackedMb: 200,
      maxEntries: 5000,
      maxImageMegapixels: 25,
      maxPictures: 5,
      maxMediaMinutes: 60,
      maxBatchFiles: 50,
      maxBatchMb: 500,
      maxTextMb: 4096,
      vectorRowsPerSheet: 0,
      maxRowsPerSheet: 2_000_000,
    };
    expect((await auditor.put("/api/settings/knowledge-files", chosen)).statusCode).toBe(403);
    // Out of the portal's ranges: refused whole.
    expect((await ops.put("/api/settings/knowledge-files", { ...chosen, maxFileMb: 900 })).statusCode).toBe(400);
    expect((await ops.put("/api/settings/knowledge-files", { ...chosen, maxRowsPerSheet: 10 })).statusCode).toBe(400);
    const saved = await ops.put("/api/settings/knowledge-files", chosen);
    expect(saved.json().limits).toEqual(chosen);
    const [row] = await sql<{ value: unknown }[]>`select value from platform_settings where key = 'knowledgeFiles'`;
    expect(row!.value).toEqual(chosen);
    await sql`delete from platform_settings where key = 'knowledgeFiles'`;
  }, 60_000);

  it("sets how many jobs of the course factory run at once (portal ADR 0397)", async () => {
    const ops = await member(["operations"]);
    const auditor = await member(["auditor"]);
    await sql`delete from platform_settings where key = 'courseFactory'`;
    const defaults = { workers: 2, consensus: { voters: 2, agree: 2, search: true } };
    expect((await auditor.get("/api/settings/course-factory")).json()).toEqual({ factory: defaults, defaults });
    expect((await auditor.put("/api/settings/course-factory", { workers: 3 })).statusCode).toBe(403);
    for (const workers of [0, 5, 1.5])
      expect((await ops.put("/api/settings/course-factory", { workers })).statusCode).toBe(400);
    // Without a consensus given, the default; the quorum never above the providers asked (portal ADR 0420).
    expect((await ops.put("/api/settings/course-factory", { workers: 3 })).json().factory).toEqual({
      ...defaults,
      workers: 3,
    });
    expect(
      (await ops.put("/api/settings/course-factory", { workers: 3, consensus: { voters: 2, agree: 3, search: true } }))
        .statusCode,
    ).toBe(400);
    const consensus = { voters: 3, agree: 2, search: false };
    expect((await ops.put("/api/settings/course-factory", { workers: 3, consensus })).json().factory).toEqual({
      workers: 3,
      consensus,
    });
    const [row] = await sql<{ value: unknown }[]>`select value from platform_settings where key = 'courseFactory'`;
    expect(row!.value).toEqual({ workers: 3, consensus });
    // The workers alone keep the consensus as it is stored.
    expect((await ops.put("/api/settings/course-factory", { workers: 2 })).json().factory).toEqual({
      workers: 2,
      consensus,
    });
    await sql`delete from platform_settings where key = 'courseFactory'`;
  }, 60_000);

  it("takes Termly ids from ids or addresses, all or nothing", async () => {
    const ops = await member(["operations"]);
    const id = "3F2504E0-4F89-41D3-9A0C-0305E82C3301";
    expect(
      (
        await ops.put("/api/legal", {
          documents: {
            privacy: `https://app.termly.io/policy-viewer/policy.html?policyUUID=${id}`,
            terms: "not an id",
          },
        })
      ).json().error,
    ).toBe("termly_id_invalid");
    expect((await ops.get("/api/legal")).json().documents.privacy).toBeUndefined();
    expect(
      (
        await ops.put("/api/legal", {
          documents: { privacy: `https://app.termly.io/policy-viewer/policy.html?policyUUID=${id}`, imprint: id },
        })
      ).json().documents,
    ).toMatchObject({
      privacy: { source: "termly", termlyId: id.toLowerCase(), sync: true },
      imprint: { source: "termly", termlyId: id.toLowerCase() },
    });
    expect((await ops.put("/api/legal", { documents: { imprint: null } })).json().documents).toEqual({
      privacy: { source: "termly", termlyId: id.toLowerCase(), sync: true, defaultLanguage: "en" },
    });
  }, 60_000);

  it("changes organisations each by its area, and writes the change into the organisation's audit trail", async () => {
    const admin = await member(["admin"]);
    const ops = await member(["operations"]);
    const support = await member(["support"]);
    const org = await organisation();

    const listed = (await ops.get("/api/organisations")).json();
    const row = listed.organisations.find((o: { id: string }) => o.id === org.id);
    expect(row).toMatchObject({
      owner: null,
      people: 2,
      plan: { plan: "free", source: "free" },
      knowledgeAllowed: expect.any(Boolean),
      // Whom it trains (the portal's ADR 0485): a new one is internal, not confirmed by anyone yet.
      audience: "internal",
      audienceSetAt: null,
      // Its time zone (the portal's ADR 0535), Europe/Paris where it was never set.
      timeZone: "Europe/Paris",
    });
    // Once its global administrator chose "outsiders too", the list says so, with when, to every role.
    await sql`update tenants set audience = 'external', audience_set_at = '2026-11-26T10:00:00Z' where id = ${org.id}`;
    // Each role sees the list only as far as its functions go (the API's organisation-list.ts): support the
    // owner, accounting the AI quota and the revenue, AI the quota; none of them the knowledge or the sign-ins.
    const of = async (who: { get: (u: string) => Promise<{ json: () => unknown }> }) =>
      ((await who.get("/api/organisations")).json() as { organisations: Record<string, unknown>[] }).organisations.find(
        (o) => o.id === org.id,
      )!;
    const accounting = await member(["accounting"]);
    const aiTeam = await member(["ai"]);
    expect(row).not.toHaveProperty("revenue");
    const seen = { support: await of(support), accounting: await of(accounting), ai: await of(aiTeam) };
    expect(seen.support).toMatchObject({ name: expect.any(String), owner: null, audience: "external" });
    expect(new Date(seen.accounting.audienceSetAt as string).toISOString()).toBe("2026-11-26T10:00:00.000Z");
    expect(seen.support).not.toHaveProperty("aiDailyTokenBudget");
    expect(seen.support).not.toHaveProperty("knowledgeAllowed");
    expect(seen.accounting).toHaveProperty("revenue");
    expect(seen.accounting).toHaveProperty("aiDailyTokenBudget");
    expect(seen.accounting).not.toHaveProperty("owner");
    expect(seen.accounting).not.toHaveProperty("companySignIns");
    expect(seen.ai).toHaveProperty("aiTokens30d");
    expect(seen.ai).not.toHaveProperty("revenue");
    expect((await (await member(["content"])).get("/api/organisations")).statusCode).toBe(403);
    // Accounting sets the AI quota too (the owner, 29.11.2026).
    expect((await accounting.put(`/api/organisations/${org.id}/ai-budget`, { dailyTokens: 5000 })).statusCode).toBe(
      200,
    );

    // A new owner only on the organisation's instruction, as a job the portal does (its ADR 0433).
    const portal = new FakePortal(sql).start();
    try {
      portal.on("set_owner", async (j) => {
        await sql`update users set roles = array_append(array_remove(roles, 'org_admin'), 'global_admin') where id = ${String(j.payload.userId)}`;
        return { result: { ok: true, told: 0 } };
      });
      const why = { accessPurpose: "support_request", accessNote: "the last admin left" };
      const noAdmin = {
        ...why,
        noReachableAdmin: true,
        verification: "Called the managing director at the number in the register.",
      };
      expect((await support.put(`/api/organisations/${org.id}/owner`, { userId: org.admin })).json().error).toBe(
        "access_purpose_required",
      );
      expect(
        (await support.put(`/api/organisations/${org.id}/owner`, { userId: org.admin, ...why })).json().error,
      ).toBe("instruction_required");
      expect(
        (await support.put(`/api/organisations/${org.id}/owner`, { userId: org.customer, ...noAdmin })).json().error,
      ).toBe("customer");
      const made = await support.put(`/api/organisations/${org.id}/owner`, { userId: org.admin, ...noAdmin });
      expect(made.statusCode, made.body).toBe(200);
      const [owner] = await sql<{ roles: string[] }[]>`select roles from users where id = ${org.admin}`;
      expect(owner!.roles).toEqual(["global_admin"]);
      expect(portal.seen.at(-1)!.payload).toMatchObject({
        tenantId: org.id,
        userId: org.admin,
        instruction: { exception: "no_reachable_admin" },
      });
    } finally {
      portal.stop();
    }

    expect((await support.put(`/api/organisations/${org.id}/ai-budget`, { dailyTokens: 5000 })).statusCode).toBe(403);
    // The AI budget is the AI area's since the console's AI role (migration 0006): operations no longer sets it.
    expect((await ops.put(`/api/organisations/${org.id}/ai-budget`, { dailyTokens: 5000 })).statusCode).toBe(403);
    const ai = await member(["ai"]);
    expect(
      (await ai.put(`/api/organisations/${org.id}/ai-budget`, { dailyTokens: 5000, dailyEur: 2.5 })).statusCode,
    ).toBe(200);
    expect((await ops.put(`/api/organisations/${org.id}/knowledge-sources`, { enabled: false })).statusCode).toBe(200);
    // The organisation's own lab images (the portal's ADR 0493 K5): only once the portal's migration 0516 made the column.
    await sql`alter table tenants drop column if exists lab_images_allowed`;
    expect((await ops.put(`/api/organisations/${org.id}/lab-images`, { enabled: true })).json().error).toBe(
      "portal_outdated",
    );
    await sql`alter table tenants add column lab_images_allowed boolean not null default false`;
    expect((await ops.put(`/api/organisations/${org.id}/lab-images`, { enabled: true })).statusCode).toBe(200);
    const withImages = (await ops.get("/api/organisations"))
      .json()
      .organisations.find((x: { id: string }) => x.id === org.id);
    expect(withImages.labImagesAllowed).toBe(true);
    await sql`alter table tenants drop column lab_images_allowed`;
    expect(
      (
        await ops.put(`/api/organisations/${org.id}/knowledge-limits`, {
          documents: 10,
          storageMb: null,
          fileReadsPerDay: 50,
        })
      ).statusCode,
    ).toBe(200);
    expect((await ops.put(`/api/organisations/${org.id}/plan`, { plan: "pro" })).statusCode).toBe(403);
    expect(
      (
        await admin.put(`/api/organisations/${org.id}/plan`, { plan: "business", extraPacks: 2, until: "2001-01-01" })
      ).json().error,
    ).toBe("premium_past");
    expect((await admin.put(`/api/organisations/${org.id}/plan`, { plan: "business", extraPacks: 2 })).statusCode).toBe(
      200,
    );

    const after = (await ops.get("/api/organisations"))
      .json()
      .organisations.find((o: { id: string }) => o.id === org.id);
    expect(after).toMatchObject({
      owner: { id: org.admin },
      aiDailyTokenBudget: 5000,
      aiDailyBudgetEur: 2.5,
      knowledgeAllowed: false,
      knowledgeSources: false,
      knowledgeLimits: { documents: 10, storageMb: null, fileReadsPerDay: 50 },
      plan: { plan: "business", source: "manual" },
    });

    const trail = await sql<
      { action: string; details: { operator: string } }[]
    >`select action, details from audit_log where tenant_id = ${org.id} order by seq`;
    // The new owner is the portal's job now (its ADR 0433), which writes its own entry; the console's are these.
    // The first quota is accounting's (above), the second AI's.
    expect(trail.map((e) => e.action)).toEqual([
      "operator.ai_budget_set",
      "operator.ai_budget_set",
      "operator.knowledge_sources_disabled",
      "operator.lab_images_enabled",
      "operator.knowledge_limits_set",
      "operator.plan_set",
    ]);
    expect(trail[0]!.details.operator).toBe(accounting.email);
    expect(trail[1]!.details.operator).toBe(ai.email);
    expect(await chainValid(org.id)).toBe(true);

    const log = (await support.get("/api/log")).json().entries as {
      source: string;
      action: string;
      organisation: { id: string } | null;
    }[];
    expect(
      log.some((e) => e.source === "organisation" && e.action === "plan_set" && e.organisation?.id === org.id),
    ).toBe(true);
    // Support isn't a reader of the team area: the console's own lines are changes only, no team, MCP or
    // data access; an admin sees them.
    expect(log.filter((e) => e.source === "console").every((e) => kindOf(e.action) === "changes")).toBe(true);
    const full = (await admin.get("/api/log")).json().entries as { source: string; action: string }[];
    expect(full.some((e) => e.source === "console" && kindOf(e.action) !== "changes")).toBe(true);
    expect((await admin.put(`/api/organisations/${org.id}/plan`, { plan: null })).statusCode).toBe(200);
  }, 90_000);

  it("shows the whole watching team attention, the server and the age groups to operations", async () => {
    const support = await member(["support"]);
    const content = await member(["content"]);
    const attention = (await support.get("/api/attention")).json();
    expect(Array.isArray(attention.items)).toBe(true);
    const server = (await support.get("/api/server")).json();
    expect(server.database.name).toBeTruthy();
    // The zone its sessions count in, set by the console itself (the portal's ADR 0535).
    expect(server.database.zone).toBe(sessionTimeZone());
    expect((await support.get("/api/server/history?hours=6")).json().hours).toBe(6);

    // One server, as the console read its host probe (ADR 0001).
    const data = {
      source: "probe",
      address: "10.9.9.1",
      host: "main-1",
      roles: ["portal"],
      reachable: true,
      platform: "Linux",
      cpus: 4,
      load: [2, 2, 2],
      memory: { totalBytes: 100, freeBytes: 50 },
      disks: [{ path: "/", totalBytes: 100, freeBytes: 15 }],
      uptimeSeconds: 3600,
    };
    await db.admin`delete from admin.server_samples`;
    await db.admin`insert into admin.server_samples (address, sampled_at, data) values ('10.9.9.1', now(), ${db.admin.json(data)})`;
    await db.admin`insert into admin.server_history (address, host, load, memory, disk, db_size_bytes, sampled_at) values
      ('10.9.9.1', 'main-1', 0.5, 0.5, 0.85, 1000, now() - interval '20 days'), ('10.9.9.1', 'main-1', 0.25, 0.5, 0.5, 1000, now())`;
    const status = (await support.get("/api/server")).json();
    expect(status.hosts).toHaveLength(1);
    expect(status.hosts[0]).toMatchObject({ host: "main-1", address: "10.9.9.1", stale: false, level: "warning" });
    expect(status.hosts[0].checks.find((c: { metric: string }) => c.metric === "disk")).toMatchObject({
      level: "warning",
      detail: "/",
    });
    const month = (await support.get("/api/server/history?period=month")).json();
    expect(month).toMatchObject({ hours: 720, bucketSeconds: 21600 });
    expect(month.hosts[0].summary.disk).toMatchObject({ peak: expect.closeTo(0.85, 5), level: "warning" });
    expect((await support.get("/api/server/history?period=day")).json().hosts[0].summary.disk.peak).toBeCloseTo(0.5, 5);
    // A service the portal needs and doesn't have: critical, whatever the hosts say.
    await sql`insert into server_alerts (key, host, metric, detail, value, limit_value) values ('service:malware_scanner:main-1', 'main-1', 'service', 'Malware scanner (ClamAV): not set up', 0, 1)`;
    const missing = (await support.get("/api/server")).json();
    expect(missing.level).toBe("critical");
    expect(missing.alerts).toContainEqual(
      expect.objectContaining({ metric: "service", host: "main-1", detail: "Malware scanner (ClamAV): not set up" }),
    );
    await sql`delete from server_alerts where key = 'service:malware_scanner:main-1'`;
    await db.admin`update admin.server_samples set sampled_at = now() - interval '2 hours'`;
    expect((await support.get("/api/server")).json()).toMatchObject({
      level: "stale",
      hosts: [{ stale: true, level: "stale" }],
    });
    await db.admin`delete from admin.server_samples`;
    await db.admin`delete from admin.server_history`;
    expect((await content.get("/api/attention")).statusCode).toBe(403);
    expect((await support.get("/api/age-groups")).statusCode).toBe(403);
    const ops = await member(["operations"]);
    expect((await ops.get("/api/age-groups")).json().ageGroups.length).toBeGreaterThan(0);
  }, 60_000);
});
