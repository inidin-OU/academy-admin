/**
 * Organisations' sign-ups that wait for their confirmed email (the portal's ADR 0422 and 0453). When
 * the email didn't arrive (the mail server failed, a spam folder, a filter), the team sends the link
 * again, gives the request more time, activates it after checking the person, or rejects it. The
 * console reads the requests only through the portal's console_organisation_signups(): never the
 * link's token, the password's hash or the beta code. Each action is a platform job the portal does
 * on its own data, logged here and in the portal.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";
import { answer, ask, wait, WAIT_MS, type JobKind } from "./platform-jobs.js";

/** The platform jobs the console asks for about one sign-up. */
export const SIGNUP_KINDS = [
  "organisation_signup_resend",
  "organisation_signup_extend",
  "organisation_signup_activate",
  "organisation_signup_reject",
] as const satisfies readonly JobKind[];

/** A request claimed longer ago than this was left behind by a stopped process (the portal's own limit). */
const STUCK_MS = 10 * 60_000;
/** Less time left than this: it expires soon. */
const SOON_MS = 6 * 60 * 60_000;

/** Where a sign-up stands, as the page shows it. */
export type SignupState = "waiting" | "expiring" | "expired" | "confirming" | "stuck";

/** Where a request stands: waiting, expiring soon, expired, being confirmed right now, or claimed but stuck. */
export function stateOf(r: { expiresAt: Date; claimedAt: Date | null }, now = Date.now()): SignupState {
  if (r.claimedAt) return now - r.claimedAt.getTime() > STUCK_MS ? "stuck" : "confirming";
  const left = r.expiresAt.getTime() - now;
  if (left <= 0) return "expired";
  return left < SOON_MS ? "expiring" : "waiting";
}

interface SignupRow {
  id: string;
  email: string;
  organisationName: string | null;
  slug: string | null;
  kind: string | null;
  region: string | null;
  locale: string | null;
  createdAt: Date;
  expiresAt: Date;
  claimedAt: Date | null;
  betaCodeUsed: boolean;
}

/** Activating: how the team checked the person, and that it did (the dialog's warning). */
export const ActivateSignup = z
  .object({
    reason: z.string().trim().min(10).max(2000),
    checked: z.literal(true),
  })
  .strict();

const Id = z.object({ id: z.uuid() });

/** What the routes share: the database, the log, the portal's function, one sign-up and an order. */
function signupContext(db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);

  /** The portal's function, or none yet (a portal before its migration 0493). */
  const available = async () => {
    const [r] = await sql<
      { ok: boolean }[]
    >`select to_regprocedure('public.console_organisation_signups()') is not null as ok`;
    return !!r?.ok;
  };
  const one = async (id: string) => {
    if (!(await available()))
      throw new AuthError(501, "portal_too_old", "this portal doesn't show its sign-ups to the console yet");
    const [s] = await sql<SignupRow[]>`select * from console_organisation_signups() where id = ${id}`;
    if (!s) throw new AuthError(404, "not_found", "no such sign-up: it was confirmed, rejected or expired");
    return s;
  };

  /**
   * One order for the portal about one request: only when no other order about it is on its way (the
   * check and the insert under one lock per request), logged here, answered when the portal is done.
   */
  async function order(
    req: FastifyRequest,
    kind: (typeof SIGNUP_KINDS)[number],
    action: string,
    extra: Record<string, unknown> = {},
  ) {
    const { id } = Id.parse(req.params);
    const s = await one(id);
    const job = (await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext(${`organisation_signup:${id}`}))`;
      const [busy] =
        await tx`select 1 from platform_jobs where kind = any(${[...SIGNUP_KINDS]}::text[]) and payload->>'signupId' = ${id} and status in ('queued', 'running')`;
      if (busy) throw new AuthError(409, "signup_job_open", "an order about this sign-up is still on its way");
      return ask(tx as unknown as Sql, kind, { signupId: id, ...extra }, req.staff!);
    })) as string;
    await auth.audit(
      req.staff!.id,
      `organisation_signup_${action}`,
      { signupId: id, slug: s.slug, email: s.email, job, ...extra },
      req.ip,
    );
    return answer(await wait(sql, job, WAIT_MS));
  }

  return { sql, auth, available, one, order };
}

type SignupContext = ReturnType<typeof signupContext>;

/** The sign-ups waiting for their email, each with its state and any order on its way. */
function registerSignupList(app: FastifyInstance, ctx: SignupContext) {
  const { sql, available } = ctx;
  app.get("/api/organisation-signups", { preHandler: guard("organisationSignups", "read") }, async () => {
    if (!(await available())) return { signups: [], available: false };
    const rows = await sql<
      SignupRow[]
    >`select * from console_organisation_signups() order by created_at desc limit 500`;
    // A job asked for and not done yet, per request: the page shows it and offers nothing else meanwhile.
    const open = rows.length
      ? await sql<{ signupId: string; kind: string }[]>`
          select payload->>'signupId' as signup_id, kind from platform_jobs
          where kind = any(${[...SIGNUP_KINDS]}::text[]) and status in ('queued', 'running') and payload->>'signupId' = any(${rows.map((r) => r.id)}::text[])`
      : [];
    const busy = new Map(open.map((o) => [o.signupId, o.kind]));
    const now = Date.now();
    return {
      available: true,
      signups: rows.map((r) => ({
        id: r.id,
        email: r.email,
        organisationName: r.organisationName,
        slug: r.slug,
        kind: r.kind,
        region: r.region,
        locale: r.locale,
        createdAt: r.createdAt.toISOString(),
        expiresAt: r.expiresAt.toISOString(),
        claimedAt: r.claimedAt?.toISOString() ?? null,
        betaCodeUsed: r.betaCodeUsed,
        state: stateOf(r, now),
        openJob: busy.get(r.id) ?? null,
      })),
    };
  });
}

/** The orders about one sign-up: send the link again, more time, activate, reject. */
function registerSignupOrders(app: FastifyInstance, ctx: SignupContext) {
  const { auth, order } = ctx;
  /** The confirmation mail again: a new link (the old one stops working) and 24 hours from now. */
  app.post<{ Params: { id: string } }>(
    "/api/organisation-signups/:id/resend",
    { preHandler: guard("organisationSignups", "write") },
    async (req, reply) => {
      const out = await order(req, "organisation_signup_resend", "resend_asked");
      return reply.code(out.status).send(out.body);
    },
  );

  /** Seven more days, so the request doesn't vanish while support sorts things out. */
  app.post<{ Params: { id: string } }>(
    "/api/organisation-signups/:id/extend",
    { preHandler: guard("organisationSignups", "write") },
    async (req, reply) => {
      const out = await order(req, "organisation_signup_extend", "extend_asked");
      return reply.code(out.status).send(out.body);
    },
  );

  /**
   * Makes the organisation without the email's link. This skips the proof that the person owns the
   * address, so: the operations write right, a fresh second step, a written reason (logged here and in
   * the new organisation's audit trail) and the confirmation that the person was checked through a
   * channel tied to that address.
   */
  app.post<{ Params: { id: string } }>(
    "/api/organisation-signups/:id/activate",
    { preHandler: guard("organisationSignups", "write") },
    async (req, reply) => {
      const { reason } = ActivateSignup.parse(req.body);
      await auth.requireFresh(req.sessionToken);
      const out = await order(req, "organisation_signup_activate", "activate_asked", { reason });
      return reply.code(out.status).send(out.body);
    },
  );

  /** The request goes and its beta code comes back, as when it expires. */
  app.delete<{ Params: { id: string } }>(
    "/api/organisation-signups/:id",
    { preHandler: guard("organisationSignups", "write") },
    async (req, reply) => {
      const out = await order(req, "organisation_signup_reject", "reject_asked");
      return reply.code(out.status).send(out.body);
    },
  );
}

/** The console's routes for organisations' sign-ups that wait for their confirmed email. */
export function organisationSignupRoutes(app: FastifyInstance, db: Db, config: Config) {
  const ctx = signupContext(db, config);
  registerSignupList(app, ctx);
  registerSignupOrders(app, ctx);
}
