// The set-up of moderation.test.ts: the console app on the test database (every address it is asked for
// recorded), the portal's worker for platform jobs, and the helpers (staff, organisations with an author, notices
// as the portal files them, the purpose of a reading). Its own file so the test file holds only the cases (under
// the 500-line limit). The bindings are live: the test file calls useModerationApp() once at its top.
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
let app: FastifyInstance;
/** The portal's worker for the platform jobs (set by the beforeAll; its handlers cleared before each case). */
export let portal: FakePortal;
const origin = config.origin;
/** Every address the app was asked for: nothing personal may be in one. */
export const urls: string[] = [];
let n = 0;

/** Registers the file's hooks: database, migrations, app (recording addresses), seed row, the portal's worker. */
export function useModerationApp(): void {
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
  const email = `moderation${++n}-${Date.now()}@example.test`;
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
    put: (url: string, payload: object) => app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
  };
}

/** The purpose of a reading, as a body: a legal duty, a DSA notice. */
export const purpose = { accessPurpose: "legal_duty", accessNote: "DSA notice" };
/** The same purpose as the reading routes take it: request headers. */
export const headers = {
  "x-academy-access-purpose": "legal_duty",
  "x-academy-access-note": encodeURIComponent("DSA notice"),
};

/** An organisation with an author (an account of the organisation). */
export async function organisation() {
  const slug = `mod-org-${++n}-${Date.now()}`;
  const [t] = await sql<
    { id: string }[]
  >`insert into tenants (slug, name) values (${slug}, ${`Org ${n}`}) returning id`;
  const [acc] = await sql<
    { id: string }[]
  >`insert into accounts (email, name, tenant_id, password_hash) values (${`author@${slug}.test`}, 'Ada Author', ${t!.id}, 'x') returning id`;
  return { id: t!.id, name: `Org ${n}`, account: acc!.id, email: `author@${slug}.test` };
}

/** A notice as the portal files it. */
export async function notice(o: {
  tenantId: string | null;
  account: string | null;
  handler: "organisation" | "platform";
  ground?: "illegal" | "terms";
  status?: "open" | "decided";
  kind?: string;
}) {
  const ground = o.ground ?? "illegal";
  const [row] = await sql<{ id: string; ref: string }[]>`
    insert into content_notices (source, reporter_name, reporter_email, item_kind, item_id, item_label, item_link, item_excerpt, tenant_id, affected_account_id,
      ground, category, explanation, good_faith, handler, status, decided_at, decision)
    values ('portal', 'Rita Reporter', 'rita@reporter.test', ${o.kind ?? "community_post"}, gen_random_uuid(), 'A post about cats', '/community#topic=x', 'The reported words',
      ${o.tenantId}, ${o.account}, ${ground}, ${ground === "illegal" ? "illegal_hate_violence" : "terms_spam"}, 'It insults a group of people.', true, ${o.handler},
      ${o.status ?? "open"}, ${o.status === "decided" ? new Date() : null}, ${o.status === "decided" ? "no_action" : null})
    returning id, ref`;
  return { id: row!.id, ref: Number(row!.ref) };
}
