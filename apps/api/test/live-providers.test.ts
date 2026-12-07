/**
 * The platform's approval of its live providers (the portal's ADR 0311): recorded, changed and
 * removed in the AI area by its writers (admin, operations), read by the auditor, closed to the
 * rest; logged; only the platform's rows (an organisation's entries stay theirs).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";

const config = { ...loadConfig(), logLevel: "silent" as const };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
const origin = config.origin;
let n = 0;

const ENTRY = {
  legalBasis: "Art. 6(1)(b) GDPR: the live conversation the learner starts",
  dpaReference: "OpenAI Data Processing Addendum, 2026-10-01, contract folder",
  transferBasis: "adequacy",
  transferDetails: "OpenAI OpCo, LLC, certified under the EU-US Data Privacy Framework for the API platform",
  dataFlows:
    "Audio and transcript of the session and the browser's IP address; not kept after the session, not used for training",
};

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
  // The core schema comes without the portal's seed rows; the organisation below needs its kind,
  // also when this file runs alone.
  await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
});
afterAll(async () => {
  await sql`delete from platform.live_provider_approvals`;
  await sql`delete from live_provider_approvals`;
  await app.close();
  await end();
});
beforeEach(async () => {
  await sql`delete from platform.live_provider_approvals`;
  await sql`delete from live_provider_approvals`;
});

async function member(roles: Role[]) {
  const email = `l${++n}-${Date.now()}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  const [staff] = await db.admin<{ id: string }[]>`select id from admin.staff where email = ${email}`;
  return {
    id: staff!.id,
    name: `Member ${n}`,
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    put: (url: string, payload: object) => app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
    del: (url: string) => app.inject({ method: "DELETE", url, headers: { cookie, origin } }),
  };
}

const audit = (staffId: string) => db.admin<{ action: string; detail: Record<string, unknown> }[]>`
  select action, detail from admin.audit where staff_id = ${staffId} and action like 'live_provider_%' order by at, id`;

describe("the platform's live providers", () => {
  it("are recorded, changed and removed by the AI area's writers, read by the auditor, logged", async () => {
    const ops = await member(["ai"]);
    const admin = await member(["admin"]);
    const auditor = await member(["auditor"]);
    const support = await member(["support"]);

    const start = (await auditor.get("/api/live-providers")).json();
    expect(start).toEqual({
      pairs: [
        { provider: "openai", mode: "live_conversation", approval: null },
        { provider: "mistral", mode: "live_transcription", approval: null },
      ],
    });
    expect((await support.get("/api/live-providers")).statusCode).toBe(403);
    expect((await auditor.put("/api/live-providers/openai/live_conversation", ENTRY)).statusCode).toBe(403);
    expect((await support.put("/api/live-providers/openai/live_conversation", ENTRY)).statusCode).toBe(403);

    // Only the pairs the platform's AI serves; every field needed.
    expect((await ops.put("/api/live-providers/liveavatar/live_tutor", ENTRY)).statusCode).toBe(400);
    expect((await ops.put("/api/live-providers/openai/live_transcription", ENTRY)).statusCode).toBe(400);
    expect(
      (await ops.put("/api/live-providers/openai/live_conversation", { ...ENTRY, dpaReference: " " })).statusCode,
    ).toBe(400);

    const put = await ops.put("/api/live-providers/openai/live_conversation", { ...ENTRY, reviewOn: "2027-06-30" });
    expect(put.statusCode, put.body).toBe(200);
    expect(put.json().pairs[0].approval).toMatchObject({
      ...ENTRY,
      reviewOn: "2027-06-30",
      recordedBy: ops.name,
      updatedBy: ops.name,
    });
    // The platform's row, as the portal reads it.
    const [row] = await sql<
      { tenantId: string | null; recordedBy: string }[]
    >`select tenant_id, recorded_by from platform.live_provider_approvals where provider = 'openai'`;
    expect(row).toEqual({ tenantId: null, recordedBy: ops.id });

    const changed = await admin.put("/api/live-providers/openai/live_conversation", {
      ...ENTRY,
      transferBasis: "scc",
      transferDetails: "OpenAI Ireland Ltd; SCC module 2",
    });
    expect(changed.json().pairs[0].approval).toMatchObject({
      transferBasis: "scc",
      reviewOn: null,
      recordedBy: ops.name,
      updatedBy: admin.name,
    });

    expect((await auditor.del("/api/live-providers/openai/live_conversation")).statusCode).toBe(403);
    const gone = await admin.del("/api/live-providers/openai/live_conversation");
    expect(gone.statusCode).toBe(200);
    expect(gone.json().pairs[0].approval).toBeNull();
    expect((await admin.del("/api/live-providers/openai/live_conversation")).statusCode).toBe(404);

    expect((await audit(ops.id)).map((a) => [a.action, a.detail.transferBasis])).toEqual([
      ["live_provider_recorded", "adequacy"],
    ]);
    expect((await audit(admin.id)).map((a) => a.action)).toEqual(["live_provider_changed", "live_provider_removed"]);
    expect((await audit(admin.id))[0]!.detail).toMatchObject({
      provider: "openai",
      mode: "live_conversation",
      transferDetails: "OpenAI Ireland Ltd; SCC module 2",
    });
  });

  it("shows and touches only the platform's entries, not an organisation's", async () => {
    const ops = await member(["ai"]);
    const [tenant] = await sql<
      { id: string }[]
    >`insert into tenants (slug, name) values (${`k4-${Date.now()}`}, 'K4 GmbH') returning id`;
    await sql`
      insert into live_provider_approvals (tenant_id, provider, mode, legal_basis, dpa_reference, transfer_basis, transfer_details, data_flows)
      values (${tenant!.id}, 'openai', 'live_conversation', ${ENTRY.legalBasis}, ${ENTRY.dpaReference}, 'scc', ${ENTRY.transferDetails}, ${ENTRY.dataFlows})`;
    expect((await ops.get("/api/live-providers")).json().pairs[0].approval).toBeNull();
    expect((await ops.del("/api/live-providers/openai/live_conversation")).statusCode).toBe(404);
    expect((await ops.put("/api/live-providers/openai/live_conversation", ENTRY)).statusCode).toBe(200);
    // The platform's entry is the console's table; the organisation's stays the portal's, untouched.
    expect(await sql`select tenant_id, transfer_basis from platform.live_provider_approvals`).toEqual([
      { tenantId: null, transferBasis: "adequacy" },
    ]);
    expect(
      await sql`select tenant_id, transfer_basis from live_provider_approvals where tenant_id is not null`,
    ).toEqual([{ tenantId: tenant!.id, transferBasis: "scc" }]);
    await sql`delete from tenants where id = ${tenant!.id}`;
  });
});
