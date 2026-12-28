import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type postgres from "postgres";
import { z } from "zod";
import { AREAS, can } from "./access.js";
import { Auth, AuthError, type Role, type Staff } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard, reviewers } from "./guard.js";
import { agentSkillRoutes } from "./agent-skills.js";
import type { RouteAccess } from "./permissions.js";

/**
 * The platform team's MCP tokens (ADR 0261): issued here, in schema `admin`, and valid only at
 * the console's /api/mcp. They start with iam_, so neither a portal token (acad_…) nor a console
 * session is ever taken for one. Only the hash is kept; the token is shown once.
 */
export const TOKEN_PREFIX = "iam_";
const TOKEN_FORMAT = /^iam_[A-Za-z0-9_-]{43}$/;
export const MAX_DAYS = 90;
const MAX_ACTIVE = 10;

export type Scope = "read" | "write";

/** The team member a token acts for, with their current roles, and whether it may only read. */
export interface TokenCaller {
  tokenId: string;
  staff: Staff;
  readOnly: boolean;
}

/**
 * When a token made at this moment ends, as SQL. The table takes at most 90 calendar days in the session's zone, which are
 * an hour short of 90 times 24 hours once the clocks go forward in between: the earlier of the two counts.
 */
export const tokenEnd = (sql: Sql, days: number, from: Date | postgres.Fragment = sql`now()`) =>
  sql`least(${from}::timestamptz + ${days * 24} * interval '1 hour', ${from}::timestamptz + ${days} * interval '1 day')`;

const hash = (token: string) => createHash("sha256").update(token).digest();

/** Do these roles act anywhere (reviewers decide on topic kits)? Someone who only reads (an auditor) only ever gets read tokens. */
export const actsAnywhere = (roles: readonly Role[]) =>
  AREAS.some((a) => can(roles, a, "write")) || roles.some((r) => (reviewers as readonly Role[]).includes(r));

export const NewToken = z.object({
  name: z.string().trim().min(1).max(100),
  scope: z.enum(["read", "write"]).default("read"),
  days: z.number().int().min(1).max(MAX_DAYS).default(30),
});

/**
 * The token's team member as they are now: a revoked or expired token, a disabled member or anything
 * not shaped like a console token is refused. A token never acts beyond its scope, and a member
 * whose roles act nowhere only reads with it.
 */
export async function resolveToken(sql: Sql, token: string): Promise<TokenCaller | null> {
  if (!TOKEN_FORMAT.test(token)) return null;
  const [row] = await sql<
    { tokenId: string; scope: Scope; lastUsedAt: Date | null; id: string; email: string; name: string; roles: Role[] }[]
  >`
    select t.id as token_id, t.scope, t.last_used_at, s.id, s.email, s.name, s.roles
    from admin.mcp_tokens t join admin.staff s on s.id = t.staff_id
    where t.token_hash = ${hash(token)} and t.revoked_at is null and t.expires_at > now() and s.disabled_at is null`;
  if (!row) return null;
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
    await sql`update admin.mcp_tokens set last_used_at = now() where id = ${row.tokenId}`;
  }
  const staff: Staff = { id: row.id, email: row.email, name: row.name, roles: row.roles };
  return { tokenId: row.tokenId, staff, readOnly: row.scope === "read" || !actsAnywhere(row.roles) };
}

/** Ends a team member's tokens, e.g. when they are disabled or their sign-in is reset. */
export async function revokeTokensOf(sql: Sql, staffId: string): Promise<void> {
  await sql`update admin.mcp_tokens set revoked_at = now() where staff_id = ${staffId} and revoked_at is null`;
}

interface TokenRow {
  id: string;
  staffId: string;
  staffName: string;
  staffEmail: string;
  name: string;
  prefix: string;
  scope: Scope;
  createdAt: Date;
  lastUsedAt: Date | null;
  expiresAt: Date;
  revokedAt: Date | null;
}
const view = (r: TokenRow, me: string) => ({
  id: r.id,
  name: r.name,
  prefix: r.prefix,
  scope: r.scope,
  staff: { id: r.staffId, name: r.staffName, email: r.staffEmail },
  mine: r.staffId === me,
  createdAt: r.createdAt.toISOString(),
  lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
  expiresAt: r.expiresAt.toISOString(),
  revokedAt: r.revokedAt?.toISOString() ?? null,
  state: r.revokedAt ? "revoked" : r.expiresAt.getTime() <= Date.now() ? "expired" : "active",
});

/**
 * Each team member issues and revokes their own tokens; admins see and revoke everyone's. Every
 * change goes to the console's log. A token with write scope needs a fresh second step.
 */
export function mcpTokenRoutes(app: FastifyInstance, db: Db, config: Config, routes: ReadonlyMap<string, RouteAccess>) {
  // Only the console's own schema here.
  const sql = db.admin;
  const auth = new Auth(db.admin, config);
  // Everyone in the team reads the overview: the same guard opens these routes to each of them.
  const anyone = { preHandler: guard("overview", "read") };
  const endpoint = `${config.origin}/api/mcp`;

  const rows = (where: postgres.PendingQuery<postgres.Row[]>) => sql<TokenRow[]>`
    select t.id, t.staff_id, s.name as staff_name, s.email as staff_email, t.name, t.prefix, t.scope, t.created_at, t.last_used_at, t.expires_at, t.revoked_at
    from admin.mcp_tokens t join admin.staff s on s.id = t.staff_id
    where ${where} and (t.revoked_at is null or t.revoked_at > now() - interval '30 days') and t.expires_at > now() - interval '30 days'
    order by (t.revoked_at is null and t.expires_at > now()) desc, t.created_at desc limit 200`;

  app.get("/api/mcp/tokens", anyone, async (req) => {
    const me = req.staff!;
    const admin = me.roles.includes("admin");
    return {
      endpoint,
      maxDays: MAX_DAYS,
      canWrite: actsAnywhere(me.roles),
      tokens: (await rows(admin ? sql`true` : sql`t.staff_id = ${me.id}`)).map((r) => view(r, me.id)),
    };
  });

  app.post("/api/mcp/tokens", anyone, async (req) => {
    const me = req.staff!;
    const body = NewToken.parse(req.body);
    if (body.scope === "write" && !actsAnywhere(me.roles))
      throw new AuthError(403, "write_token_not_allowed", "your roles only read: a read token is all you can have");
    // A token that changes things acts in the member's name for up to 90 days: a second step in the
    // last ten minutes first, from a page's session (never through another token).
    if (body.scope === "write") await auth.requireFresh(req.sessionToken);
    const [count] = await sql<
      { n: number }[]
    >`select count(*)::int as n from admin.mcp_tokens where staff_id = ${me.id} and revoked_at is null and expires_at > now()`;
    if (count!.n >= MAX_ACTIVE)
      throw new AuthError(409, "too_many_tokens", `at most ${MAX_ACTIVE} tokens at a time: revoke one first`);
    const secret = `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
    const [created] = await sql<{ id: string }[]>`
      insert into admin.mcp_tokens (staff_id, name, token_hash, prefix, scope, expires_at)
      values (${me.id}, ${body.name}, ${hash(secret)}, ${secret.slice(0, TOKEN_PREFIX.length + 6)}, ${body.scope}, ${tokenEnd(sql, body.days)})
      returning id`;
    await auth.audit(
      me.id,
      "mcp_token_created",
      { id: created!.id, name: body.name, scope: body.scope, days: body.days },
      req.ip,
    );
    const [row] = await rows(sql`t.id = ${created!.id}`);
    return { token: view(row!, me.id), secret, endpoint };
  });

  app.post<{ Params: { id: string } }>("/api/mcp/tokens/:id/revoke", anyone, async (req) => {
    const me = req.staff!;
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const admin = me.roles.includes("admin");
    const [row] = await sql<{ staffId: string }[]>`
      update admin.mcp_tokens set revoked_at = coalesce(revoked_at, now())
      where id = ${id} and (${admin} or staff_id = ${me.id}) returning staff_id`;
    if (!row) throw new AuthError(404, "not_found", "no such token");
    await auth.audit(me.id, "mcp_token_revoked", { id, ...(row.staffId !== me.id ? { of: row.staffId } : {}) }, req.ip);
    return { ok: true };
  });

  // The skills for one's own assistant sit on the same page (agent-skills.ts).
  agentSkillRoutes(app, db, config, routes);
}
