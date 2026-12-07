// The set-up of privacy.test.ts: the console app on the test database (every address it is asked for
// recorded), the portal's worker for platform jobs, and the helpers (staff, organisations, platform accounts,
// tickets, the log and the jobs of a staff member, a purpose as query or headers). Its own file so the test file
// holds only the cases (under the 500-line limit). The bindings are live: the test file calls usePrivacyApp() once.
import { afterAll, beforeAll, beforeEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";
import { FakePortal } from "./portal-worker.js";

const config = { ...loadConfig(), logLevel: "silent" as const };
/** The connection to the test database (set by the beforeAll). */
export let sql: Sql;
let db: Db;
let end: () => Promise<void>;
/** The console app under test (set by the beforeAll). */
export let app: FastifyInstance;
/** The portal's worker for the platform jobs (set by the beforeAll; its handlers cleared before each case). */
export let portal: FakePortal;
const origin = config.origin;
/** Every address the app was asked for: no search term and no purpose may be in one (they reach the server's access log). */
export const urls: string[] = [];
let n = 0;

/** Registers the file's hooks: database, migrations, app (recording addresses), seed row, the portal's worker. */
export function usePrivacyApp(): void {
  beforeAll(async () => {
    ({ db, sql, end } = connect(config));
    await migrate(db.admin);
    app = await buildApp(config, db);
    app.addHook("onRequest", async (req) => {
      urls.push(req.url);
    });
    // The core schema comes without the portal's seed rows; organisations need their kind.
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

/** A signed-in staff member with the given roles (two-step done) and request helpers carrying its cookie. */
export async function member(roles: Role[]) {
  const email = `privacy${++n}-${Date.now()}@example.test`;
  const { id, startPassword } = await new Auth(db.admin, config).createStaff(email, `Operator ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    id,
    email,
    get: (url: string, headers: Record<string, string> = {}) =>
      app.inject({ method: "GET", url, headers: { ...headers, cookie } }),
    post: (url: string, payload: object = {}) =>
      app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
    delete: (url: string, payload?: object) =>
      app.inject({ method: "DELETE", url, headers: { cookie, origin }, ...(payload ? { payload } : {}) }),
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

/** An organisation with a member who has an account of the organisation. */
export async function organisation() {
  const slug = `privacy-org-${++n}-${Date.now()}`;
  const [t] = await sql<
    { id: string }[]
  >`insert into tenants (slug, name) values (${slug}, ${`Org ${n}`}) returning id`;
  const [acc] = await sql<
    { id: string }[]
  >`insert into accounts (email, name, tenant_id, password_hash) values (${`ada@${slug}.test`}, 'Ada Member', ${t!.id}, 'x') returning id`;
  const [u] = await sql<{ id: string }[]>`insert into users (tenant_id, email, name, roles, account_id, last_sign_in_at)
    values (${t!.id}, ${`ada@${slug}.test`}, 'Ada Member', '{student}', ${acc!.id}, now()) returning id`;
  return { id: t!.id, slug, user: u!.id, account: acc!.id };
}

/** A platform account (no organisation of its own), learning at an organisation. */
export async function platformAccount(org?: { id: string }) {
  const email = `free${++n}-${Date.now()}@learner.test`;
  const [a] = await sql<
    { id: string }[]
  >`insert into accounts (email, name, password_hash) values (${email}, ${`Fritz ${n}`}, 'x') returning id`;
  const [u] = org
    ? await sql<
        { id: string }[]
      >`insert into users (tenant_id, email, name, roles, account_id, external) values (${org.id}, ${email}, ${`Fritz ${n}`}, '{student}', ${a!.id}, true) returning id`
    : [];
  return { id: a!.id, email, user: u?.id ?? null };
}

/** A ticket in the platform's queue, by a platform account. */
export async function ticket(category = "question", by?: string) {
  const reporter = by ?? (await platformAccount()).id;
  const [t] = await sql<{ id: string; number: string }[]>`
    insert into support_tickets (tenant_id, reporter_account_id, queue, subject, category) values (null, ${reporter}, 'platform', ${`Ticket ${++n}`}, ${category}) returning id, number::text`;
  return { id: t!.id, number: Number(t!.number) };
}

/** The console's log details of that staff member for that action, oldest first. */
export const auditOf = (staffId: string, action: string) =>
  sql<
    { detail: Record<string, unknown> }[]
  >`select detail from admin.audit where staff_id = ${staffId} and action = ${action} order by id`;
/** The platform jobs that staff member asked for, oldest first. */
export const jobsOf = (email: string) =>
  sql<
    { kind: string; payload: Record<string, unknown> }[]
  >`select kind, payload from platform_jobs where requested_by = ${email} order by created_at`;
/** The purpose of a reading: a data request, asked by email. */
export const WHY = { accessPurpose: "data_request", accessNote: "asked by email" };
/** These fields as a query string. */
export const query = (o: Record<string, string | number>) =>
  new URLSearchParams(Object.entries(o).map(([k, v]) => [k, String(v)])).toString();
/** The purpose and a search term as the reading routes take them: request headers, URI-encoded. */
const NAMES: Record<string, string> = {
  accessPurpose: "x-academy-access-purpose",
  accessNote: "x-academy-access-note",
  ticket: "x-academy-access-ticket",
  q: "x-academy-search",
};
/** These fields as the reading routes take them: request headers, URI-encoded. */
export const heads = (o: Record<string, string | number>) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [NAMES[k]!, encodeURIComponent(String(v))]));
