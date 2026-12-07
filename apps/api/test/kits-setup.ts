// The set-up of kits.test.ts and kits-versions.test.ts: the console app on the test database (with a cell id of
// its own for the platform's academy), and the helpers that make signed-in team members and a topic with one
// block. Its own file so the test files hold only the cases (under the 500-line limit). The bindings below are
// live: each test file calls useKitsApp() once at its top, and the hooks fill them before the first case runs.
import { afterAll, beforeAll, expect } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { connect } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

/** The app's configuration, with this test file's own portal cell id. */
export const config = { ...loadConfig(), logLevel: "silent" as const, portalCellId: `kits-${Date.now()}` };
/** The superuser's connection to the test database (set by useKitsApp's beforeAll). */
export let sql: Sql;
let db: Db;
let end: () => Promise<void>;
/** The console app on the test database (set by useKitsApp's beforeAll). */
export let app: FastifyInstance;
const origin = config.origin;
let n = 0;

/**
 * Registers the files' beforeAll/afterAll: database, migrations, seed row and app, and the clean-up of the shared
 * register and catalogue. `firstNumber` is where the helpers' counter starts: the parts write into one test
 * database, so a later part counts on from its own number and the topic keys it makes never repeat an earlier
 * part's.
 */
export function useKitsApp(firstNumber = 0): void {
  n = firstNumber;
  beforeAll(async () => {
    ({ db, sql, end } = connect(config));
    await migrate(db.admin);
    await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
    app = await buildApp(config, db);
  });
  afterAll(async () => {
    // The register and the catalogue are shared with the other files' tests (commons): leave them as found.
    await sql`delete from kit_catalog where block_id in (select b.id from kit_blocks b join kit_topics t on t.id = b.topic_id where t.title like 'PHP%')`;
    await sql`delete from kit_sources where url like 'https://kits.example.org/%' or url like 'https://intranet.example/%'`;
    await app.close();
    await end();
  });
}

/** A team member with these roles, signed in, and calls with their session. */
export async function member(roles: Role[]) {
  const email = `kit${++n}-${Date.now()}@example.test`;
  const { id, startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  const send =
    (method: "POST" | "PUT" | "PATCH" | "DELETE") =>
    (url: string, payload: object = {}) =>
      app.inject({ method, url, payload, headers: { cookie, origin } });
  return {
    id,
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    post: send("POST"),
    put: send("PUT"),
    patch: send("PATCH"),
    del: send("DELETE"),
    token: async (scope: "read" | "write") => {
      const res = await app.inject({
        method: "POST",
        url: "/api/mcp/tokens",
        payload: { name: "Agent", scope },
        headers: { cookie, origin },
      });
      expect(res.statusCode, res.body).toBe(200);
      return (res.json() as { secret: string }).secret;
    },
  };
}

/** The portal worker's claim (its KitFactory.processNext): the jobs it would take next. */
export const claimable = async () =>
  (
    await sql<{ id: string }[]>`
    select id from kit_jobs where status in ('queued', 'running') and run_after <= now() and (locked_until is null or locked_until < now())
    order by run_after`
  ).map((r) => r.id);

/** A block's text that passes the schema: one objective and an explanation. */
export const BODY = {
  objectives: ["Write a first PHP page"],
  explanation: "PHP runs on the server and sends HTML to the browser.",
};

/** A topic with one competency, one block and one module, made through the routes. */
export async function topicWithBlock(content: Awaited<ReturnType<typeof member>>) {
  const key = `php-${++n}-${Date.now() % 100000}`;
  const created = await content.post("/api/kits", {
    key,
    title: "PHP basics",
    language: "en",
    labLanguage: "php",
    runtimeVersion: "8.4",
  });
  expect(created.statusCode, created.body).toBe(201);
  const id = created.json().topic.id as string;
  const graph = await content.put(`/api/kits/${id}/competencies`, {
    competencies: [
      {
        key: "echo",
        title: "Prints output",
        observable: "writes a page that prints a greeting",
        level: "beginner",
        evidence: "the page shows it",
      },
    ],
  });
  expect(graph.statusCode, graph.body).toBe(200);
  expect(
    (await content.put(`/api/kits/${id}/blocks/first-page`, { title: "A first page", competencies: [{ key: "echo" }] }))
      .statusCode,
  ).toBe(200);
  return { id, key };
}
