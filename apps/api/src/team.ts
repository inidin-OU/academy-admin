/** The platform team's routes in the console: members, roles, sign-in resets and passkeys, with the last-admin rule. */
import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError, ROLES, type Role } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { hashPassword } from "./passwords.js";
import { AREAS, can, watches, type Area } from "./access.js";
import { guard, reviewers } from "./guard.js";
import { revokeTokensOf } from "./mcp-tokens.js";
import { passkeyView, type PasskeyRow } from "./passkeys.js";

/** A member of the platform team as the team page lists them. */
export interface TeamMember {
  id: string;
  email: string;
  name: string;
  roles: Role[];
  /** Has replaced the start password and set up the authenticator. */
  ready: boolean;
  locked: boolean;
  disabled: boolean;
  /** How many passkeys they have in the console. */
  passkeys: number;
  /** Their MCP tokens not revoked. */
  mcpTokens: number;
  lastLoginAt: string | null;
  createdAt: string;
}

const Roles = z
  .array(z.enum(ROLES))
  .min(1)
  .max(ROLES.length)
  .transform((r) => [...new Set(r)]);
const NewMember = z.object({ email: z.email().max(254), name: z.string().trim().min(1).max(200), roles: Roles });
/** A change of a member's roles. */
export const Change = z.object({ roles: Roles });

/** A team member's row as the team routes read it. */
interface MemberRow {
  id: string;
  email: string;
  name: string;
  roles: Role[];
  mustChangePassword: boolean;
  totpSecret: string | null;
  lockedUntil: Date | null;
  disabledAt: Date | null;
  lastLoginAt: Date | null;
  createdAt: Date;
  passkeys: number;
  mcpTokens: number;
}

/** What the team routes share: the console's own schema, the audit and the members' reading. */
interface TeamCtx {
  sql: Sql;
  auth: Auth;
  members: (id?: string) => Promise<MemberRow[]>;
  view: (r: MemberRow) => TeamMember;
}

/**
 * The platform team in the console: its own accounts (schema `admin`), never the portal's. Only
 * admins change it; auditors read it. Nobody takes away the last admin, or their own admin role.
 * Adding a member, changing roles and disabling, enabling, unlocking or resetting someone need a
 * second step in the last ten minutes (requireFresh, as adding a passkey), from a page's session:
 * never through an MCP token, and not with a session that was merely left open.
 */
export function teamRoutes(app: FastifyInstance, db: Db, config: Config) {
  // Only the console's own schema here.
  const sql = db.admin;
  const auth = new Auth(db.admin, config);

  const members = (id?: string) => sql<MemberRow[]>`
    select id, email, name, roles, must_change_password, totp_secret, locked_until, disabled_at, last_login_at, created_at,
      (select count(*)::int from admin.passkeys p where p.staff_id = s.id) as passkeys,
      (select count(*)::int from admin.mcp_tokens t where t.staff_id = s.id and t.revoked_at is null and t.expires_at > now()) as mcp_tokens
    from admin.staff s where ${id ? sql`s.id = ${id}` : sql`true`} order by disabled_at nulls first, name`;
  const view = (r: MemberRow): TeamMember => ({
    id: r.id,
    email: r.email,
    name: r.name,
    roles: r.roles,
    ready: !r.mustChangePassword && r.totpSecret !== null,
    locked: !!r.lockedUntil && r.lockedUntil > new Date(),
    disabled: r.disabledAt !== null,
    passkeys: r.passkeys,
    mcpTokens: r.mcpTokens,
    lastLoginAt: r.lastLoginAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
  });
  const ctx: TeamCtx = { sql, auth, members, view };
  registerTeamReading(app, ctx);
  registerTeamChanges(app, ctx);
  registerTeamPasskeys(app, ctx);
}

/** The team, the roles table and one member with their open sessions. */
function registerTeamReading(app: FastifyInstance, ctx: TeamCtx) {
  const { sql, members, view } = ctx;
  app.get("/api/team", { preHandler: guard("team", "read") }, async () => ({ team: (await members()).map(view) }));

  // What each role reads and acts in, from the same table the guards use (access.ts): the team page's roles table.
  app.get("/api/team/roles", { preHandler: guard("team", "read") }, async () => ({ roles: ROLES.map(rightsOf) }));

  // One member, with their open sessions; what they did is the log's (/api/logs/console?person=).
  app.get<{ Params: { id: string } }>("/api/team/:id", { preHandler: guard("team", "read") }, async (req) => {
    const id = z.uuid().parse(req.params.id);
    const [row] = await members(id);
    if (!row) throw new AuthError(404, "not_found", "no such team member");
    const [sessions] = await sql<{ open: number }[]>`
      select count(*)::int as open from admin.sessions where staff_id = ${id} and revoked_at is null and expires_at > now()`;
    return { member: { ...view(row), openSessions: sessions?.open ?? 0 } };
  });
}

/** Adding a member, changing roles, and disabling, enabling, unlocking or resetting someone. */
function registerTeamChanges(app: FastifyInstance, ctx: TeamCtx) {
  const { sql, auth } = ctx;
  app.post("/api/team", { preHandler: guard("team", "write") }, async (req) => {
    const body = NewMember.parse(req.body);
    await auth.requireFresh(req.sessionToken);
    const [exists] = await sql`select 1 from admin.staff where email = ${body.email.toLowerCase()}`;
    if (exists) throw new AuthError(409, "staff_exists", "someone in the team has this email");
    const { id, startPassword } = await auth.createStaff(body.email, body.name, body.roles);
    await auth.audit(req.staff!.id, "team_added", { id, email: body.email.toLowerCase(), roles: body.roles }, req.ip);
    return { id, startPassword };
  });

  app.patch<{ Params: { id: string } }>("/api/team/:id", { preHandler: guard("team", "write") }, async (req) => {
    const { roles } = Change.parse(req.body);
    const id = z.uuid().parse(req.params.id);
    await auth.requireFresh(req.sessionToken);
    // Nobody changes their own roles, as the page says: another
    // admin does it, so no one gives themselves more rights alone.
    if (id === req.staff!.id)
      throw new AuthError(
        400,
        roles.includes("admin") ? "not_on_yourself" : "own_admin_role",
        roles.includes("admin") ? "ask another admin to change your roles" : "you can't take away your own admin role",
      );
    await sql.begin(async (tx) => {
      if (!roles.includes("admin")) await keepAnAdmin(tx as unknown as Sql, id);
      await one(tx`update admin.staff set roles = ${roles} where id = ${id} returning id`);
      // Changed rights take effect at once: their sessions end, and the log has it, with the change.
      await tx`update admin.sessions set revoked_at = now() where staff_id = ${id} and revoked_at is null`;
      await tx`insert into admin.audit (staff_id, action, detail, ip) values (${req.staff!.id}, 'team_roles', ${tx.json({ id, roles } as never)}, ${req.ip})`;
    });
    return { ok: true };
  });

  app.post<{ Params: { id: string; action: string } }>(
    "/api/team/:id/:action",
    { preHandler: guard("team", "write") },
    async (req) => {
      const id = z.uuid().parse(req.params.id);
      const action = z
        .enum(["disable", "enable", "reset-second-step", "reset-password", "unlock"])
        .parse(req.params.action);
      await auth.requireFresh(req.sessionToken);
      if (id === req.staff!.id && action !== "unlock")
        throw new AuthError(400, "not_on_yourself", "ask another admin to do this for you");
      let startPassword: string | undefined;
      if (action === "disable") {
        await sql.begin(async (tx) => {
          await keepAnAdmin(tx as unknown as Sql, id);
          await one(tx`update admin.staff set disabled_at = now() where id = ${id} returning id`);
        });
      } else if (action === "enable") {
        await one(
          sql`update admin.staff set disabled_at = null, failed_logins = 0, locked_until = null where id = ${id} returning id`,
        );
      } else if (action === "unlock") {
        await one(sql`update admin.staff set failed_logins = 0, locked_until = null where id = ${id} returning id`);
      } else if (action === "reset-second-step") {
        // At the next sign-in they set up an authenticator again.
        await one(sql`update admin.staff set totp_secret = null, totp_last_step = null where id = ${id} returning id`);
      } else {
        startPassword = randomBytes(15).toString("base64url");
        await one(
          sql`update admin.staff set password_hash = ${await hashPassword(startPassword)}, must_change_password = true, failed_logins = 0, locked_until = null where id = ${id} returning id`,
        );
      }
      if (action !== "enable" && action !== "unlock") {
        await sql`update admin.sessions set revoked_at = now() where staff_id = ${id} and revoked_at is null`;
        // A disabled member, or one whose sign-in is reset (a lost device, a leak), keeps no MCP token
        // and no passkey either: they sign in with the password and set up a new authenticator.
        await revokeTokensOf(sql, id);
        const removed = await auth.passkeys.removeAllOf(id);
        if (removed)
          await auth.audit(req.staff!.id, "passkeys_removed", { of: id, count: removed, because: action }, req.ip);
      }
      await auth.audit(req.staff!.id, `team_${action.replaceAll("-", "_")}`, { id }, req.ip);
      return startPassword ? { ok: true, startPassword } : { ok: true };
    },
  );
}

/** A member's passkeys, and removing one. */
function registerTeamPasskeys(app: FastifyInstance, ctx: TeamCtx) {
  const { sql, auth } = ctx;
  // A member's passkeys (names and dates, never keys); admins remove one, e.g. of a lost device.
  app.get<{ Params: { id: string } }>("/api/team/:id/passkeys", { preHandler: guard("team", "read") }, async (req) => {
    const id = z.uuid().parse(req.params.id);
    const rows = await sql<PasskeyRow[]>`select * from admin.passkeys where staff_id = ${id} order by created_at`;
    return { passkeys: rows.map(passkeyView) };
  });

  // Like every change to the team, after a fresh second step; removing someone else's passkey (a lost
  // device) also ends their sessions, as a reset of their sign-in does.
  app.post<{ Params: { id: string; passkey: string } }>(
    "/api/team/:id/passkeys/:passkey/remove",
    { preHandler: guard("team", "write") },
    async (req) => {
      const id = z.uuid().parse(req.params.id);
      const passkey = z.uuid().parse(req.params.passkey);
      await auth.requireFresh(req.sessionToken);
      const other = id !== req.staff!.id;
      await sql.begin(async (tx) => {
        const [row] = await tx<
          { name: string }[]
        >`delete from admin.passkeys where id = ${passkey} and staff_id = ${id} returning name`;
        if (!row) throw new AuthError(404, "not_found", "no such passkey");
        if (other) await tx`update admin.sessions set revoked_at = now() where staff_id = ${id} and revoked_at is null`;
        await tx`insert into admin.audit (staff_id, action, detail, ip) values (${req.staff!.id}, 'passkey_removed', ${tx.json({ id: passkey, name: row.name, ...(other ? { of: id } : {}) } as never)}, ${req.ip})`;
      });
      return { ok: true };
    },
  );
}

/**
 * Refuses when the person is the last admin who can act. Runs in the transaction that then takes
 * the admin role away or disables them, under one lock for all such changes: two admins disabling
 * each other at the same moment are taken one after the other, and the second sees the first's
 * change. Another admin counts only once ready: their own password
 * set and a second step (an authenticator or a passkey) set up; one who never signed in can't
 * keep the console going. A lockout (15 minutes) passes, so a locked admin counts.
 */
async function keepAnAdmin(tx: Sql, id: string) {
  await tx`select pg_advisory_xact_lock(hashtext('admin.staff:admins'))`;
  const [row] = await tx<{ others: number }[]>`
      select count(*)::int as others from admin.staff s
      where s.id <> ${id} and s.disabled_at is null and 'admin' = any(s.roles) and not s.must_change_password
        and (s.totp_secret is not null or exists (select 1 from admin.passkeys p where p.staff_id = s.id))`;
  const [self] = await tx<{ admin: boolean }[]>`select 'admin' = any(roles) as admin from admin.staff where id = ${id}`;
  if (self?.admin && row!.others === 0) throw new AuthError(400, "last_admin", "the console needs at least one admin");
}

async function one(query: PromiseLike<{ length: number }>) {
  if (!(await query).length) throw new AuthError(404, "not_found", "no such team member");
}

/** What a role reads and acts in: the areas, the watching (attention, server, platform log) and what only some roles do. */
export function rightsOf(role: Role) {
  const roles = [role];
  return {
    role,
    reads: AREAS.filter((a) => can(roles, a, "read") && !can(roles, a, "write")) as Area[],
    writes: AREAS.filter((a) => can(roles, a, "write")) as Area[],
    watches: watches(roles),
    reviewsKits: (reviewers as readonly Role[]).includes(role),
    accountingArchive: role === "accounting",
    adminOnly: role === "admin",
  };
}
