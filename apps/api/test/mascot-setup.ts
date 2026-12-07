// The set-up of mascot.test.ts: the console app on the test database, emptying the mascot's tables, and the
// helpers that need the app or the database (staff, uploading a whole set, the log, what is stored). The byte
// fixtures are in mascot-files.ts. Its own file so the test file holds only the cases (under the 500-line
// limit). The bindings are live: the test file calls useMascotApp() once at its top, and the hooks fill them.
import { afterAll, beforeAll, expect } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { Manifest } from "../src/mascot.js";
import { connect } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import type { set } from "./mascot-files.js";

const config = { ...loadConfig(), logLevel: "silent" as const };
/** The connection to the test database (set by the beforeAll). */
export let sql: Sql;
let db: Db;
let end: () => Promise<void>;
/** The console app under test (set by the beforeAll). */
export let app: FastifyInstance;
const origin = config.origin;
let n = 0;

/** Empties the mascot's tables (before each case of the set). */
export const clear = async () => {
  await sql`delete from platform_mascot_files`;
  await sql`delete from platform_mascot`;
};
/** Registers the file's hooks: database, migrations and app; closed after all. */
export function useMascotApp(): void {
  beforeAll(async () => {
    ({ db, sql, end } = connect(config));
    await migrate(db.admin);
    app = await buildApp(config, db);
    await clear();
  });
  afterAll(async () => {
    await clear();
    await app.close();
    await end();
  });
}

/** A signed-in staff member with the given roles (two-step done) and request helpers carrying its cookie. */
export async function member(roles: Role[]) {
  const email = `mascot${++n}-${Date.now()}@example.test`;
  const { id, startPassword } = await new Auth(db.admin, config).createStaff(email, `Mascot ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  const raw = (url: string, bytes: Buffer) =>
    app.inject({
      method: "PUT",
      url,
      payload: bytes,
      headers: { cookie, origin, "content-type": "application/octet-stream" },
    });
  return {
    id,
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    post: (url: string, payload: object = {}) =>
      app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
    put: (url: string, payload: object) => app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
    file: (name: string, bytes: Buffer) => raw(`/api/mascot/files/${name}`, bytes),
    slot: (slot: string, bytes: Buffer, draft = false) =>
      raw(`/api/mascot/${draft ? "draft/" : ""}slots/${slot}`, bytes),
    del: (url: string) => app.inject({ method: "DELETE", url, headers: { cookie, origin } }),
  };
}
type Member = Awaited<ReturnType<typeof member>>;

/** Sends a set's manifest and then each of its files, as that administrator. */
export async function uploadAll(admin: Member, s: Awaited<ReturnType<typeof set>>) {
  expect((await admin.post("/api/mascot/manifest", s.manifest)).statusCode).toBe(200);
  const results = [];
  for (const [name, b] of Object.entries(s.files)) results.push(await admin.file(name, b));
  return results;
}

/** The console's mascot log rows of that staff member, oldest first. */
export const audit = (staffId: string) => db.admin<{ action: string; detail: Record<string, unknown> }[]>`
  select action, detail from admin.audit where staff_id = ${staffId} and action like 'mascot_%' order by at, id`;
/** The stored mascot row and its files. */
export const stored = async () => {
  const [r] = await sql<
    { manifest: Manifest; version: string; pendingVersion: string | null }[]
  >`select manifest, version, pending_version from platform_mascot where id`;
  const files = await sql<
    { version: string; name: string; sha256: string; bytes: Buffer }[]
  >`select version, name, sha256, bytes from platform_mascot_files order by name`;
  return { ...r!, files };
};
