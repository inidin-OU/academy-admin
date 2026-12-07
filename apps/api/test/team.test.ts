// Exercises the team with in-process HTTP requests.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { connect } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

const config = { ...loadConfig(), logLevel: "silent" as const };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
const origin = config.origin;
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

/** A team member with these roles, signed in: their session cookie and id. */
async function member(roles: Role[]) {
  const email = `m${++n}-${Date.now()}@example.test`;
  const { id, startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  return { id, email, secret: pw.secret as string, cookie: String(done.headers["set-cookie"]).split(";")[0]! };
}
const as = (cookie: string) => ({
  get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
  post: (url: string, payload: object = {}) =>
    app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
  patch: (url: string, payload: object) => app.inject({ method: "PATCH", url, payload, headers: { cookie, origin } }),
});

describe("the team", () => {
  it("changes only with a second step in the last ten minutes, and write tokens need one too", async () => {
    const me = await member(["admin"]);
    const admin = as(me.cookie);
    const other = await member(["support"]);
    // The sign-in was the second step; ten minutes later the open session alone is not enough.
    await sql`update admin.sessions set second_step_at = now() - interval '11 minutes' where staff_id = ${me.id}`;
    const fresh = (res: { json: () => { error?: string } }) => res.json().error;
    expect(fresh(await admin.patch(`/api/team/${other.id}`, { roles: ["content"] }))).toBe("fresh_step_required");
    for (const action of ["disable", "enable", "unlock", "reset-second-step", "reset-password"]) {
      expect(fresh(await admin.post(`/api/team/${other.id}/${action}`)), action).toBe("fresh_step_required");
    }
    expect(
      fresh(await admin.post("/api/team", { email: `x${Date.now()}@example.test`, name: "X", roles: ["admin"] })),
    ).toBe("fresh_step_required");
    expect(fresh(await admin.post("/api/mcp/tokens", { name: "Agent", scope: "write" }))).toBe("fresh_step_required");
    // A read token changes nothing: no second step for it. Reading the team needs none either.
    expect((await admin.post("/api/mcp/tokens", { name: "Reader", scope: "read" })).statusCode).toBe(200);
    expect((await admin.get("/api/team")).statusCode).toBe(200);
    const [unchanged] = await sql<{ roles: string[] }[]>`select roles from admin.staff where id = ${other.id}`;
    expect(unchanged!.roles).toEqual(["support"]);

    // Confirming again with the password and a new code opens them for ten minutes.
    const confirmed = await admin.post("/api/account/confirm", {
      password: "a long new passphrase",
      code: hotp(base32Decode(me.secret), totpStep() + 1),
    });
    expect(confirmed.statusCode, confirmed.body).toBe(200);
    expect((await admin.patch(`/api/team/${other.id}`, { roles: ["content"] })).statusCode).toBe(200);
    expect((await admin.post("/api/mcp/tokens", { name: "Agent", scope: "write" })).statusCode).toBe(200);
  }, 60_000);

  it("lets admins add and change members, auditors only read, others not even that", async () => {
    const admin = as((await member(["admin"])).cookie);
    const auditor = as((await member(["auditor"])).cookie);
    const support = as((await member(["support"])).cookie);

    const added = await admin.post("/api/team", {
      email: "New.Person@Example.test",
      name: "New Person",
      roles: ["support", "content"],
    });
    expect(added.statusCode).toBe(200);
    expect(added.json().startPassword).toMatch(/^[\w-]{20}$/);
    expect(
      (await admin.post("/api/team", { email: "new.person@example.test", name: "Again", roles: ["support"] })).json()
        .error,
    ).toBe("staff_exists");

    const list = (await auditor.get("/api/team")).json().team as { email: string; roles: string[]; ready: boolean }[];
    expect(list.find((m) => m.email === "new.person@example.test")).toMatchObject({
      roles: ["support", "content"],
      ready: false,
    });
    expect(
      (await auditor.post("/api/team", { email: "x@example.test", name: "X", roles: ["support"] })).statusCode,
    ).toBe(403);
    expect((await support.get("/api/team")).statusCode).toBe(403);
    expect((await support.get("/api/logs/console")).statusCode).toBe(403);
    expect((await support.get("/api/team/roles")).statusCode).toBe(403);
    expect(
      (await auditor.get("/api/logs/console?kind=team"))
        .json()
        .entries.some((e: { action: string }) => e.action === "team_added"),
    ).toBe(true);
    const id = added.json().id as string;
    expect((await auditor.get(`/api/team/${id}`)).json().member).toMatchObject({
      email: "new.person@example.test",
      roles: ["support", "content"],
      openSessions: 0,
      mcpTokens: 0,
    });
    expect((await auditor.get("/api/team/00000000-0000-4000-8000-000000000000")).statusCode).toBe(404);
  }, 60_000); // every member made here costs a few password hashes (scrypt)

  it("ends a member's sessions when their rights change, and asks for a new authenticator after a reset", async () => {
    const admin = as((await member(["admin"])).cookie);
    const target = await member(["support"]);
    expect((await as(target.cookie).get("/api/me")).statusCode).toBe(200);
    expect((await admin.patch(`/api/team/${target.id}`, { roles: ["support", "operations"] })).statusCode).toBe(200);
    expect((await as(target.cookie).get("/api/me")).statusCode).toBe(401);

    expect((await admin.post(`/api/team/${target.id}/reset-second-step`)).statusCode).toBe(200);
    const login = (
      await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { email: target.email, password: "a long new passphrase" },
        headers: { origin },
      })
    ).json();
    expect(login.next).toBe("enroll");

    const reset = (await admin.post(`/api/team/${target.id}/reset-password`)).json();
    expect(reset.startPassword).toMatch(/^[\w-]{20}$/);
    expect((await admin.post(`/api/team/${target.id}/disable`)).statusCode).toBe(200);
    const blocked = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email: target.email, password: reset.startPassword },
      headers: { origin },
    });
    expect(blocked.json().error).toBe("invalid_credentials");
  }, 60_000);

  it("never leaves the console without an admin, and nobody acts on themselves", async () => {
    // Only the admins made in this test remain active.
    await sql`update admin.staff set disabled_at = now() where 'admin' = any(roles)`;
    const only = await member(["admin"]);
    const admin = as(only.cookie);
    expect((await admin.patch(`/api/team/${only.id}`, { roles: ["support"] })).json().error).toBe("own_admin_role");
    // Nor more roles for oneself: another admin gives them, as the page says.
    expect((await admin.patch(`/api/team/${only.id}`, { roles: ["admin", "accounting"] })).json().error).toBe(
      "not_on_yourself",
    );
    expect((await sql<{ roles: string[] }[]>`select roles from admin.staff where id = ${only.id}`)[0]!.roles).toEqual([
      "admin",
    ]);
    expect((await admin.post(`/api/team/${only.id}/disable`)).json().error).toBe("not_on_yourself");
    const second = await member(["admin"]);
    expect((await as(second.cookie).patch(`/api/team/${only.id}`, { roles: ["support"] })).statusCode).toBe(200);
    // Now `second` is the last admin: `only` (support now) can't touch the team at all.
    expect((await as(only.cookie).get("/api/team")).statusCode).toBe(401);
  }, 60_000);

  it("keeps an admin when the last two disable each other or drop each other's role at the same moment", async () => {
    for (const round of ["disable", "roles"] as const) {
      await sql`update admin.staff set disabled_at = now() where 'admin' = any(roles) and disabled_at is null`;
      const a = await member(["admin"]);
      const b = await member(["admin"]);
      const act = (who: typeof a, target: typeof b) =>
        round === "disable"
          ? as(who.cookie).post(`/api/team/${target.id}/disable`)
          : as(who.cookie).patch(`/api/team/${target.id}`, { roles: ["support"] });
      const results = await Promise.all([act(a, b), act(b, a)]);
      const codes = results.map((r) => r.statusCode).sort();
      // One goes through; the other waits for it and is refused (or, if it came that late, finds its
      // own session already ended). When roles are dropped, the other's guard may also run after its own
      // admin role is gone: then the guard refuses it (403), which is just as right.
      expect(codes[0], round).toBe(200);
      expect(round === "roles" ? [400, 401, 403] : [400, 401], round).toContain(codes[1]);
      const [left] = await sql<
        { n: number }[]
      >`select count(*)::int as n from admin.staff where disabled_at is null and 'admin' = any(roles)`;
      expect(left!.n, round).toBe(1);
    }
  }, 60_000);

  it("counts only an admin who can act: one who never set a password and a second step keeps nothing going", async () => {
    for (const round of ["disable", "roles"] as const) {
      await sql`update admin.staff set disabled_at = now() where 'admin' = any(roles) and disabled_at is null`;
      const a = await member(["admin"]);
      const b = await member(["admin"]);
      // Added, but never signed in (start password, no authenticator, no passkey).
      await new Auth(db.admin, config).createStaff(`unready${++n}-${Date.now()}@example.test`, "Not yet", ["admin"]);
      const act = (who: typeof a, target: typeof b) =>
        round === "disable"
          ? as(who.cookie).post(`/api/team/${target.id}/disable`)
          : as(who.cookie).patch(`/api/team/${target.id}`, { roles: ["support"] });
      const results = await Promise.all([act(a, b), act(b, a)]);
      expect(results.map((r) => r.statusCode).sort()[0], round).toBe(200);
      const [ready] = await sql<{ n: number }[]>`select count(*)::int as n from admin.staff
        where disabled_at is null and 'admin' = any(roles) and not must_change_password and totp_secret is not null`;
      expect(ready!.n, round).toBe(1);
    }
  }, 60_000);
});

describe("the roles", () => {
  it("has one for AI apart from operations, which only reads AI now", async () => {
    const ai = as((await member(["ai"])).cookie);
    const ops = as((await member(["operations"])).cookie);
    const me = (await ai.get("/api/me")).json();
    expect(me.areas).toEqual(["overview", "ai"]);
    expect(me.watches).toBe(false);
    expect((await ops.get("/api/me")).json().areas).toContain("ai");
    // The table the team page shows comes from the guards' own table.
    const admin = as((await member(["admin"])).cookie);
    const roles = (await admin.get("/api/team/roles")).json().roles as {
      role: string;
      reads: string[];
      writes: string[];
      watches: boolean;
    }[];
    expect(roles.map((r) => r.role)).toEqual([
      "admin",
      "operations",
      "ai",
      "support",
      "content",
      "accounting",
      "auditor",
      "reviewer",
    ]);
    expect(roles.find((r) => r.role === "ai")).toMatchObject({ writes: ["ai"], reads: ["overview"], watches: false });
    expect(roles.find((r) => r.role === "operations")!.writes).not.toContain("ai");
    expect(roles.find((r) => r.role === "operations")!.reads).toContain("ai");
    expect(roles.find((r) => r.role === "auditor")).toMatchObject({ writes: [], watches: true });
    expect(roles.find((r) => r.role === "auditor")!.reads).toEqual([
      "overview",
      "operations",
      "support",
      "courses",
      "ai",
      "finance",
      "team",
    ]);
    // Adding someone with the new role works; an unknown role is refused by the database too.
    const [row] = await sql<
      { id: string }[]
    >`insert into admin.staff (email, name, password_hash, roles) values (${`ai${Date.now()}@example.test`}, 'AI', 'x', ${["ai"]}) returning id`;
    expect(row).toBeTruthy();
    await expect(
      sql`insert into admin.staff (email, name, password_hash, roles) values (${`no${Date.now()}@example.test`}, 'No', 'x', ${["owner"]})`,
    ).rejects.toMatchObject({ code: "23514", constraint_name: "staff_roles_check" });
    await sql`delete from admin.staff where id = ${row!.id}`;
  }, 60_000);
});

describe("the console's log", () => {
  it("is read by kind, by person and by words, a page at a time, by admins and auditors alone", async () => {
    const admin = await member(["admin"]);
    const other = await member(["support"]);
    const auditor = as((await member(["auditor"])).cookie);
    const ops = as((await member(["operations"])).cookie);
    expect((await ops.get("/api/logs/console")).statusCode).toBe(403);
    // Something done to the other member, and a reading of people's data by them.
    expect((await as(admin.cookie).patch(`/api/team/${other.id}`, { roles: ["support", "content"] })).statusCode).toBe(
      200,
    );
    await sql`insert into admin.audit (staff_id, action, detail) values (${other.id}, 'people_searched', ${sql.json({ q: "someone" })})`;
    await sql`insert into admin.audit (staff_id, action, detail) values (${other.id}, 'mcp_tool', ${sql.json({ tool: "platform_log", outcome: "ok" })})`;
    await sql`insert into admin.audit (staff_id, action, detail) values (${other.id}, 'settings_changed', ${sql.json({ keys: ["x_100%"] })})`;

    type Line = {
      id: string;
      action: string;
      kind: string;
      about: boolean;
      by: { id: string } | null;
      ip: string | null;
    };
    const read = async (q: string) => {
      const res = await auditor.get(`/api/logs/console?${q}`);
      expect(res.statusCode, res.body).toBe(200);
      return res.json() as { entries: Line[]; next: string | null };
    };
    const theirs = (await read(`person=${other.id}`)).entries;
    expect(theirs.map((e) => e.action)).toEqual(
      expect.arrayContaining(["login", "team_roles", "people_searched", "mcp_tool", "settings_changed"]),
    );
    expect(theirs.find((e) => e.action === "team_roles")).toMatchObject({
      about: true,
      by: { id: admin.id },
      kind: "team",
    });
    expect(theirs.find((e) => e.action === "people_searched")).toMatchObject({ about: false, kind: "access" });

    const of = (kind: string) => read(`kind=${kind}&person=${other.id}`).then((r) => r.entries.map((e) => e.action));
    expect(await of("sign-ins")).toEqual(expect.arrayContaining(["login", "password_set", "totp_enrolled"]));
    expect(await of("sign-ins")).not.toContain("team_roles");
    expect(await of("team")).toEqual(["team_roles", "staff_created"]);
    expect(await of("access")).toEqual(["people_searched"]);
    expect(await of("mcp")).toEqual(["mcp_tool"]);
    expect(await of("changes")).toEqual(["settings_changed"]);
    // Words, with the wildcard characters taken as they are.
    expect((await read(`person=${other.id}&q=x_100%25`)).entries.map((e) => e.action)).toEqual(["settings_changed"]);
    expect((await read(`person=${other.id}&q=x_1000`)).entries).toEqual([]);

    // A page at a time, newest first.
    const first = await read(`person=${other.id}&limit=2`);
    expect(first.entries).toHaveLength(2);
    const second = await read(`person=${other.id}&limit=2&before=${first.next}`);
    expect(Number(second.entries[0]!.id)).toBeLessThan(Number(first.entries[1]!.id));
    expect((await auditor.get("/api/logs/console?kind=everything")).statusCode).toBe(400);
    // Reading the log is in it, whose lines and that words were searched for, never the words.
    const [reading] = await sql<
      { detail: Record<string, unknown> }[]
    >`select detail from admin.audit where action = 'logs_read' and detail->>'person' = ${other.id} and detail->>'searched' = 'true' limit 1`;
    expect(reading!.detail).toMatchObject({ kind: "all", person: other.id, searched: true });
    expect(JSON.stringify(reading!.detail)).not.toContain("x_100");
  }, 60_000);
});

describe("the overview", () => {
  it("counts across organisations as the console's role, for every team role", async () => {
    const reviewer = as((await member(["reviewer"])).cookie);
    const res = await reviewer.get("/api/overview");
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.totals).toMatchObject({
      organisations: expect.any(Number),
      people: expect.any(Number),
      coursesPublished: expect.any(Number),
    });
    expect(body.weeks).toHaveLength(12);
    const me = (await reviewer.get("/api/me")).json();
    expect(me.areas).toEqual(["overview"]);
  }, 30_000);
});
