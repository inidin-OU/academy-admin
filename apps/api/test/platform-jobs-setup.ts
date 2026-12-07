// The set-up of platform-jobs.test.ts and platform-jobs-tools.test.ts: the console app on the test database, the
// stand-in for the portal's worker that does the jobs, and the helpers that make staff, organisations and free
// learners and read back the jobs and the audit. Its own file so the test files hold only the cases (under the
// 500-line limit). The bindings below are live: each test file calls usePlatformJobsApp() once at its top, and the
// hooks fill them before the first case runs.
import { afterAll, beforeAll, beforeEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { connect } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { FakePortal } from "./portal-worker.js";

// The mail key: the ticket mails go out through the console itself (ADR 0004).
const config = { ...loadConfig(), logLevel: "silent" as const, mailKey: Buffer.alloc(32, 9) };
/** The superuser's connection to the test database (set by usePlatformJobsApp's beforeAll). */
export let sql: Sql;
let db: Db;
let end: () => Promise<void>;
/** The console app on the test database (set by usePlatformJobsApp's beforeAll). */
export let app: FastifyInstance;
/** The stand-in for the portal's worker; each case sets the handlers it needs (cleared before every case). */
export let portal: FakePortal;
const origin = config.origin;
let n = 0;

/** Registers the file's hooks: database, migrations, app, seed row, the portal's worker and its cleared handlers. */
export function usePlatformJobsApp(): void {
  beforeAll(async () => {
    ({ db, sql, end } = connect(config));
    await migrate(db.admin);
    app = await buildApp(config, db);
    await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
    portal = new FakePortal(sql).start();
  });
  afterAll(async () => {
    portal.stop();
    await app.close();
    await end();
  });
  beforeEach(() => portal.handlers.clear());
}

/** A signed-in staff member with the given roles (two-step done), request helpers carrying its cookie and MCP tokens. */
export async function member(roles: Role[]) {
  const email = `jobs${++n}-${Date.now()}@example.test`;
  const { id, startPassword } = await new Auth(db.admin, config).createStaff(email, `Operator ${n}`, roles);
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
    patch: (url: string, payload: object) => app.inject({ method: "PATCH", url, payload, headers: { cookie, origin } }),
    delete: (url: string, payload?: object) =>
      app.inject({ method: "DELETE", url, headers: { cookie, origin }, ...(payload ? { payload } : {}) }),
    raw: (url: string, body: Buffer, headers: Record<string, string> = {}) =>
      app.inject({
        method: "POST",
        url,
        payload: body,
        headers: { cookie, origin, "content-type": "application/octet-stream", ...headers },
      }),
    token: async (scope: "read" | "write") => {
      const res = await app.inject({
        method: "POST",
        url: "/api/mcp/tokens",
        payload: { name: "Claude", scope },
        headers: { cookie, origin },
      });
      return (res.json() as { secret: string }).secret;
    },
  };
}

/** An organisation with one member (a student) who has a portal account. */
export async function organisation() {
  const slug = `jobs-org-${++n}-${Date.now()}`;
  const [t] = await sql<
    { id: string }[]
  >`insert into tenants (slug, name) values (${slug}, ${`Org ${n}`}) returning id`;
  const [acc] = await sql<
    { id: string }[]
  >`insert into accounts (email, name, tenant_id, password_hash) values (${`ada@${slug}.test`}, 'Ada', ${t!.id}, 'x') returning id`;
  const [u] = await sql<{ id: string }[]>`insert into users (tenant_id, email, name, roles, account_id, last_sign_in_at)
    values (${t!.id}, ${`ada@${slug}.test`}, 'Ada', '{student}', ${acc!.id}, now()) returning id`;
  return { id: t!.id, user: u!.id, account: acc!.id };
}
/** A free learner's platform account (no organisation); gives its id. */
export const learner = async () =>
  (
    await sql<
      { id: string }[]
    >`insert into accounts (email, name) values (${`free${++n}-${Date.now()}@example.test`}, 'Free') returning id`
  )[0]!.id;
/** The platform jobs one staff member asked for, oldest first. */
export const jobsOf = (email: string) => sql<
  { id: string; kind: string; payload: Record<string, unknown>; requestedBy: string; status: string }[]
>`
  select id, kind, payload, requested_by, status from platform_jobs where requested_by = ${email} order by created_at`;
/** The audit details one staff member's action left, oldest first. */
export const auditOf = (staffId: string, action: string) =>
  sql<
    { detail: Record<string, unknown> }[]
  >`select detail from admin.audit where staff_id = ${staffId} and action = ${action} order by id`;

/** The purpose every action on a person states (privacy.ts). */
export const WHY = { accessPurpose: "sign_in_help", accessNote: "asked by email" };
/** The organisation's instruction when none of its administrators can be reached (the portal's ADR 0433). */
export const NO_ADMIN = {
  noReachableAdmin: true,
  verification: "Called the managing director at the number in the register.",
};
/** What an action on an organisation's member sends: the purpose and the organisation's instruction. */
export const MEMBER = { ...WHY, ...NO_ADMIN };
/** The purpose as the audit records it for WHY. */
export const WHY_LOGGED = { purpose: "sign_in_help", note: "asked by email", ticket: null };

/** A small PNG picture (its signature and some bytes) for the picture uploads. */
export const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
