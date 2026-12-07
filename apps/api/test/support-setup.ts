// The set-up of support.test.ts: the console app on the test database, the portal's worker for the reporter's
// mails, and the helpers that make staff, organisations and platform accounts. Its own file so the test file
// holds only the cases (under the 500-line limit). The bindings below are live: support.test.ts calls
// useSupportApp() once at its top, and the hooks fill them before the first case runs.
import { afterAll, beforeAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { connect } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { FakePortal } from "./portal-worker.js";

/** The console key the app seals with; the cases open sealed rows with it. */
export const consoleKey = Buffer.alloc(32, 9);
const config = {
  ...loadConfig(),
  logLevel: "silent" as const,
  consoleKey,
};
/** The superuser's connection to the test database (set by useSupportApp's beforeAll). */
export let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
const origin = config.origin;
let n = 0;
/** The portal's worker for the reporter's mails after answers and status changes. */
export let portal: FakePortal;

/** Registers the file's beforeAll/afterAll: database, migrations, app, seed row and the portal's worker. */
export function useSupportApp(): void {
  beforeAll(async () => {
    ({ db, sql, end } = connect(config));
    await migrate(db.admin);
    app = await buildApp(config, db);
    // The core schema comes without the portal's seed rows; organisations need their kind.
    await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
    portal = new FakePortal(sql).on("ticket_answered", () => ({ result: { told: true, status: "open" } })).start();
  });
  afterAll(async () => {
    portal.stop();
    await app.close();
    await end();
  });
}

/** A signed-in staff member with the given roles (two-step done) and request helpers carrying its cookie. */
export async function member(roles: Role[]) {
  const email = `s${++n}-${Date.now()}@example.test`;
  const name = `Operator ${n}`;
  const { id, startPassword } = await new Auth(db.admin, config).createStaff(email, name, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    id,
    name,
    get: (url: string, headers: Record<string, string> = {}) =>
      app.inject({ method: "GET", url, headers: { ...headers, cookie } }),
    post: (url: string, payload: object = {}) =>
      app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
    put: (url: string, payload: object) => app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
    patch: (url: string, payload: object) => app.inject({ method: "PATCH", url, payload, headers: { cookie, origin } }),
    delete: (url: string) => app.inject({ method: "DELETE", url, headers: { cookie, origin } }),
  };
}

/** An organisation with a member who has a portal account (two-step on) and one without. */
export async function organisation() {
  const slug = `org-${++n}-${Date.now()}`;
  const [t] = await sql<
    { id: string }[]
  >`insert into tenants (slug, name) values (${slug}, ${`Org ${n}`}) returning id`;
  const [acc] = await sql<
    { id: string }[]
  >`insert into accounts (email, name, tenant_id, password_hash, totp_secret, totp_enabled_at)
    values (${`ada@${slug}.test`}, 'Ada Admin', ${t!.id}, 'x', '\\x01', now()) returning id`;
  const [admin] = await sql<
    { id: string }[]
  >`insert into users (tenant_id, email, name, roles, account_id, last_sign_in_at)
    values (${t!.id}, ${`ada@${slug}.test`}, 'Ada Admin', '{org_admin}', ${acc!.id}, now()) returning id`;
  const [lms] = await sql<
    { id: string }[]
  >`insert into users (tenant_id, email, name, roles) values (${t!.id}, ${`lms@${slug}.test`}, 'Lu Lms', '{student}') returning id`;
  return { id: t!.id, slug, admin: admin!.id, account: acc!.id, lms: lms!.id };
}

/** A platform account (no organisation), as a free learner has. */
export async function platformAccount() {
  const email = `free${++n}-${Date.now()}@example.test`;
  const name = `Free ${n}`;
  const [a] = await sql<{ id: string }[]>`insert into accounts (email, name) values (${email}, ${name}) returning id`;
  return { id: a!.id, email, name };
}

/** The purpose of a reading route, as headers (privacy.ts). */
export const AUDIT = {
  "x-academy-access-purpose": "audit",
  "x-academy-access-note": encodeURIComponent("checking the list"),
};
