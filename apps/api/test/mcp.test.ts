/** Exercise token issuance, role boundaries and browser-approved actions through the MCP endpoint. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { connect } from "./db.js";
import { tokenEnd } from "../src/mcp-tokens.js";
import { NOT_HERE, TOOLS } from "../src/mcp-tools.js";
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

/** A team member with these roles, signed in: their session cookie and id, and calls with it. */
async function member(roles: Role[]) {
  const email = `mcp${++n}-${Date.now()}@example.test`;
  const { id, startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    id,
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    post: (url: string, payload: object = {}) =>
      app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
    patch: (url: string, payload: object) => app.inject({ method: "PATCH", url, payload, headers: { cookie, origin } }),
    /** A new MCP token of this member: its secret and id. */
    token: async (scope: "read" | "write", name = "Claude") => {
      const res = await app.inject({
        method: "POST",
        url: "/api/mcp/tokens",
        payload: { name, scope },
        headers: { cookie, origin },
      });
      expect(res.statusCode, res.body).toBe(200);
      const body = res.json() as { secret: string; token: { id: string } };
      return { secret: body.secret, id: body.token.id };
    },
  };
}

let rpcId = 0;
/** One JSON-RPC message to the MCP endpoint with this token. */
const rpc = (token: string | null, method: string, params?: object, headers: Record<string, string> = {}) =>
  app.inject({
    method: "POST",
    url: "/api/mcp",
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    payload: { jsonrpc: "2.0", id: ++rpcId, method, ...(params ? { params } : {}) },
  });
const toolNames = async (token: string) => {
  const res = await rpc(token, "tools/list");
  expect(res.statusCode, res.body).toBe(200);
  return (res.json().result.tools as { name: string }[]).map((t) => t.name);
};
const call = async (token: string, name: string, args: object = {}) =>
  (await rpc(token, "tools/call", { name, arguments: args })).json();
const audit = async (staffId: string, action: string) =>
  sql<
    { detail: Record<string, unknown> }[]
  >`select detail from admin.audit where staff_id = ${staffId} and action = ${action} order by id`;

describe("MCP tokens", () => {
  it("are made, listed and revoked by their team member, admins see and revoke everyone's, and every step is logged", async () => {
    const admin = await member(["admin"]);
    const support = await member(["support"]);
    const own = await support.token("write", "Support agent");
    expect(own.secret).toMatch(/^iam_[\w-]{43}$/);

    const mine = (await support.get("/api/mcp/tokens")).json();
    expect(mine.endpoint).toBe(`${origin}/api/mcp`);
    expect(mine.tokens).toHaveLength(1);
    expect(mine.tokens[0]).toMatchObject({
      id: own.id,
      name: "Support agent",
      scope: "write",
      state: "active",
      mine: true,
      prefix: own.secret.slice(0, 10),
    });
    expect(JSON.stringify(mine)).not.toContain(own.secret);
    const adminToken = await admin.token("read");
    // Admins see everyone's; the others only their own.
    expect(((await admin.get("/api/mcp/tokens")).json().tokens as { id: string }[]).map((t) => t.id)).toEqual(
      expect.arrayContaining([own.id, adminToken.id]),
    );
    expect(((await support.get("/api/mcp/tokens")).json().tokens as { id: string }[]).map((t) => t.id)).toEqual([
      own.id,
    ]);
    expect((await support.post(`/api/mcp/tokens/${adminToken.id}/revoke`)).statusCode).toBe(404);

    expect((await rpc(own.secret, "ping")).statusCode).toBe(200);
    expect((await admin.post(`/api/mcp/tokens/${own.id}/revoke`)).statusCode).toBe(200);
    expect((await rpc(own.secret, "ping")).statusCode).toBe(401);
    expect((await support.get("/api/mcp/tokens")).json().tokens[0].state).toBe("revoked");

    expect((await audit(support.id, "mcp_token_created"))[0]!.detail).toMatchObject({
      id: own.id,
      scope: "write",
      days: 30,
    });
    expect((await audit(admin.id, "mcp_token_revoked"))[0]!.detail).toEqual({ id: own.id, of: support.id });
    const logged = JSON.stringify(await sql`select detail from admin.audit where action like 'mcp_%'`);
    expect(logged).not.toContain(own.secret);
  }, 60_000);

  it("refuses revoked, expired, wrong and portal tokens, cookies, and other sites", async () => {
    const ops = await member(["operations"]);
    const t = await ops.token("read");
    expect((await rpc(t.secret, "ping")).statusCode).toBe(200);
    await sql`update admin.mcp_tokens set expires_at = now() - interval '1 minute' where id = ${t.id}`;
    expect((await rpc(t.secret, "ping")).statusCode).toBe(401);

    const fresh = await ops.token("read");
    const tail = fresh.secret.slice(4);
    for (const wrong of [`xam_${tail}`, `acad_main_${tail}`, `${fresh.secret}x`, tail, "iam_short"]) {
      const res = await rpc(wrong, "ping");
      expect(res.statusCode, wrong).toBe(401);
      expect(res.headers["www-authenticate"]).toMatch(/^Bearer /);
    }
    // A console session is no MCP token.
    const cookie = await app.inject({
      method: "POST",
      url: "/api/mcp",
      headers: { origin },
      payload: { jsonrpc: "2.0", id: 1, method: "ping" },
    });
    expect(cookie.statusCode).toBe(401);
    // A page of another site that names its origin is turned away, the console's own isn't.
    expect((await rpc(fresh.secret, "ping", undefined, { origin: "https://evil.example" })).statusCode).toBe(403);
    expect((await rpc(fresh.secret, "ping", undefined, { origin })).statusCode).toBe(200);
    // An invented call id lends nobody a team member's rights.
    const forged = await app.inject({
      method: "PUT",
      url: "/api/proxies/areas",
      headers: { origin, "x-admin-mcp-call": "x".repeat(43) },
      payload: { areas: [] },
    });
    expect(forged.statusCode).toBe(401);
    // Only POST.
    expect(
      (await app.inject({ method: "GET", url: "/api/mcp", headers: { authorization: `Bearer ${fresh.secret}` } }))
        .statusCode,
    ).toBe(405);
  }, 60_000);

  it("gives auditors read tokens only, and lasts at most 90 days", async () => {
    const auditor = await member(["auditor"]);
    const res = await auditor.post("/api/mcp/tokens", { name: "Audit", scope: "write" });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe("write_token_not_allowed");
    expect((await auditor.get("/api/mcp/tokens")).json().canWrite).toBe(false);
    expect((await auditor.post("/api/mcp/tokens", { name: "Audit", scope: "read", days: 91 })).statusCode).toBe(400);
    const ok = await auditor.post("/api/mcp/tokens", { name: "Audit", scope: "read", days: 90 });
    expect(ok.statusCode).toBe(200);
    const days = (new Date(ok.json().token.expiresAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(89.9);
    expect(days).toBeLessThanOrEqual(90);
  }, 30_000);

  it("ends a 90-day token within the table's limit when the clocks change in between", async () => {
    // Forward on 28 March 2027 (an hour less), back on 31 October 2027 (an hour more), and no change at all.
    const hours = { "2027-01-15T12:00:00Z": 2159, "2027-09-15T12:00:00Z": 2160, "2027-06-01T12:00:00Z": 2160 };
    for (const [from, expected] of Object.entries(hours)) {
      const start = new Date(from);
      const [row] = await db.admin.begin(async (tx) => {
        await tx`set local time zone 'Europe/Tallinn'`;
        return tx<{ end: Date; fits: boolean }[]>`
          select e as end, e <= ${start}::timestamptz + interval '90 days 1 minute' as fits
          from (select ${tokenEnd(tx as unknown as Sql, 90, start)} as e) x`;
      });
      expect(row!.fits, from).toBe(true);
      expect((row!.end.getTime() - start.getTime()) / 3_600_000, from).toBe(expected);
    }
  });
});

describe("the MCP endpoint", () => {
  it("labels external support data and requires the owner to approve a ticket message", async () => {
    const support = await member(["support"]);
    const token = await support.token("write");
    const ticketList = (await call(token.secret, "list_tickets")).result;
    expect(ticketList._meta["academy/provenance"]).toEqual({ source: "/api/tickets", trust: "external-data" });
    expect(ticketList.structuredContent._provenance).toEqual(ticketList._meta["academy/provenance"]);
    const args = { id: "00000000-0000-4000-8000-000000000000", body: "Thank you for the update." };
    const proposal = (await call(token.secret, "reply_to_ticket", args)).result;
    expect(proposal.structuredContent.approval).toMatchObject({
      tokenId: token.id,
      tool: "reply_to_ticket",
      arguments: args,
    });
    expect(proposal.isError).toBe(true);
  }, 30_000);
  it("initialises, lists, reads and writes as the token's team member, and logs every call", async () => {
    const support = await member(["support"]);
    const t = await support.token("write");
    const init = (
      await rpc(t.secret, "initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "test", version: "1" },
      })
    ).json();
    expect(init.result).toMatchObject({
      protocolVersion: "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "academy-admin" },
    });
    const note = await app.inject({
      method: "POST",
      url: "/api/mcp",
      headers: { authorization: `Bearer ${t.secret}` },
      payload: { jsonrpc: "2.0", method: "notifications/initialized" },
    });
    expect(note.statusCode).toBe(202);

    const listed = (await rpc(t.secret, "tools/list")).json().result.tools as {
      name: string;
      inputSchema: { type: string };
      annotations: { readOnlyHint: boolean };
    }[];
    const names = listed.map((x) => x.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "my_platform_roles",
        "list_tickets",
        "save_ticket_reply",
        "send_announcement",
        "platform_find_people",
      ]),
    );
    expect(names).not.toContain("update_proxy");
    expect(names).not.toContain("platform_team");
    expect(listed.every((x) => x.inputSchema.type === "object")).toBe(true);
    expect(listed.find((x) => x.name === "list_tickets")!.annotations.readOnlyHint).toBe(true);
    expect(listed.find((x) => x.name === "save_ticket_reply")!.annotations.readOnlyHint).toBe(false);

    const me = await call(t.secret, "my_platform_roles");
    expect(me.result.isError).toBeUndefined();
    expect(me.result.structuredContent.staff).toMatchObject({ id: support.id, roles: ["support"] });

    const saved = await call(t.secret, "save_ticket_reply", { title: "From MCP", body: "Hello from a tool" });
    expect(saved.result.isError, JSON.stringify(saved)).toBeUndefined();
    const replyId = saved.result.structuredContent.reply.id as string;
    expect(
      (await call(t.secret, "ticket_replies")).result.structuredContent.replies.some(
        (r: { id: string }) => r.id === replyId,
      ),
    ).toBe(true);
    // The route's own log names the team member, as for the pages.
    expect((await audit(support.id, "ticket_reply_saved")).some((e) => e.detail.id === replyId)).toBe(true);

    // The browser grants only the reviewed action to this token, once, after a fresh second factor.
    expect((await call(t.secret, "delete_ticket_reply", { id: replyId })).result).toMatchObject({ isError: true });
    const remove = { id: replyId, confirm: true };
    const pending = (await call(t.secret, "delete_ticket_reply", remove)).result;
    expect(pending.isError).toBe(true);
    const grant = pending.structuredContent.approval;
    expect(grant).toEqual({ tokenId: t.id, tool: "delete_ticket_reply", arguments: remove });
    const otherOwner = await member(["support"]);
    expect((await otherOwner.post("/api/mcp/approve", grant)).statusCode).toBe(404);
    expect((await support.post("/api/mcp/approve", grant)).statusCode).toBe(200);
    const otherId = "00000000-0000-4000-8000-000000000000";
    expect((await call(t.secret, "delete_ticket_reply", { id: otherId, confirm: true })).result.isError).toBe(true);
    expect(
      (await call(t.secret, "delete_ticket_reply", { confirm: true, id: replyId })).result.isError,
    ).toBeUndefined();
    expect((await call(t.secret, "delete_ticket_reply", remove)).result.isError).toBe(true);
    const gone = await call(t.secret, "get_ticket", { id: "00000000-0000-4000-8000-000000000000" });
    expect(gone.result.isError).toBe(true);
    expect(gone.result.content[0].text).toMatch(/^Error 404/);
    // A tool the roles don't open is unknown.
    expect(
      (
        await call(t.secret, "update_proxy", {
          id: "00000000-0000-4000-8000-000000000000",
          name: "x",
          enabled: true,
          monthlyRequests: 5,
        })
      ).error.code,
    ).toBe(-32602);

    const calls = await audit(support.id, "mcp_tool");
    expect(calls.map((c) => [c.detail.tool, c.detail.outcome])).toEqual([
      ["my_platform_roles", "ok"],
      ["save_ticket_reply", "ok"],
      ["ticket_replies", "ok"],
      ["delete_ticket_reply", "invalid"],
      ["delete_ticket_reply", "refused"],
      ["delete_ticket_reply", "refused"],
      ["delete_ticket_reply", "ok"],
      ["delete_ticket_reply", "refused"],
      ["get_ticket", "error"],
      ["update_proxy", "refused"],
    ]);
    expect(calls.every((c) => c.detail.tokenId === t.id)).toBe(true);
    expect(JSON.stringify(calls)).not.toContain("Hello from a tool");
  }, 60_000);

  it("lets a read token only read", async () => {
    const support = await member(["support"]);
    const t = await support.token("read");
    const listed = (await rpc(t.secret, "tools/list")).json().result.tools as {
      name: string;
      annotations: { readOnlyHint: boolean };
    }[];
    expect(listed.length).toBeGreaterThan(5);
    expect(listed.every((x) => x.annotations.readOnlyHint)).toBe(true);
    const refused = await call(t.secret, "save_ticket_reply", { title: "No", body: "No" });
    expect(refused.result).toMatchObject({
      isError: true,
      content: [{ text: expect.stringMatching(/may only read/) }],
    });
    expect((await call(t.secret, "list_tickets")).result.isError).toBeUndefined();
    expect((await audit(support.id, "mcp_tool")).map((c) => c.detail.outcome)).toEqual(["refused", "ok"]);
  }, 30_000);

  it("follows the team member's current roles, and dies with their account", async () => {
    const admin = await member(["admin"]);
    const ops = await member(["operations"]);
    const t = await ops.token("write");
    expect(await toolNames(t.secret)).toContain("set_proxy_areas");
    expect((await call(t.secret, "set_proxy_areas", { areas: ["commons"] })).result.isError).toBeUndefined();

    expect((await admin.patch(`/api/team/${ops.id}`, { roles: ["support"] })).statusCode).toBe(200);
    const now = await toolNames(t.secret);
    expect(now).not.toContain("set_proxy_areas");
    expect(now).toContain("list_tickets");
    expect((await call(t.secret, "set_proxy_areas", { areas: [] })).error.code).toBe(-32602);

    // Roles that only read: the write token only reads.
    expect((await admin.patch(`/api/team/${ops.id}`, { roles: ["auditor"] })).statusCode).toBe(200);
    const reading = (await rpc(t.secret, "tools/list")).json().result.tools as {
      annotations: { readOnlyHint: boolean };
    }[];
    expect(reading.every((x) => x.annotations.readOnlyHint)).toBe(true);

    await sql`update admin.staff set disabled_at = now() where id = ${ops.id}`;
    expect((await rpc(t.secret, "ping")).statusCode).toBe(401);
    await sql`update admin.staff set disabled_at = null where id = ${ops.id}`;
    expect((await rpc(t.secret, "ping")).statusCode).toBe(200);
    // Disabled in the team: its tokens are revoked for good.
    expect((await admin.post(`/api/team/${ops.id}/disable`)).statusCode).toBe(200);
    expect((await admin.post(`/api/team/${ops.id}/enable`)).statusCode).toBe(200);
    expect((await rpc(t.secret, "ping")).statusCode).toBe(401);
  }, 60_000);

  it("lists exactly the tools the token's rights open", async () => {
    const admin = await member(["admin"]);
    // An admin's write token opens every tool but the accounting archive's (accounting alone reads it,
    // the portal's ADR 0324): every tool's route exists and carries its guard.
    const accountingOnly = ["accounting_archive", "accounting_archive_summary"];
    expect((await toolNames((await admin.token("write")).secret)).sort()).toEqual(
      TOOLS.map((t) => t.name)
        .filter((n) => !accountingOnly.includes(n))
        .sort(),
    );
    expect(new Set(TOOLS.map((t) => t.name)).size).toBe(TOOLS.length);
    // Managing the console's own team is never a tool, also for an admin's write token (team.ts, mcp-tools.ts).
    for (const name of NOT_HERE.teamManagement)
      expect(
        TOOLS.some((t) => t.name === name),
        name,
      ).toBe(false);
    // Deciding on notices and measures on accounts stay in the pages (portal ADR 0332); reading them is a tool.
    for (const name of NOT_HERE.moderationDecisions)
      expect(
        TOOLS.some((t) => t.name === name),
        name,
      ).toBe(false);
    // Nor a reviewer's judgement of a block's claims: no tool posts to the claims route.
    for (const name of NOT_HERE.reviewDecisions)
      expect(
        TOOLS.some((t) => t.name === name),
        name,
      ).toBe(false);
    // Nor steps on an organisation's members: only on its instruction, in the pages (the portal's ADR 0433).
    for (const name of NOT_HERE.orgInstructions)
      expect(
        TOOLS.some((t) => t.name === name),
        name,
      ).toBe(false);
    expect(TOOLS.some((t) => t.path.startsWith("/api/people/") && t.method !== "GET")).toBe(false);
    expect(TOOLS.some((t) => t.path.endsWith("/claims") && t.method !== "GET")).toBe(false);
    // Nor an erasure on instruction, entered and confirmed by two people (ADR 0439 of the portal).
    for (const name of NOT_HERE.erasureInstructions)
      expect(
        TOOLS.some((t) => t.name === name),
        name,
      ).toBe(false);
    expect(TOOLS.some((t) => t.path.includes("erasure-instructions"))).toBe(false);
    // Nor an administrator's steps on a platform account without a purpose, nor a ticket in a person's name (ADR 0022).
    for (const name of NOT_HERE.accountsWithoutPurpose)
      expect(
        TOOLS.some((t) => t.name === name),
        name,
      ).toBe(false);
    expect(TOOLS.some((t) => t.path.startsWith("/api/accounts/{id}/") && t.method !== "GET")).toBe(false);
    expect(TOOLS.some((t) => t.path === "/api/tickets/for-account")).toBe(false);
    expect(
      TOOLS.filter(
        (t) => t.path.startsWith("/api/notices") || t.path.endsWith("/moderation") || t.path === "/api/statements",
      ).every((t) => t.method === "GET"),
    ).toBe(true);
    expect(TOOLS.filter((t) => t.path.startsWith("/api/team")).every((t) => t.method === "GET")).toBe(true);

    const auditor = await toolNames((await (await member(["auditor"])).token("read")).secret);
    expect(auditor).toEqual(
      expect.arrayContaining(["platform_team", "payout_runs", "platform_attention", "list_tickets", "lab_nodes"]),
    );
    // A route only writers read (who can be put on a ticket), and anything that changes data, stay hidden.
    expect(auditor).not.toContain("ticket_assignees");
    expect(auditor.every((name) => TOOLS.find((t) => t.name === name)!.method === "GET")).toBe(true);

    const reviewer = await toolNames((await (await member(["reviewer"])).token("read")).secret);
    // Reviewers read the topic kits they approve (and nothing else of the courses area), and follow their own jobs.
    expect(reviewer.sort()).toEqual(
      [
        "my_platform_roles",
        "platform_handbook",
        "platform_job",
        "platform_overview",
        ...TOOLS.filter((t) => t.path.startsWith("/api/kits") && t.method === "GET").map((t) => t.name),
      ].sort(),
    );
    expect(reviewer).toContain("topic_kit");

    const accounting = await member(["accounting"]);
    const acc = await accounting.token("write");
    const accTools = await toolNames(acc.secret);
    expect(accTools).toEqual(
      expect.arrayContaining([
        "platform_payments_csv",
        "create_platform_voucher",
        "prepare_payout_run",
        ...accountingOnly,
      ]),
    );
    // Decisions of the administrators only (the marketplace's switch and tax rates).
    expect(accTools).not.toContain("save_marketplace_tax_rates");
    expect(accTools).not.toContain("platform_attention");

    // A download comes back as an embedded resource.
    const csv = await call(acc.secret, "platform_payments_csv", { status: "paid" });
    expect(csv.result.content[0]).toMatchObject({
      type: "resource",
      resource: { mimeType: "text/csv", uri: "admin:/api/finance/payments.csv?status=paid" },
    });
    expect(csv.result._meta["academy/provenance"]).toEqual({
      source: "/api/finance/payments.csv",
      trust: "external-data",
    });
  }, 60_000);
});
