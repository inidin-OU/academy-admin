/** Authenticates console staff and manages their short-lived sign-in challenges. */
import { createHash, randomBytes } from "node:crypto";
import type { Config } from "./config.js";
import type { Sql } from "./db.js";
import { Passkeys } from "./passkeys.js";
import { hashPassword, passwordProblem, verifyPassword } from "./passwords.js";
import { open, seal } from "./sealed.js";
import { newTotpSecret, totpUri, verifyTotp } from "./totp.js";
import { AuthError } from "./auth-error.js";
export { AuthError } from "./auth-error.js";

export const ROLES = ["admin", "operations", "ai", "support", "content", "accounting", "auditor", "reviewer"] as const;
export type Role = (typeof ROLES)[number];

export interface Staff {
  id: string;
  email: string;
  name: string;
  roles: Role[];
}

/** The second step's ways: the authenticator's code, or a passkey. */
export type Method = "totp" | "passkey";

/** What the sign-in asks for next. */
export type Next =
  | { next: "password"; ticket: string }
  | { next: "enroll"; ticket: string; secret: string; uri: string }
  | { next: "totp"; ticket: string; methods: Method[] }
  | { next: "done"; staff: Staff; token: string };

const TICKET_MS = 10 * 60_000;
const LOCK_AFTER = 10;
const LOCK_MS = 15 * 60_000;
const TICKET_ATTEMPTS = 5;
export const MIN_PASSWORD = 12;
/** How long after a second step (at sign-in or confirming again) a passkey can be added. */
export const FRESH_MS = 10 * 60_000;

const hash = (token: string) => createHash("sha256").update(token).digest();
const token = () => randomBytes(32).toString("base64url");
const locked = () => new AuthError(429, "locked", "too many failed sign-ins; try again later");
const notConfirmable = () =>
  new AuthError(403, "fresh_step_required", "only a signed-in session in the console's pages can confirm");

/**
 * Sign-in for the platform team: password, then (a start password) a new one, then the second
 * step, which nobody skips: setting up the authenticator the first time, then its code or one of
 * the person's passkeys every time after. A passkey also signs in alone (both steps: something you
 * have, verified by fingerprint, face or device PIN). Every step is a ticket of ten minutes with
 * five tries. Ten failures in a row lock the account for fifteen minutes: wrong passwords, wrong codes
 * and failed passkeys alike, at the first or the second step. Only a passed second step resets the
 * count, so knowing the password gives no fresh tries at the code. Per address, app.ts limits the
 * sign-in's requests as well.
 */
export class Auth {
  readonly passkeys: Passkeys;

  constructor(
    private readonly sql: Sql,
    private readonly config: Config,
  ) {
    this.passkeys = new Passkeys(sql, config);
  }

  async login(email: string, password: string, ip: string | null): Promise<Next> {
    const [row] = await this.sql<
      { id: string; passwordHash: string | null; lockedUntil: Date | null; disabledAt: Date | null }[]
    >`
      select id, password_hash, locked_until, disabled_at from admin.staff where email = ${email.trim().toLowerCase()}`;
    // The same work whether or not the account exists.
    const ok = await verifyPassword(password, row?.passwordHash ?? null);
    // Unknown, disabled and locked accounts answer alike, whatever the password: neither the lockout
    // nor its end tells anyone that an account exists, or that a guess was right.
    if (!row || row.disabledAt || (row.lockedUntil && row.lockedUntil > new Date())) {
      // The answer stays the same; the console's own log says why.
      if (row)
        await this.audit(
          row.id,
          "login_refused",
          { reason: row.disabledAt ? "disabled" : "locked", password_ok: ok },
          ip,
        );
      throw new AuthError(
        401,
        "invalid_credentials",
        "wrong email or password, or too many tries: wait a quarter of an hour",
      );
    }
    if (!ok) {
      await this.failedLogin(row.id, ip, "password");
      throw new AuthError(
        401,
        "invalid_credentials",
        "wrong email or password, or too many tries: wait a quarter of an hour",
      );
    }
    // The count of failures stays until the second step passes (session()).
    return this.after(row.id);
  }

  /** A new password, in place of the start password. */
  async setPassword(ticketToken: string, password: string): Promise<Next> {
    const t = await this.ticket(ticketToken, "password");
    const [staff] = await this.sql<{ email: string }[]>`select email from admin.staff where id = ${t.staffId}`;
    if (password.length < MIN_PASSWORD)
      throw new AuthError(400, "password_too_short", `at least ${MIN_PASSWORD} characters`);
    const problem = passwordProblem(password, staff!.email);
    if (problem) throw new AuthError(400, problem, "choose another password");
    await this
      .sql`update admin.staff set password_hash = ${await hashPassword(password)}, must_change_password = false where id = ${t.staffId}`;
    await this.drop(ticketToken);
    await this.audit(t.staffId, "password_set", {}, null);
    return this.after(t.staffId);
  }

  /** The first code from the newly set-up authenticator. */
  async enroll(ticketToken: string, code: string, ip: string | null, userAgent: string | null): Promise<Next> {
    const t = await this.ticket(ticketToken, "enroll");
    await this.notLocked(t.staffId, ticketToken);
    const secret = open(this.config.dataKey, t.pendingSecret!);
    const step = verifyTotp(secret, code);
    if (step === null) return this.wrongCode(ticketToken, t.staffId, ip, "enroll_code");
    await this
      .sql`update admin.staff set totp_secret = ${t.pendingSecret}, totp_last_step = ${step} where id = ${t.staffId}`;
    await this.drop(ticketToken);
    await this.audit(t.staffId, "totp_enrolled", {}, ip);
    return this.session(t.staffId, ip, userAgent, "totp");
  }

  /** The authenticator's code; each code counts once. */
  async totp(ticketToken: string, code: string, ip: string | null, userAgent: string | null): Promise<Next> {
    const t = await this.ticket(ticketToken, "totp");
    await this.notLocked(t.staffId, ticketToken);
    if (!(await this.takeCode(t.staffId, code))) return this.wrongCode(ticketToken, t.staffId, ip, "code");
    await this.drop(ticketToken);
    return this.session(t.staffId, ip, userAgent, "totp");
  }

  /**
   * A passkey prompt: for the second step of this sign-in (`ticketToken`: only the person's own
   * passkeys), or without a ticket for a passwordless sign-in (any of the console's).
   */
  async passkeyOptions(ticketToken: string | null) {
    if (!ticketToken) return this.passkeys.assertionOptions("sign-in", null);
    const t = await this.ticket(ticketToken, "totp");
    return this.passkeys.assertionOptions("second-step", t.staffId);
  }

  /** One of the person's passkeys as the second step, in place of the code; a failure is one of the ticket's five tries and counts towards the lockout. */
  async passkeyStep(
    ticketToken: string,
    challengeId: string,
    response: unknown,
    ip: string | null,
    userAgent: string | null,
  ): Promise<Next> {
    const t = await this.ticket(ticketToken, "totp");
    await this.notLocked(t.staffId, ticketToken);
    try {
      await this.passkeys.verify("second-step", challengeId, response, await this.passkeys.find(response), t.staffId);
    } catch (err) {
      await this.attempt(ticketToken);
      await this.failedLogin(t.staffId, ip, "passkey_step");
      throw err;
    }
    await this.drop(ticketToken);
    return this.session(t.staffId, ip, userAgent, "passkey");
  }

  /**
   * A passwordless sign-in with a passkey: both steps at once, for team members who have one. The
   * lockout holds here too, and a passkey that fails its check counts like a wrong password.
   */
  async passkeySignIn(
    challengeId: string,
    response: unknown,
    ip: string | null,
    userAgent: string | null,
  ): Promise<Next> {
    const row = await this.passkeys.find(response);
    const [s] = row
      ? await this.sql<{ disabledAt: Date | null; lockedUntil: Date | null; mustChangePassword: boolean }[]>`
      select disabled_at, locked_until, must_change_password from admin.staff where id = ${row.staffId}`
      : [];
    // A disabled member's passkey (or one whose start password must be replaced first) is as good as none.
    const usable = row && s && !s.disabledAt && !s.mustChangePassword ? row : null;
    if (usable && s!.lockedUntil && s!.lockedUntil > new Date()) throw locked();
    try {
      await this.passkeys.verify("sign-in", challengeId, response, usable, null);
    } catch (err) {
      if (usable && err instanceof AuthError && err.code === "passkey_failed")
        await this.failedLogin(usable.staffId, ip, "passkey");
      throw err;
    }
    return this.session(usable!.staffId, ip, userAgent, "passkey_only");
  }

  /** Until when this session may add a passkey (ten minutes after its last second step), or null. */
  async freshUntil(sessionToken: string | null | undefined): Promise<Date | null> {
    if (!sessionToken) return null;
    const [row] = await this.sql<{ secondStepAt: Date | null }[]>`
      select second_step_at from admin.sessions where token_hash = ${hash(sessionToken)} and revoked_at is null`;
    const until = row?.secondStepAt ? new Date(row.secondStepAt.getTime() + FRESH_MS) : null;
    return until && until > new Date() ? until : null;
  }

  /** Refuses unless the session passed a second step in the last ten minutes. */
  async requireFresh(sessionToken: string | null | undefined): Promise<void> {
    if (!(await this.freshUntil(sessionToken)))
      throw new AuthError(403, "fresh_step_required", "confirm with your password and code, or a passkey, first");
  }

  /**
   * Confirming again in a running session: the password and the authenticator's code (each code
   * once). Wrong passwords and codes count towards the lockout like at sign-in.
   */
  async confirm(
    sessionToken: string | null | undefined,
    staffId: string,
    password: string,
    code: string,
    ip: string | null,
  ): Promise<Date> {
    if (!sessionToken) throw notConfirmable();
    const [row] = await this.sql<{ passwordHash: string | null; lockedUntil: Date | null }[]>`
      select password_hash, locked_until from admin.staff where id = ${staffId}`;
    const ok = await verifyPassword(password, row?.passwordHash ?? null);
    if (row?.lockedUntil && row.lockedUntil > new Date()) throw locked();
    if (!ok) {
      await this.failedLogin(staffId, ip, "confirm_password");
      throw new AuthError(401, "wrong_password", "the password doesn't match");
    }
    if (!(await this.takeCode(staffId, code))) {
      await this.failedLogin(staffId, ip, "confirm_code");
      throw new AuthError(401, "wrong_code", "the code doesn't match; try the current one");
    }
    await this.sql`update admin.staff set failed_logins = 0 where id = ${staffId}`;
    return this.markFresh(sessionToken, staffId, "totp", ip);
  }

  /** A prompt for one of the person's own passkeys, to confirm again. */
  confirmOptions(staffId: string) {
    return this.passkeys.assertionOptions("confirm", staffId);
  }

  /** Confirming again with one of the person's own passkeys. */
  async confirmPasskey(
    sessionToken: string | null | undefined,
    staffId: string,
    challengeId: string,
    response: unknown,
    ip: string | null,
  ): Promise<Date> {
    if (!sessionToken) throw notConfirmable();
    const [row] = await this.sql<
      { lockedUntil: Date | null }[]
    >`select locked_until from admin.staff where id = ${staffId}`;
    if (row?.lockedUntil && row.lockedUntil > new Date()) throw locked();
    try {
      await this.passkeys.verify("confirm", challengeId, response, await this.passkeys.find(response), staffId);
    } catch (err) {
      if (err instanceof AuthError && err.code === "passkey_failed")
        await this.failedLogin(staffId, ip, "confirm_passkey");
      throw err;
    }
    await this.sql`update admin.staff set failed_logins = 0 where id = ${staffId}`;
    return this.markFresh(sessionToken, staffId, "passkey", ip);
  }

  /** The signed-in person, or null; an idle or expired session ends. */
  async current(sessionToken: string | undefined): Promise<Staff | null> {
    if (!sessionToken) return null;
    const [row] = await this.sql<(Staff & { lastSeenAt: Date })[]>`
      select s.id, s.email, s.name, s.roles, x.last_seen_at from admin.sessions x join admin.staff s on s.id = x.staff_id
      where x.token_hash = ${hash(sessionToken)} and x.revoked_at is null and x.expires_at > now() and s.disabled_at is null`;
    if (!row || Date.now() - row.lastSeenAt.getTime() > this.config.idleMs) return null;
    await this.sql`update admin.sessions set last_seen_at = now() where token_hash = ${hash(sessionToken)}`;
    return { id: row.id, email: row.email, name: row.name, roles: row.roles };
  }

  async logout(sessionToken: string | undefined): Promise<void> {
    if (sessionToken)
      await this.sql`update admin.sessions set revoked_at = now() where token_hash = ${hash(sessionToken)}`;
  }

  /** A team member with a start password (shown once) that must be replaced at the first sign-in. */
  async createStaff(email: string, name: string, roles: Role[]): Promise<{ id: string; startPassword: string }> {
    const startPassword = randomBytes(15).toString("base64url");
    const [row] = await this.sql<{ id: string }[]>`
      insert into admin.staff (email, name, roles, password_hash, must_change_password)
      values (${email.trim().toLowerCase()}, ${name}, ${roles}, ${await hashPassword(startPassword)}, true) returning id`;
    await this.audit(row!.id, "staff_created", { roles }, null);
    return { id: row!.id, startPassword };
  }

  async audit(
    staffId: string | null,
    action: string,
    detail: Record<string, unknown>,
    ip: string | null,
  ): Promise<void> {
    await this
      .sql`insert into admin.audit (staff_id, action, detail, ip) values (${staffId}, ${action}, ${this.sql.json(detail as never)}, ${ip})`;
  }

  /**
   * Who in the team did something, by the console's log: for each of `refs` (an entry's detail->>key
   * among the `actions`), the first team member's name and email. The portal's tables are read with
   * the other role, so a page that shows both asks twice and puts them together.
   */
  async actors(
    actions: readonly string[],
    key: string,
    refs: readonly string[],
  ): Promise<Map<string, { name: string; email: string }>> {
    if (!refs.length) return new Map();
    const rows = await this.sql<{ ref: string; name: string; email: string }[]>`
      select distinct on (ref) ref, name, email from (
        select a.detail->>${key} as ref, s.name, s.email, a.at from admin.audit a join admin.staff s on s.id = a.staff_id
        where a.action = any(${actions as string[]}::text[])) x
      where ref = any(${refs as string[]}::text[]) order by ref, at`;
    return new Map(rows.map((r) => [r.ref, { name: r.name, email: r.email }]));
  }

  /** The refs (detail.<key>) of the log's lines among `actions` that say detail.<flag> = true. */
  async flagged(actions: readonly string[], key: string, refs: readonly string[], flag: string): Promise<Set<string>> {
    if (!refs.length) return new Set();
    const rows = await this.sql<{ ref: string }[]>`
      select distinct a.detail->>${key} as ref from admin.audit a
      where a.action = any(${actions as string[]}::text[]) and a.detail->>${flag} = 'true'
        and a.detail->>${key} = any(${refs as string[]}::text[])`;
    return new Set(rows.map((r) => r.ref));
  }

  /** The same for a ticket's events: the console's log names them in detail.events of its ticket_… entries. */
  async eventActors(eventIds: readonly string[]): Promise<Map<string, string>> {
    if (!eventIds.length) return new Map();
    const rows = await this.sql<{ ref: string; name: string }[]>`
      select distinct on (ref) ref, name from (
        select jsonb_array_elements_text(a.detail->'events') as ref, s.name, a.at from admin.audit a join admin.staff s on s.id = a.staff_id
        where a.action like 'ticket_%' and jsonb_typeof(a.detail->'events') = 'array') x
      where ref = any(${eventIds as string[]}::text[]) order by ref, at`;
    return new Map(rows.map((r) => [r.ref, r.name]));
  }

  /** The console's log for the platform team's log page, newest first, without the sign-ins. */
  async consoleLog(
    limit: number,
  ): Promise<{ at: Date; action: string; detail: Record<string, unknown>; email: string | null }[]> {
    return this.sql<{ at: Date; action: string; detail: Record<string, unknown>; email: string | null }[]>`
      select a.at, a.action, a.detail, s.email from admin.audit a left join admin.staff s on s.id = a.staff_id
      where a.action not in ('login', 'login_failed', 'login_refused', 'totp_enrolled', 'password_set', 'second_step_confirmed') order by a.at desc limit ${limit}`;
  }

  /**
   * The next step after the password. As in the portal (two-factor.ts there), the authenticator or a
   * passkey is the second step; the authenticator is set up when there is neither. So every account
   * sets one up at its first sign-in (a passkey is only added once signed in), and a reset removes both.
   */
  private async after(staffId: string): Promise<Next> {
    const [s] = await this.sql<{ email: string; mustChangePassword: boolean; totpSecret: string | null }[]>`
      select email, must_change_password, totp_secret from admin.staff where id = ${staffId}`;
    if (s!.mustChangePassword) return { next: "password", ticket: await this.newTicket(staffId, "password") };
    const keys = await this.passkeys.count(staffId);
    if (!s!.totpSecret && !keys) {
      const secret = newTotpSecret();
      const ticket = await this.newTicket(staffId, "enroll", seal(this.config.dataKey, secret));
      return { next: "enroll", ticket, secret, uri: totpUri(secret, s!.email, "Academy admin") };
    }
    const methods: Method[] = [...(s!.totpSecret ? (["totp"] as const) : []), ...(keys ? (["passkey"] as const) : [])];
    return { next: "totp", ticket: await this.newTicket(staffId, "totp"), methods };
  }

  /** A session that just passed its second step (`method`): for ten minutes it may add a passkey. */
  private async session(
    staffId: string,
    ip: string | null,
    userAgent: string | null,
    method: "totp" | "passkey" | "passkey_only",
  ): Promise<Next> {
    const t = token();
    await this.sql`insert into admin.sessions (token_hash, staff_id, expires_at, ip, user_agent, second_step_at)
      values (${hash(t)}, ${staffId}, ${new Date(Date.now() + this.config.sessionMs)}, ${ip}, ${userAgent?.slice(0, 300) ?? null}, now())`;
    // The second step passed: only now does the count of failures start again.
    await this
      .sql`update admin.staff set last_login_at = now(), failed_logins = 0, locked_until = null where id = ${staffId}`;
    await this.audit(staffId, "login", { method }, ip);
    const [staff] = await this.sql<Staff[]>`select id, email, name, roles from admin.staff where id = ${staffId}`;
    return { next: "done", staff: staff!, token: t };
  }

  private async markFresh(sessionToken: string, staffId: string, method: Method, ip: string | null): Promise<Date> {
    const [row] = await this.sql<{ secondStepAt: Date }[]>`
      update admin.sessions set second_step_at = now()
      where token_hash = ${hash(sessionToken)} and staff_id = ${staffId} and revoked_at is null returning second_step_at`;
    if (!row) throw notConfirmable();
    await this.audit(staffId, "second_step_confirmed", { method }, ip);
    return new Date(row.secondStepAt.getTime() + FRESH_MS);
  }

  /** The authenticator's code, if it is right and newer than the last one used; only one request takes it. */
  private async takeCode(staffId: string, code: string): Promise<boolean> {
    const [row] = await this.sql<{ totpSecret: string | null; totpLastStep: string | null }[]>`
      select totp_secret, totp_last_step from admin.staff where id = ${staffId}`;
    if (!row?.totpSecret) return false;
    const step = verifyTotp(open(this.config.dataKey, row.totpSecret), code);
    if (step === null || (row.totpLastStep !== null && step <= Number(row.totpLastStep))) return false;
    const [taken] = await this.sql`update admin.staff set totp_last_step = ${step}
      where id = ${staffId} and (totp_last_step is null or totp_last_step < ${step}) returning id`;
    return !!taken;
  }

  /**
   * A wrong password, code or passkey, at either step: the tenth in a row locks the account for
   * fifteen minutes and ends its open sign-in.
   */
  private async failedLogin(staffId: string, ip: string | null, how: string): Promise<void> {
    const [row] = await this.sql<{ failedLogins: number }[]>`
      update admin.staff set failed_logins = failed_logins + 1 where id = ${staffId} returning failed_logins`;
    const failed = row?.failedLogins ?? 1;
    if (failed >= LOCK_AFTER) {
      await this
        .sql`update admin.staff set failed_logins = 0, locked_until = ${new Date(Date.now() + LOCK_MS)} where id = ${staffId}`;
      await this.sql`delete from admin.login_tickets where staff_id = ${staffId}`;
    }
    await this.audit(staffId, "login_failed", { failed, how }, ip);
  }

  /** A locked account's sign-in ends here, also at its second step. */
  private async notLocked(staffId: string, ticketToken: string): Promise<void> {
    const [row] = await this.sql<
      { lockedUntil: Date | null }[]
    >`select locked_until from admin.staff where id = ${staffId}`;
    if (row?.lockedUntil && row.lockedUntil > new Date()) {
      await this.drop(ticketToken);
      throw locked();
    }
  }

  private async newTicket(
    staffId: string,
    stage: "password" | "enroll" | "totp",
    pendingSecret: string | null = null,
  ): Promise<string> {
    const t = token();
    await this.sql`delete from admin.login_tickets where staff_id = ${staffId} or expires_at < now()`;
    await this.sql`insert into admin.login_tickets (token_hash, staff_id, stage, pending_secret, expires_at)
      values (${hash(t)}, ${staffId}, ${stage}, ${pendingSecret}, ${new Date(Date.now() + TICKET_MS)})`;
    return t;
  }

  private async ticket(t: string, stage: string): Promise<{ staffId: string; pendingSecret: string | null }> {
    const [row] = await this.sql<{ staffId: string; pendingSecret: string | null }[]>`
      select staff_id, pending_secret from admin.login_tickets where token_hash = ${hash(t)} and stage = ${stage} and expires_at > now()`;
    if (!row) throw new AuthError(401, "ticket_expired", "the sign-in took too long; start again");
    return row;
  }

  private async wrongCode(t: string, staffId: string, ip: string | null, how: string): Promise<never> {
    await this.attempt(t);
    await this.failedLogin(staffId, ip, how);
    throw new AuthError(401, "wrong_code", "the code doesn't match; try the current one");
  }

  /** One of a ticket's five tries; the fifth wrong one ends it. */
  private async attempt(t: string): Promise<void> {
    const [row] = await this.sql<{ attempts: number }[]>`
      update admin.login_tickets set attempts = attempts + 1 where token_hash = ${hash(t)} returning attempts`;
    if ((row?.attempts ?? TICKET_ATTEMPTS) >= TICKET_ATTEMPTS) await this.drop(t);
  }

  private async drop(t: string): Promise<void> {
    await this.sql`delete from admin.login_tickets where token_hash = ${hash(t)}`;
  }
}
