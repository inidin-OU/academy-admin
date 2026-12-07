// Exercises the console's sign-in with in-process HTTP requests.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, portalState, type Db, type Sql } from "../src/db.js";
import { connect } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

const config = { ...loadConfig(), logLevel: "silent" as const };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
const origin = { origin: config.origin };
const code = (secret: string, step = totpStep()) => hotp(base32Decode(secret), step);
const post = (url: string, payload: unknown, headers: Record<string, string> = origin) =>
  app.inject({ method: "POST", url, payload: payload as object, headers });
const cookieOf = (res: { headers: Record<string, unknown> }) => String(res.headers["set-cookie"] ?? "").split(";")[0]!;

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
});
afterAll(async () => {
  await app.close();
  await end();
});

/** Through password change and authenticator setup to a session; returns the cookie and secret. */
async function firstSignIn(email: string, step = totpStep()) {
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, "Ada Admin", ["admin"]);
  const login = await post("/api/auth/login", { email, password: startPassword });
  expect(login.json().next).toBe("password");
  const pw = await post("/api/auth/password", { ticket: login.json().ticket, password: "a long new passphrase" });
  expect(pw.json().next).toBe("enroll");
  const { ticket, secret, uri } = pw.json();
  expect(uri).toMatch(/^otpauth:\/\/totp\//);
  const done = await post("/api/auth/enroll", { ticket, code: code(secret, step) });
  expect(done.json().next).toBe("done");
  return { cookie: cookieOf(done), secret, setCookie: String(done.headers["set-cookie"]) };
}

describe("the console's sign-in", () => {
  it("needs the core schema the console expects", async () => {
    expect(await portalState(db.core, config.coreSchemaMin)).toBe("ready");
    expect(await portalState(db.core, "9999_from_the_future.sql")).toBe("old");
  });

  it("replaces the start password and sets up the second step before the first session", async () => {
    const { cookie, setCookie } = await firstSignIn("ada@example.test");
    expect(setCookie).toMatch(/HttpOnly/);
    expect(setCookie).toMatch(/SameSite=Strict/);
    expect(setCookie).toMatch(/Secure/);
    expect(cookie).toMatch(/^__Host-admin_session=/);
    const me = await app.inject({ method: "GET", url: "/api/me", headers: { cookie } });
    expect(me.statusCode).toBe(200);
    expect(me.json().staff).toMatchObject({ email: "ada@example.test", roles: ["admin"] });
    const out = await post("/api/auth/logout", {}, { ...origin, cookie });
    expect(out.statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/me", headers: { cookie } })).statusCode).toBe(401);
  });

  it("asks every later sign-in for the code, and takes each code once", async () => {
    // One time window for the whole test (a code is valid one window either side of now).
    const step = totpStep();
    const { secret } = await firstSignIn("ben@example.test", step);
    const login = await post("/api/auth/login", { email: "ben@example.test", password: "a long new passphrase" });
    expect(login.json().next).toBe("totp");
    // The setup's code has been used, also when it is still valid; the next window's works.
    expect((await post("/api/auth/totp", { ticket: login.json().ticket, code: code(secret, step) })).json().error).toBe(
      "wrong_code",
    );
    const ok = await post("/api/auth/totp", { ticket: login.json().ticket, code: code(secret, step + 1) });
    expect(ok.json().next).toBe("done");
  });

  it("refuses changes from other origins and wrong passwords alike, and locks after ten", async () => {
    await new Auth(db.admin, config).createStaff("cy@example.test", "Cy", ["support"]);
    expect(
      (
        await post(
          "/api/auth/login",
          { email: "cy@example.test", password: "x" },
          { origin: "https://portal.academy.test" },
        )
      ).statusCode,
    ).toBe(403);
    expect((await post("/api/auth/login", { email: "nobody@example.test", password: "x" })).json().error).toBe(
      "invalid_credentials",
    );
    for (let i = 0; i < 10; i++) await post("/api/auth/login", { email: "cy@example.test", password: "wrong" });
    const [cy] = await db.admin<
      { lockedUntil: Date | null }[]
    >`select locked_until from admin.staff where email = 'cy@example.test'`;
    expect(cy!.lockedUntil!.getTime()).toBeGreaterThan(Date.now());
    // Locked, the account answers as an unknown one does: the lockout reveals no account.
    const lockedAnswer = await post("/api/auth/login", { email: "cy@example.test", password: "wrong" });
    const unknownAnswer = await post("/api/auth/login", { email: "nobody@example.test", password: "wrong" });
    expect([lockedAnswer.statusCode, lockedAnswer.json()]).toEqual([unknownAnswer.statusCode, unknownAnswer.json()]);
    expect(lockedAnswer.json().error).toBe("invalid_credentials");
  }, 120_000); // a dozen password checks (scrypt) on purpose

  it("counts wrong codes towards the lockout: the password gives no fresh tries", async () => {
    const step = totpStep();
    const { secret } = await firstSignIn("dee@example.test", step);
    const login = () => post("/api/auth/login", { email: "dee@example.test", password: "a long new passphrase" });
    const wrong = (ticket: string) => post("/api/auth/totp", { ticket, code: code(secret, step + 5) });
    // Four wrong codes, then the password again: the count stays.
    let ticket = (await login()).json().ticket as string;
    for (let i = 0; i < 4; i++) expect((await wrong(ticket)).json().error).toBe("wrong_code");
    ticket = (await login()).json().ticket;
    const [after] = await db.admin<
      { failedLogins: number }[]
    >`select failed_logins from admin.staff where email = 'dee@example.test'`;
    expect(after!.failedLogins).toBe(4);
    // A ticket's fifth try ends it; the tenth failure in all locks the account, also its open ticket.
    for (let i = 0; i < 5; i++) await wrong(ticket);
    expect((await wrong(ticket)).json().error).toBe("ticket_expired");
    ticket = (await login()).json().ticket;
    expect((await wrong(ticket)).json().error).toBe("wrong_code");
    expect((await post("/api/auth/totp", { ticket, code: code(secret, step + 1) })).json().error).toBe(
      "ticket_expired",
    );
    // Even the right password, while locked: the same answer as a wrong one, so the lockout tells no guess apart.
    expect((await login()).json().error).toBe("invalid_credentials");
    const log = await db.admin<
      { how: string }[]
    >`select a.detail->>'how' as how from admin.audit a join admin.staff s on s.id = a.staff_id where s.email = 'dee@example.test' and a.action = 'login_failed'`;
    expect(log.map((l) => l.how)).toEqual(Array(10).fill("code"));
    // The console's log names the real reason, which the answer does not.
    const refused = await db.admin<
      { reason: string; ok: string }[]
    >`select a.detail->>'reason' as reason, a.detail->>'password_ok' as ok from admin.audit a join admin.staff s on s.id = a.staff_id where s.email = 'dee@example.test' and a.action = 'login_refused'`;
    expect(refused).toEqual([{ reason: "locked", ok: "true" }]);
  }, 120_000);

  it("resets the count only once the second step passed", async () => {
    const step = totpStep();
    const { secret } = await firstSignIn("eve@example.test", step);
    const login = () => post("/api/auth/login", { email: "eve@example.test", password: "a long new passphrase" });
    const ticket = (await login()).json().ticket as string;
    expect((await post("/api/auth/totp", { ticket, code: code(secret, step + 5) })).json().error).toBe("wrong_code");
    const count = async () =>
      (
        await db.admin<
          { failedLogins: number }[]
        >`select failed_logins from admin.staff where email = 'eve@example.test'`
      )[0]!.failedLogins;
    expect(await count()).toBe(1);
    expect((await post("/api/auth/totp", { ticket, code: code(secret, step + 1) })).json().next).toBe("done");
    expect(await count()).toBe(0);
  }, 60_000);

  it("limits the sign-in's requests per address", async () => {
    const limited = await buildApp({ ...config, authPerMinute: 3 }, db);
    try {
      const attempt = (ip: string) =>
        limited.inject({
          method: "POST",
          url: "/api/auth/login",
          payload: { email: "nobody@example.test", password: "x" },
          headers: origin,
          remoteAddress: ip,
        });
      for (let i = 0; i < 3; i++) expect((await attempt("192.0.2.10")).statusCode).toBe(401);
      expect((await attempt("192.0.2.10")).json().error).toBe("rate_limited");
      expect(
        (
          await limited.inject({
            method: "POST",
            url: "/api/auth/totp",
            payload: { ticket: "x".repeat(30), code: "123456" },
            headers: origin,
            remoteAddress: "192.0.2.10",
          })
        ).statusCode,
      ).toBe(429);
      // Another address isn't held up; signing out never is.
      expect((await attempt("192.0.2.11")).statusCode).toBe(401);
      expect(
        (
          await limited.inject({
            method: "POST",
            url: "/api/auth/logout",
            payload: {},
            headers: origin,
            remoteAddress: "192.0.2.10",
          })
        ).statusCode,
      ).toBe(200);
    } finally {
      await limited.close();
    }
  }, 60_000);

  it("keeps the portal's tables apart: its own schema and migrations", async () => {
    const [row] = await sql<{ n: number }[]>`select count(*)::int as n from admin.schema_migrations`;
    expect(row!.n).toBeGreaterThan(0);
    const [core] = await sql<
      { n: number }[]
    >`select count(*)::int as n from public.schema_migrations where name like '%admin_console%'`;
    expect(core!.n).toBe(0);
  });
});
