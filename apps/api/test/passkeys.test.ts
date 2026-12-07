// Exercises the console's passkeys with in-process HTTP requests.
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { connect } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

const config = { ...loadConfig(), logLevel: "silent" as const };
const RP_ID = new URL(config.origin).hostname;
const PASSWORD = "a long new passphrase";
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
let n = 0;

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
});
afterAll(async () => {
  await app.close();
  await end();
});

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest();
const u32 = (v: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(v);
  return b;
};
const UP = 0x01,
  UV = 0x04,
  AT = 0x40;

/**
 * A software authenticator: an ES256 key pair per credential, making attestation ("none") and
 * assertion responses as a browser hands them over. `origin` and `rpId` can be wrong on purpose.
 */
class SoftKey {
  readonly credentialId = randomBytes(16);
  private readonly key: KeyObject;
  private readonly cose: Uint8Array;
  counter = 0;

  constructor() {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.key = privateKey;
    const jwk = publicKey.export({ format: "jwk" });
    this.cose = isoCBOR.encode(
      new Map<number, number | Uint8Array>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, Buffer.from(jwk.x!, "base64url")],
        [-3, Buffer.from(jwk.y!, "base64url")],
      ]),
    );
  }

  get id() {
    return b64(this.credentialId);
  }

  register(options: { challenge: string }, at: { origin?: string; rpId?: string; flags?: number } = {}) {
    const len = Buffer.alloc(2);
    len.writeUInt16BE(this.credentialId.length);
    const authData = Buffer.concat([
      sha256(at.rpId ?? RP_ID),
      Buffer.from([at.flags ?? UP | UV | AT]),
      u32(this.counter),
      Buffer.alloc(16),
      len,
      this.credentialId,
      Buffer.from(this.cose),
    ]);
    const clientDataJSON = Buffer.from(
      JSON.stringify({
        type: "webauthn.create",
        challenge: options.challenge,
        origin: at.origin ?? config.origin,
        crossOrigin: false,
      }),
    );
    const attestationObject = isoCBOR.encode(
      new Map<string, unknown>([
        ["fmt", "none"],
        ["attStmt", new Map()],
        ["authData", authData],
      ]) as never,
    );
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key",
      clientExtensionResults: {},
      authenticatorAttachment: "platform",
      response: {
        clientDataJSON: b64(clientDataJSON),
        attestationObject: b64(attestationObject),
        transports: ["internal"],
      },
    };
  }

  assert(
    options: { challenge: string },
    at: { origin?: string; rpId?: string; counter?: number; userHandle?: string | null; flags?: number } = {},
  ) {
    this.counter = at.counter ?? this.counter + 1;
    const authData = Buffer.concat([sha256(at.rpId ?? RP_ID), Buffer.from([at.flags ?? UP | UV]), u32(this.counter)]);
    const clientDataJSON = Buffer.from(
      JSON.stringify({
        type: "webauthn.get",
        challenge: options.challenge,
        origin: at.origin ?? config.origin,
        crossOrigin: false,
      }),
    );
    const signature = sign("sha256", Buffer.concat([authData, sha256(clientDataJSON)]), this.key);
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key",
      clientExtensionResults: {},
      authenticatorAttachment: "platform",
      response: {
        clientDataJSON: b64(clientDataJSON),
        authenticatorData: b64(authData),
        signature: b64(signature),
        ...(at.userHandle !== null ? { userHandle: at.userHandle ?? "" } : {}),
      },
    };
  }
}

const headers = (cookie?: string) => ({ origin: config.origin, ...(cookie ? { cookie } : {}) });
const post = (url: string, payload: object = {}, cookie?: string) =>
  app.inject({ method: "POST", url, payload, headers: headers(cookie) });
const get = (url: string, cookie: string) => app.inject({ method: "GET", url, headers: { cookie } });
const cookieOf = (res: { headers: Record<string, unknown> }) => String(res.headers["set-cookie"] ?? "").split(";")[0]!;
const handleOf = (staffId: string) => b64(new TextEncoder().encode(staffId));

/** A signed-in team member (through start password and authenticator setup); one TOTP window per member. */
async function member(roles: Role[] = ["support"]) {
  const email = `pk${++n}-${Date.now()}@example.test`;
  const { id, startPassword } = await new Auth(db.admin, config).createStaff(email, `Passkey ${n}`, roles);
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: PASSWORD })).json();
  const step = totpStep();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), step) });
  expect(done.json().next).toBe("done");
  let used = step;
  // A code of a window not used yet (a code is valid one window either side of now).
  const nextCode = () => hotp(base32Decode(pw.secret), ++used);
  return { id, email, cookie: cookieOf(done), nextCode };
}

/** Adds a passkey with the session (which must have passed a second step lately). */
async function addPasskey(cookie: string, key: SoftKey, name = "Laptop") {
  const opts = await post("/api/account/passkeys/options", {}, cookie);
  expect(opts.statusCode).toBe(200);
  const { challengeId, options } = opts.json();
  return post("/api/account/passkeys", { challengeId, name, response: key.register(options) }, cookie);
}

const actions = async (staffId: string) =>
  await sql<
    { action: string; detail: Record<string, unknown>; staffId: string | null }[]
  >`select action, detail, staff_id from admin.audit where staff_id = ${staffId} or detail->>'of' = ${staffId} order by id`;

describe("the console's passkeys", () => {
  it("are added only right after a second step, with the console as relying party and verified users", async () => {
    const m = await member();
    // Just signed in: fresh. The options name the console's host and require user verification.
    const opts = (await post("/api/account/passkeys/options", {}, m.cookie)).json();
    expect(opts.options.rp).toEqual({ name: "Academy admin", id: RP_ID });
    expect(opts.options.authenticatorSelection).toMatchObject({
      residentKey: "required",
      userVerification: "required",
    });

    // Ten minutes later the session has to confirm again first.
    await sql`update admin.sessions set second_step_at = now() - interval '11 minutes' where staff_id = ${m.id}`;
    expect((await post("/api/account/passkeys/options", {}, m.cookie)).json().error).toBe("fresh_step_required");
    expect((await get("/api/account", m.cookie)).json().freshUntil).toBeNull();
    // A wrong password, then a used code, are refused; password and a new code open ten minutes.
    expect(
      (await post("/api/account/confirm", { password: "not the password", code: "000000" }, m.cookie)).json().error,
    ).toBe("wrong_password");
    const code = m.nextCode();
    expect((await post("/api/account/confirm", { password: PASSWORD, code }, m.cookie)).statusCode).toBe(200);
    expect((await post("/api/account/confirm", { password: PASSWORD, code }, m.cookie)).json().error).toBe(
      "wrong_code",
    );

    const key = new SoftKey();
    const added = await addPasskey(m.cookie, key, "Work laptop");
    expect(added.statusCode).toBe(200);
    expect(added.json().passkey).toMatchObject({ name: "Work laptop", lastUsedAt: null });
    const account = (await get("/api/account", m.cookie)).json();
    expect(account.passkeys).toHaveLength(1);
    expect(account.freshUntil).not.toBeNull();
    const [stored] = await sql<
      { credentialId: string; transports: string[] }[]
    >`select credential_id, transports from admin.passkeys where staff_id = ${m.id}`;
    expect(stored).toEqual({ credentialId: key.id, transports: ["internal"] });

    // The same authenticator twice is refused; so is a registration for another relying party or origin.
    expect((await addPasskey(m.cookie, key)).json().error).toBe("passkey_exists");
    for (const wrong of [
      { rpId: "portal.academy.test" },
      { origin: "https://portal.academy.test" },
      { flags: UP | AT },
    ]) {
      const { challengeId, options } = (await post("/api/account/passkeys/options", {}, m.cookie)).json();
      expect(
        (
          await post(
            "/api/account/passkeys",
            { challengeId, name: "x", response: new SoftKey().register(options, wrong) },
            m.cookie,
          )
        ).json().error,
      ).toBe("passkey_failed");
    }

    // An existing passkey confirms again too.
    await sql`update admin.sessions set second_step_at = null where staff_id = ${m.id}`;
    expect((await post("/api/account/passkeys/options", {}, m.cookie)).json().error).toBe("fresh_step_required");
    const c = (await post("/api/account/confirm/passkey-options", {}, m.cookie)).json();
    expect(c.options.allowCredentials.map((x: { id: string }) => x.id)).toEqual([key.id]);
    expect(
      (
        await post(
          "/api/account/confirm/passkey",
          { challengeId: c.challengeId, response: key.assert(c.options, { userHandle: handleOf(m.id) }) },
          m.cookie,
        )
      ).statusCode,
    ).toBe(200);
    expect((await addPasskey(m.cookie, new SoftKey(), "Phone")).statusCode).toBe(200);

    const log = (await actions(m.id)).map((a) => a.action);
    expect(log).toEqual(expect.arrayContaining(["second_step_confirmed", "passkey_added"]));
    expect(log.filter((a) => a === "passkey_added")).toHaveLength(2);
  });

  it("can't be added through an MCP token, which has no page session", async () => {
    const m = await member(["admin"]);
    const token = (await post("/api/mcp/tokens", { name: "agent", scope: "write" }, m.cookie)).json().secret as string;
    // A Bearer token reaches only /api/mcp; at the account routes it is nobody.
    const res = await app.inject({
      method: "POST",
      url: "/api/account/passkeys/options",
      payload: {},
      headers: { origin: config.origin, authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(401);
  });

  it("stand in for the code after the password, and sign in alone without one", async () => {
    const m = await member();
    const key = new SoftKey();
    expect((await addPasskey(m.cookie, key)).statusCode).toBe(200);

    // Password, then the passkey in place of the code.
    const login = (await post("/api/auth/login", { email: m.email, password: PASSWORD })).json();
    expect(login).toMatchObject({ next: "totp", methods: ["totp", "passkey"] });
    const o = (await post("/api/auth/passkey/options", { ticket: login.ticket })).json();
    expect(o.options.userVerification).toBe("required");
    expect(o.options.allowCredentials.map((x: { id: string }) => x.id)).toEqual([key.id]);
    const done = await post("/api/auth/passkey", {
      ticket: login.ticket,
      challengeId: o.challengeId,
      response: key.assert(o.options, { userHandle: null }),
    });
    expect(done.json().next).toBe("done");
    expect((await get("/api/me", cookieOf(done))).statusCode).toBe(200);
    // The challenge counts once.
    expect(
      (
        await post("/api/auth/passkey", {
          ticket: login.ticket,
          challengeId: o.challengeId,
          response: key.assert(o.options),
        })
      ).json().error,
    ).toBe("ticket_expired");

    // Passwordless: any of the console's passkeys; it counts as both steps (and may add a passkey right away).
    const p = (await post("/api/auth/passkey/options", {})).json();
    expect(p.options.allowCredentials).toBeUndefined();
    const alone = await post("/api/auth/passkey", {
      challengeId: p.challengeId,
      response: key.assert(p.options, { userHandle: handleOf(m.id) }),
    });
    expect(alone.json()).toMatchObject({ next: "done", staff: { id: m.id } });
    expect((await get("/api/account", cookieOf(alone))).json().freshUntil).not.toBeNull();
    expect(
      (await post("/api/auth/passkey", { challengeId: p.challengeId, response: key.assert(p.options) })).json().error,
    ).toBe("passkey_expired");

    // A passkey that names someone else as its user is refused.
    const q = (await post("/api/auth/passkey/options", {})).json();
    expect(
      (
        await post("/api/auth/passkey", {
          challengeId: q.challengeId,
          response: key.assert(q.options, { userHandle: handleOf(randomBytes(8).toString("hex")) }),
        })
      ).json().error,
    ).toBe("passkey_failed");

    // Someone without a passkey gets none offered at the second step, nor a passkey prompt.
    const other = await member();
    const l2 = (await post("/api/auth/login", { email: other.email, password: PASSWORD })).json();
    expect(l2.methods).toEqual(["totp"]);
    expect((await post("/api/auth/passkey/options", { ticket: l2.ticket })).json().error).toBe("no_passkey");
    const r = (await post("/api/auth/passkey/options", {})).json();
    expect(
      (
        await post("/api/auth/passkey", { challengeId: r.challengeId, response: new SoftKey().assert(r.options) })
      ).json().error,
    ).toBe("passkey_unknown");

    const methods = (await actions(m.id)).filter((a) => a.action === "login").map((a) => a.detail.method);
    expect(methods).toEqual(["totp", "passkey", "passkey_only"]);
  });

  it("refuse a wrong origin, a wrong relying party, no user verification and a counter that goes back", async () => {
    const m = await member();
    const key = new SoftKey();
    expect((await addPasskey(m.cookie, key)).statusCode).toBe(200);
    const signIn = async (at: Parameters<SoftKey["assert"]>[1]) => {
      const p = (await post("/api/auth/passkey/options", {})).json();
      return (
        await post("/api/auth/passkey", { challengeId: p.challengeId, response: key.assert(p.options, at) })
      ).json();
    };
    expect((await signIn({ origin: "https://portal.academy.test" })).error).toBe("passkey_failed");
    expect((await signIn({ origin: "https://evil.example" })).error).toBe("passkey_failed");
    expect((await signIn({ rpId: "academy.test" })).error).toBe("passkey_failed");
    expect((await signIn({ flags: UP })).error).toBe("passkey_failed");
    expect((await signIn({ counter: 5 })).next).toBe("done");
    const [stored] = await sql<
      { counter: string; lastUsedAt: Date | null }[]
    >`select counter, last_used_at from admin.passkeys where staff_id = ${m.id}`;
    expect(Number(stored!.counter)).toBe(5);
    expect(stored!.lastUsedAt).not.toBeNull();
    // A cloned authenticator: the counter repeats or goes back.
    expect((await signIn({ counter: 5 })).error).toBe("passkey_failed");
    expect((await signIn({ counter: 3 })).error).toBe("passkey_failed");
    expect((await signIn({ counter: 6 })).next).toBe("done");

    // Failed passkeys count like wrong passwords: the tenth locks the account, also for a right passkey.
    const failures = (await actions(m.id)).filter((a) => a.action === "login_failed" && a.detail.how === "passkey");
    expect(failures).toHaveLength(6);
    for (let i = 0; i < 10; i++) await signIn({ origin: "https://evil.example" });
    expect((await signIn({})).error).toBe("locked");
    await sql`update admin.staff set locked_until = null where id = ${m.id}`;
    expect((await signIn({})).next).toBe("done");
  });

  it("at the second step, a failed passkey is one of the ticket's five tries", async () => {
    const m = await member();
    const key = new SoftKey();
    expect((await addPasskey(m.cookie, key)).statusCode).toBe(200);
    const login = (await post("/api/auth/login", { email: m.email, password: PASSWORD })).json();
    for (let i = 0; i < 5; i++) {
      const o = (await post("/api/auth/passkey/options", { ticket: login.ticket })).json();
      expect(
        (
          await post("/api/auth/passkey", {
            ticket: login.ticket,
            challengeId: o.challengeId,
            response: key.assert(o.options, { origin: "https://evil.example" }),
          })
        ).json().error,
      ).toBe("passkey_failed");
    }
    expect((await post("/api/auth/passkey/options", { ticket: login.ticket })).json().error).toBe("ticket_expired");
    // Another person's passkey doesn't answer this person's second step.
    const other = await member();
    const otherKey = new SoftKey();
    expect((await addPasskey(other.cookie, otherKey)).statusCode).toBe(200);
    const l2 = (await post("/api/auth/login", { email: m.email, password: PASSWORD })).json();
    const o2 = (await post("/api/auth/passkey/options", { ticket: l2.ticket })).json();
    expect(
      (
        await post("/api/auth/passkey", {
          ticket: l2.ticket,
          challengeId: o2.challengeId,
          response: otherKey.assert(o2.options),
        })
      ).json().error,
    ).toBe("passkey_failed");
  }, 60_000);

  it("are renamed and removed by their owner, removed by admins, and gone when a member is disabled or reset", async () => {
    const admin = await member(["admin"]);
    const auditor = await member(["auditor"]);
    const m = await member();
    const key = new SoftKey();
    const first = (await addPasskey(m.cookie, key)).json().passkey;
    const second = (await addPasskey(m.cookie, new SoftKey(), "Phone")).json().passkey;

    const renamed = await app.inject({
      method: "PATCH",
      url: `/api/account/passkeys/${first.id}`,
      payload: { name: "Old laptop" },
      headers: headers(m.cookie),
    });
    expect(renamed.json().passkey.name).toBe("Old laptop");
    // Not someone else's.
    expect((await post(`/api/account/passkeys/${first.id}/remove`, {}, admin.cookie)).json().error).toBe("not_found");
    expect((await post(`/api/account/passkeys/${first.id}/remove`, {}, m.cookie)).statusCode).toBe(200);

    // Admins see the count and the passkeys, auditors read them, only admins remove.
    const team = (await get("/api/team", admin.cookie)).json().team as { id: string; passkeys: number }[];
    expect(team.find((x) => x.id === m.id)!.passkeys).toBe(1);
    expect(
      (await get(`/api/team/${m.id}/passkeys`, auditor.cookie)).json().passkeys.map((p: { name: string }) => p.name),
    ).toEqual(["Phone"]);
    expect((await get(`/api/team/${m.id}/passkeys`, m.cookie)).statusCode).toBe(403);
    expect((await post(`/api/team/${m.id}/passkeys/${second.id}/remove`, {}, auditor.cookie)).statusCode).toBe(403);
    // Like every change to the team only after a fresh second step.
    await sql`update admin.sessions set second_step_at = now() - interval '11 minutes' where staff_id = ${admin.id}`;
    expect((await post(`/api/team/${m.id}/passkeys/${second.id}/remove`, {}, admin.cookie)).json().error).toBe(
      "fresh_step_required",
    );
    await sql`update admin.sessions set second_step_at = now() where staff_id = ${admin.id}`;
    expect((await post(`/api/team/${m.id}/passkeys/${second.id}/remove`, {}, admin.cookie)).statusCode).toBe(200);
    const [kept] = await sql<{ n: number }[]>`select count(*)::int as n from admin.passkeys where staff_id = ${m.id}`;
    expect(kept!.n).toBe(0);
    // Their sessions end with it, as at a reset of their sign-in.
    expect((await get("/api/account", m.cookie)).statusCode).toBe(401);
    expect((await actions(admin.id)).find((a) => a.action === "passkey_removed")).toMatchObject({
      detail: { id: second.id, name: "Phone", of: m.id },
    });

    // Disabled, or sign-in reset: every passkey goes, and it signs in no more.
    for (const action of ["disable", "reset-second-step", "reset-password"] as const) {
      const x = await member();
      const k = new SoftKey();
      expect((await addPasskey(x.cookie, k)).statusCode).toBe(200);
      expect((await post(`/api/team/${x.id}/${action}`, {}, admin.cookie)).statusCode).toBe(200);
      const [left] = await sql<{ n: number }[]>`select count(*)::int as n from admin.passkeys where staff_id = ${x.id}`;
      expect(left!.n).toBe(0);
      const p = (await post("/api/auth/passkey/options", {})).json();
      expect(
        (await post("/api/auth/passkey", { challengeId: p.challengeId, response: k.assert(p.options) })).json().error,
      ).toBe("passkey_unknown");
      const removed = (await actions(x.id)).find((a) => a.action === "passkeys_removed");
      expect(removed).toMatchObject({ staffId: admin.id, detail: { of: x.id, count: 1, because: action } });
    }

    // The log the Logs area and the member's page show: added, renamed and removed, by the owner and by the admin.
    const log = await actions(m.id);
    expect(log.filter((a) => a.action.startsWith("passkey_")).map((a) => [a.action, a.staffId])).toEqual([
      ["passkey_added", m.id],
      ["passkey_added", m.id],
      ["passkey_renamed", m.id],
      ["passkey_removed", m.id],
      ["passkey_removed", admin.id],
    ]);
    const audit = (await get(`/api/logs/console?kind=team&person=${m.id}`, admin.cookie)).json().entries as {
      action: string;
      detail: Record<string, unknown>;
    }[];
    expect(audit.find((e) => e.action === "passkey_removed" && e.detail.of === m.id)).toMatchObject({
      detail: { name: "Phone" },
    });
  }, 120_000);
});
