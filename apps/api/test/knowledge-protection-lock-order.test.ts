/**
 * Pinning test for the lock order of a decision on a knowledge-protection request (ADR 0026, the portal's ADR 0315):
 * it takes the organisation's row before the request's, as the portal's erasure of an organisation does.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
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

/** A signed-in member of the team with these roles, as knowledge-protection.test.ts signs one in. */
async function member(roles: Role[]) {
  const email = `lock${++n}-${Date.now()}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Operator ${n}`, roles);
  const origin = config.origin;
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    put: (url: string, payload: object) => app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
  };
}

/** An organisation that asked for the protection mode and meets both prerequisites. */
async function asking() {
  const slug = `lock-clinic-${++n}-${Date.now()}`;
  const [t] = await sql<{ id: string }[]>`
    insert into tenants (slug, name, knowledge_protection) values (${slug}, ${`Klinik ${n}`}, 'requested') returning id
  `;
  const tenantId = t!.id;
  const [r] = await sql<{ id: string }[]>`
    insert into knowledge_protection_requests (tenant_id, responsibility, purpose_basis, contract_flow, readiness)
    values (${tenantId}, 'Klinik Beispiel, Datenschutz: dsb@example.org', 'Fortbildung; Art. 9 Abs. 2 lit. h; DSFA liegt vor',
      'AVV; Prüfmodell auf eigenem Server', 'Freigabe durch die Oberärztin') returning id
  `;
  await sql`
    insert into organisation_contracts (tenant_id, version, signer, controller, processor, details, sections, text_sha256, kind)
    values (${tenantId}, '2026-12-1', 'Ada Lovelace, managing director', '{}', '{}', '{}', '[]', 'x', 'dpa')
  `;
  await sql`
    insert into knowledge_review_connections (tenant_id, base_url, model, state)
    values (${tenantId}, 'https://review.example.org', 'qwen3.5:2b', 'ok')
  `;
  return { tenantId, requestId: r!.id };
}

const ALL = ["contact", "purpose", "special", "dpia", "secrecy", "location", "deletion", "approvers", "tested"];

/** A transaction that locks the organisation's row FOR UPDATE, as the erasure does, and keeps it until `release`. */
function holdOrganisation(tenantId: string) {
  let release!: () => void, held!: (pid: number) => void;
  const released = new Promise<void>((r) => (release = r));
  const pid = new Promise<number>((r) => (held = r));
  const done = sql.begin(async (tx) => {
    await tx`select id from tenants where id = ${tenantId} for update`;
    held((await tx<{ pid: number }[]>`select pg_backend_pid() as pid`)[0]!.pid);
    await released;
  });
  // A holder that fails before it holds the lock must not leave the test waiting for its pid.
  void done.catch(() => held(0));
  return { pid, release, done };
}

/** Whether the decision has reached the row locked by the other transaction. */
async function waitingFor(holder: number) {
  const [waiter] = await sql`select 1 from pg_stat_activity
    where datname = current_database() and ${holder}::int = any(pg_blocking_pids(pid))`;
  return !!waiter;
}

/** Whether nobody holds a lock on the request: another connection locks it at once (NOWAIT) and lets go. */
async function requestFree(id: string): Promise<boolean> {
  try {
    await sql.begin((tx) => tx`select id from knowledge_protection_requests where id = ${id} for update nowait`);
    return true;
  } catch (err) {
    if ((err as { code?: string }).code === "55P03") return false;
    throw err;
  }
}

it("deciding waits for the organisation's row before it locks the request, then decides as before", async () => {
  const ops = await member(["operations"]);
  const { tenantId, requestId } = await asking();
  const h = holdOrganisation(tenantId);
  const holder = await h.pid;
  const run = ops
    .put(`/api/knowledge-protection/${requestId}`, { decision: "approved", checks: ALL })
    .then((res) => res);
  try {
    await expect.poll(() => waitingFor(holder), { timeout: 10000 }).toBe(true);
    expect(await requestFree(requestId)).toBe(true);
  } finally {
    h.release();
    await h.done;
    await run;
  }
  expect((await run).statusCode).toBe(200);
  const [t] = await sql<{ state: string }[]>`select knowledge_protection as state from tenants where id = ${tenantId}`;
  expect(t!.state).toBe("on");
  const [r] = await sql<
    { decision: string }[]
  >`select decision from knowledge_protection_requests where id = ${requestId}`;
  expect(r!.decision).toBe("approved");
}, 60_000);

it("a request that is not there (or whose organisation was erased) is not found, as before", async () => {
  const ops = await member(["operations"]);
  const { tenantId, requestId } = await asking();
  await sql`delete from tenants where id = ${tenantId}`;
  for (const id of [requestId, "00000000-0000-4000-8000-000000000000"]) {
    const res = await ops.put(`/api/knowledge-protection/${id}`, { decision: "approved", checks: ALL });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe("not_found");
  }
});
