// Exercises the protection mode of knowledge sources (the portal's ADR 0482) with in-process HTTP requests.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";

const config = {
  ...loadConfig(),
  logLevel: "silent" as const,
  consoleKey: Buffer.alloc(32, 9),
  mail: { siteName: "Academy" },
};
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
let n = 0;

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
  // The core schema comes without the portal's seed rows: an organisation needs its kind.
  await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
});
afterAll(async () => {
  await app.close();
  await end();
});

async function member(roles: Role[]) {
  const email = `p${++n}-${Date.now()}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Operator ${n}`, roles);
  const origin = config.origin;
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

/** An organisation that asked for the protection mode, as the portal records it. */
async function asking() {
  const slug = `clinic-${++n}-${Date.now()}`;
  const [t] = await sql<{ id: string }[]>`
    insert into tenants (slug, name, knowledge_protection) values (${slug}, ${`Klinik ${n}`}, 'requested') returning id
  `;
  const [r] = await sql<{ id: string }[]>`
    insert into knowledge_protection_requests (tenant_id, responsibility, purpose_basis, contract_flow, readiness)
    values (${t!.id}, 'Klinik Beispiel, Datenschutz: dsb@example.org', 'Fortbildung; Art. 9 Abs. 2 lit. h; DSFA liegt vor',
      'AVV; Prüfmodell auf eigenem Server', 'Freigabe durch die Oberärztin') returning id
  `;
  return { tenantId: t!.id, requestId: r!.id };
}

/** What approving needs besides the ticks: the data processing agreement in a version that names the duties, and a ready review model. */
async function prepared(
  tenantId: string,
  opts: { dpa?: string; own?: string; hosted?: { state: string; on: boolean } } = {},
) {
  const { dpa = "2026-12-1", own = "ok", hosted } = opts;
  if (dpa)
    await sql`
      insert into organisation_contracts (tenant_id, version, signer, controller, processor, details, sections, text_sha256, kind)
      values (${tenantId}, ${dpa}, 'Ada Lovelace, managing director', '{}', '{}', '{}', '[]', 'x', 'dpa')
    `;
  if (own)
    await sql`
      insert into knowledge_review_connections (tenant_id, base_url, model, state)
      values (${tenantId}, 'https://review.example.org', 'qwen3.5:2b', ${own})
    `;
  if (hosted)
    await sql`
      insert into knowledge_review_managed (tenant_id, base_url, model, state, org_enabled)
      values (${tenantId}, 'https://review.internal.example', 'qwen3.5:2b', ${hosted.state}, ${hosted.on})
    `;
}

const ALL = ["contact", "purpose", "special", "dpia", "secrecy", "location", "deletion", "approvers", "tested"];

describe("the protection mode of knowledge sources (the portal's ADR 0482)", () => {
  it("is decided by operations, with a note, once; switched off again with a reason", async () => {
    const ops = await member(["operations"]);
    const { tenantId, requestId } = await asking();
    await prepared(tenantId);
    const open = (await ops.get("/api/knowledge-protection")).json();
    expect(open.available).toBe(true);
    expect(open.requests.find((r: { id: string }) => r.id === requestId)).toMatchObject({
      state: "requested",
      responsibility: expect.stringContaining("Klinik Beispiel"),
      decision: null,
      prerequisites: { dpa: { version: "2026-12-1", ok: true }, review: { kind: "own", ok: true } },
    });
    expect(
      (await ops.put(`/api/knowledge-protection/${requestId}`, { decision: "approved", note: "Passt.", checks: ALL }))
        .statusCode,
    ).toBe(200);
    expect(
      (
        await ops.put(`/api/knowledge-protection/${requestId}`, {
          decision: "declined",
          note: "Zu spät: schon entschieden.",
        })
      ).statusCode,
    ).toBe(409);
    const [t] = await sql<
      { state: string }[]
    >`select knowledge_protection as state from tenants where id = ${tenantId}`;
    expect(t!.state).toBe("on");
    const [log] = await sql<{ action: string }[]>`
      select action from audit_log where tenant_id = ${tenantId} order by seq desc limit 1
    `;
    expect(log!.action).toBe("operator.knowledge_protection_approved");
    const [detail] = await sql<{ detail: { checks: string[] } }[]>`
      select details as detail from audit_log where tenant_id = ${tenantId} order by seq desc limit 1
    `;
    expect(detail!.detail.checks).toEqual(ALL);
    expect((await ops.post(`/api/knowledge-protection/organisations/${tenantId}/off`, { note: "" })).statusCode).toBe(
      400,
    );
    expect(
      (await ops.post(`/api/knowledge-protection/organisations/${tenantId}/off`, { note: "Auf Wunsch" })).statusCode,
    ).toBe(200);
    const [after] = await sql<
      { state: string }[]
    >`select knowledge_protection as state from tenants where id = ${tenantId}`;
    expect(after!.state).toBe("off");
  });

  it("is declined with the organisation seeing the note, and only operations decides", async () => {
    const { tenantId, requestId } = await asking();
    const support = await member(["support"]);
    expect((await support.put(`/api/knowledge-protection/${requestId}`, { decision: "approved" })).statusCode).toBe(
      403,
    );
    const ops = await member(["operations"]);
    expect(
      (await ops.put(`/api/knowledge-protection/${requestId}`, { decision: "declined", note: "Fehlt." })).statusCode,
    ).toBe(400);
    await ops.put(`/api/knowledge-protection/${requestId}`, {
      decision: "declined",
      note: "Die DSFA fehlt; bitte nachreichen.",
    });
    const [r] = await sql<{ note: string; decision: string }[]>`
      select note, decision from knowledge_protection_requests where id = ${requestId}
    `;
    expect(r).toEqual({ note: "Die DSFA fehlt; bitte nachreichen.", decision: "declined" });
    const [t] = await sql<
      { state: string }[]
    >`select knowledge_protection as state from tenants where id = ${tenantId}`;
    expect(t!.state).toBe("declined");
  });
});

describe("approving the protection mode needs the checklist and both prerequisites (process of 01.12.2026)", () => {
  it("refuses an approval without every tick", async () => {
    const ops = await member(["operations"]);
    const { tenantId, requestId } = await asking();
    await prepared(tenantId);
    const res = await ops.put(`/api/knowledge-protection/${requestId}`, {
      decision: "approved",
      checks: ALL.slice(1),
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("checks_missing");
  });

  it("refuses it while the agreement is older than the version with the duties", async () => {
    const ops = await member(["operations"]);
    const { tenantId, requestId } = await asking();
    await prepared(tenantId, { dpa: "2026-11-6" });
    const view = (await ops.get("/api/knowledge-protection")).json();
    expect(view.requests.find((r: { id: string }) => r.id === requestId).prerequisites.dpa).toMatchObject({
      version: "2026-11-6",
      ok: false,
    });
    const res = await ops.put(`/api/knowledge-protection/${requestId}`, { decision: "approved", checks: ALL });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("prerequisites_missing");
  });

  it("accepts a revision of a newer version, and the hosted review model while it is switched on", async () => {
    const ops = await member(["operations"]);
    const { tenantId, requestId } = await asking();
    await prepared(tenantId, { dpa: "2026-12-1.2", own: "", hosted: { state: "ok", on: true } });
    const view = (await ops.get("/api/knowledge-protection")).json();
    expect(view.requests.find((r: { id: string }) => r.id === requestId).prerequisites).toMatchObject({
      dpa: { ok: true },
      review: { kind: "hosted", ok: true },
    });
    expect(
      (await ops.put(`/api/knowledge-protection/${requestId}`, { decision: "approved", checks: ALL })).statusCode,
    ).toBe(200);
  });

  it("counts no review model while the hosted one is on but not reachable, even with an own one", async () => {
    const ops = await member(["operations"]);
    const { tenantId, requestId } = await asking();
    await prepared(tenantId, { hosted: { state: "failed", on: true } });
    const view = (await ops.get("/api/knowledge-protection")).json();
    expect(view.requests.find((r: { id: string }) => r.id === requestId).prerequisites.review).toEqual({
      kind: "hosted",
      ok: false,
    });
    expect(
      (await ops.put(`/api/knowledge-protection/${requestId}`, { decision: "approved", checks: ALL })).statusCode,
    ).toBe(409);
  });

  it("refuses it without any review model", async () => {
    const ops = await member(["operations"]);
    const { tenantId, requestId } = await asking();
    await prepared(tenantId, { own: "" });
    expect(
      (await ops.put(`/api/knowledge-protection/${requestId}`, { decision: "approved", checks: ALL })).statusCode,
    ).toBe(409);
  });
});
