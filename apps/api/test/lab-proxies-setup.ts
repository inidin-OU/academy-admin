// The set-up of lab-proxies.test.ts: the console app (lab tunnel on, a portal API address) on the test database,
// a local proxy that refuses every tunnel and records what it was asked, and the staff helper. Its own file so
// the test file holds only the cases (under the 500-line limit). The bindings are live: the test file calls
// useLabProxiesApp() once at its top, and the hooks fill them before the first case runs.
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import { afterAll, beforeAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { connect } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

/** The console key the app seals with; the cases open sealed rows with it. */
export const consoleKey = Buffer.alloc(32, 9);
/** The app's config; the cases switch the lab tunnel and door on it. */
export const config = {
  ...loadConfig(),
  logLevel: "silent" as const,
  consoleKey,
  portalApiUrl: "https://api.academy.test" as string | null,
  labTunnel: true,
  labDoor: null as string | null,
};
/** The connection to the test database (set by the beforeAll). */
export let sql: Sql;
let db: Db;
let end: () => Promise<void>;
/** The console app under test (set by the beforeAll). */
let app: FastifyInstance;
const origin = config.origin;
let n = 0;

/** A proxy that refuses every tunnel and keeps what it was asked with. */
export let proxy: Server;
/** What the proxy was asked with, in order. */
export const asked: { url: string | undefined; headers: IncomingHttpHeaders }[] = [];

/** Registers the file's hooks: database, migrations, app, seed row and the refusing proxy; closed after all. */
export function useLabProxiesApp(): void {
  beforeAll(async () => {
    ({ db, sql, end } = connect(config));
    await migrate(db.admin);
    app = await buildApp(config, db);
    // The core schema comes without the portal's seed rows; organisations need their kind.
    await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
    proxy = createServer((_req, res) => res.writeHead(405).end());
    proxy.on("connect", (req, socket) => {
      asked.push({ url: req.url, headers: req.headers });
      socket.end("HTTP/1.1 407 Proxy Authentication Required\r\ncontent-length: 0\r\n\r\n");
    });
    await new Promise<void>((done) => proxy.listen(0, "127.0.0.1", done));
  });
  afterAll(async () => {
    await app.close();
    await end();
    await new Promise((done) => proxy.close(done));
  });
}

/** A signed-in staff member with the given roles (two-step done) and request helpers carrying its cookie. */
export async function member(roles: Role[]) {
  const email = `l${++n}-${Date.now()}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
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
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    post: send("POST"),
    put: send("PUT"),
    patch: send("PATCH"),
    del: send("DELETE"),
  };
}
