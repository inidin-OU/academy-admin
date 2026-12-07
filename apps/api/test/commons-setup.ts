// The set-up of commons.test.ts: Mojeek and Brave faked on a local server, the console app with and without
// the portal's master key on the test database, and the staff helper. Its own file so the test file holds only
// the cases (under the 500-line limit). The bindings are live: the test file calls useCommonsApp() once at its
// top, and the hooks fill them before the first case runs.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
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
/** The app's config, made in the beforeAll once the fake search server has its port. */
let config: ReturnType<typeof loadConfig>;
/** The connection to the test database (set by the beforeAll). */
export let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
/** The same console without the portal's master key. */
let keyless: FastifyInstance;
let n = 0;

/**
 * Mojeek and Brave on a local server, as their APIs answer: one key each that they accept.
 * The `refusing` getter passed to useCommonsApp() makes them refuse every key, as after the key was revoked
 * (the test file's `refuse` flag, which its cases switch).
 */
let fake: Server;
/** The search words the fake server was asked for, in order. */
export const queries: string[] = [];
/** The one key the fake Mojeek accepts. */
export const MOJEEK_KEY = "mojeek-key-0123456789";
/** The one key the fake Brave accepts. */
export const BRAVE_KEY = "brave-key-0123456789";

/** Registers the file's hooks: the fake search server (refusing while `refusing()` says so), database, both apps. */
export function useCommonsApp(refusing: () => boolean): void {
  beforeAll(async () => {
    fake = createServer((req, res) => {
      const url = new URL(req.url!, "http://local");
      queries.push(url.searchParams.get("q") ?? "");
      res.setHeader("content-type", "application/json");
      if (url.pathname === "/search") {
        const ok = !refusing() && url.searchParams.get("api_key") === MOJEEK_KEY;
        return res.end(
          JSON.stringify(
            ok
              ? {
                  response: {
                    status: "OK",
                    results: [
                      {
                        url: "https://eur-lex.europa.eu/eli/reg/2016/679/oj",
                        title: "<b>GDPR</b>",
                        desc: "The regulation",
                        pdate: 1_700_000_000,
                      },
                    ],
                  },
                }
              : { response: { status: "ERROR: api key invalid" } },
          ),
        );
      }
      if (url.pathname === "/res/v1/web/search") {
        if (refusing() || req.headers["x-subscription-token"] !== BRAVE_KEY)
          return res.writeHead(401).end(JSON.stringify({ error: { message: "bad token" } }));
        return res.end(
          JSON.stringify({ web: { results: [{ url: "https://example.org/a", title: "A", description: "first" }] } }),
        );
      }
      res.writeHead(404).end("{}");
    });
    await new Promise<void>((done) => fake.listen(0, "127.0.0.1", done));
    const base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
    config = { ...loadConfig(), logLevel: "silent" as const, consoleKey, search: { mojeekUrl: base, braveUrl: base } };
    ({ db, sql, end } = connect(config));
    await migrate(db.admin);
    app = await buildApp(config, db);
    keyless = await buildApp({ ...config, consoleKey: null }, db);
  });
  afterAll(async () => {
    await app.close();
    await keyless.close();
    await end();
    await new Promise((done) => fake.close(done));
  });
}

/** A signed-in staff member with the given roles, with request helpers for both apps carrying its cookie. */
export async function member(roles: Role[]) {
  const email = `c${++n}-${Date.now()}@example.test`;
  const origin = config.origin;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  const on = (to: FastifyInstance) => {
    const send =
      (method: "POST" | "PUT" | "PATCH" | "DELETE") =>
      (url: string, payload: object = {}) =>
        to.inject({ method, url, payload, headers: { cookie, origin } });
    return {
      get: (url: string) => to.inject({ method: "GET", url, headers: { cookie } }),
      post: send("POST"),
      put: send("PUT"),
      patch: send("PATCH"),
      del: send("DELETE"),
    };
  };
  return { ...on(app), keyless: on(keyless) };
}
