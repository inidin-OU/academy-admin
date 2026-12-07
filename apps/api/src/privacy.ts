/*
 * The team's access to people (the portal's ADR 0305).
 *
 * Purpose: whoever in the team searches for people, opens a person's data protection view or acts on a
 * person (sign-out, second step, lockout, access link, erasure, restriction decisions) says why: a
 * purpose from a short list and a ticket number of the platform's queue or a few words. The console's
 * log keeps it with the people it touched. Of a search it keeps whom it found, never the term typed in:
 * the term may name someone who isn't on the platform at all.
 *
 * Rights: the person's restriction (Art. 18), objection to profiling (Art. 21), consents and the
 * recipients told (Art. 19), as the portal keeps them (ADR 0293, 0297). For a platform account (no
 * organisation of its own) the platform is the controller: support records or ends an exception under
 * Art. 18(2), and announces or cancels a lifting, through the portal's platform jobs, which mail the
 * person. An organisation's own accounts are its administrators' to decide; the console only shows them.
 * Nobody here sets, widens or narrows a restriction: only the person does.
 *
 * The purpose and the organisation's instruction (forms, checks, headers) are in privacy/access.ts.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";
import { answer, ask, wait, WAIT_MS, type JobKind } from "./platform-jobs.js";
import { accessOf, AccessFields, readAccess } from "./privacy/access.js";
import {
  CONSENT_KINDS,
  EXCEPTION_BASES,
  RESTRICTION_PURPOSES,
  rightsView,
  type AccountRow,
} from "./privacy/rights-view.js";

export {
  Access,
  ACCESS_HEADERS,
  ACCESS_PURPOSES,
  AccessFields,
  accessOf,
  header,
  InstructionFields,
  instructionOf,
  noPersonalQuery,
  readAccess,
  SEARCH_HEADER,
  searchOf,
  ticketOf,
} from "./privacy/access.js";
export type { AccessPurpose, AccessPurposeKind, Instruction } from "./privacy/access.js";
export { CONSENT_KINDS, EXCEPTION_BASES, LIFT_NOTICE_DAYS, RESTRICTION_PURPOSES } from "./privacy/rights-view.js";

const ReasonText = z.string().trim().min(10).max(2000);
/** An exception for one purpose of a platform account's restriction: its basis and why, with the purpose stated. */
export const RestrictionException = z.object({
  purpose: z.enum(RESTRICTION_PURPOSES),
  basis: z.enum(EXCEPTION_BASES),
  reason: ReasonText,
  ...AccessFields,
});
/** Announcing the lifting of a platform account's restriction: why, with the purpose stated. */
export const RestrictionLift = z.object({ reason: ReasonText, ...AccessFields });
const Id = z.object({ id: z.uuid() });
const ExceptionId = z.object({ id: z.uuid(), exceptionId: z.uuid() });

/** A table of the portal's that this database doesn't have yet: the portal is older than the console. */
async function newerPortal<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if ((err as { code?: string }).code === "42P01" || (err as { code?: string }).code === "42883") {
      throw new AuthError(
        409,
        "portal_outdated",
        "update the portal first: it keeps people's rights (its migrations 0352 and 0354)",
      );
    }
    throw err;
  }
}

async function accountOf(sql: Sql, id: string): Promise<AccountRow> {
  const [a] = await sql<AccountRow[]>`
    select a.id, a.email, a.name, a.tenant_id, t.name as organisation
    from accounts a left join tenants t on t.id = a.tenant_id where a.id = ${id}`;
  if (!a) throw new AuthError(404, "not_found", "no such account");
  return a;
}

/** Counts across the platform, no names: consents per kind, restrictions, objections, the privacy tickets. */
async function overview(sql: Sql) {
  const consents = await sql<
    { kind: string; inForce: number; withdrawn: number; given30d: number; withdrawn30d: number }[]
  >`
    select kind, count(*) filter (where withdrawn_at is null)::int as in_force, count(*) filter (where withdrawn_at is not null)::int as withdrawn,
      count(*) filter (where given_at > now() - interval '30 days')::int as given30d, count(*) filter (where withdrawn_at > now() - interval '30 days')::int as withdrawn30d
    from person_consents group by kind`;
  const how = await sql<{ kind: string; via: string; n: number }[]>`
    select kind, coalesce(withdrawn_via, 'unknown') as via, count(*)::int as n from person_consents where withdrawn_at is not null group by 1, 2`;
  const kinds = [
    ...CONSENT_KINDS,
    ...consents.map((c) => c.kind).filter((k) => !(CONSENT_KINDS as readonly string[]).includes(k)),
  ];
  const [rights] = await sql<{ restricted: number; objected: number }[]>`
    select count(*) filter (where restricted_at is not null)::int as restricted, count(*) filter (where profiling_objected_at is not null)::int as objected from person_rights`;
  const purposes = await sql<{ purpose: string; n: number }[]>`
    select p as purpose, count(*)::int as n from person_rights r, unnest(r.restriction_purposes) p where r.restricted_at is not null group by p`;
  const grounds = await sql<{ ground: string; n: number }[]>`
    select restriction_ground as ground, count(*)::int as n from person_rights where restricted_at is not null group by 1`;
  const [platform] = await sql<{ accounts: number; exceptions: number; lifts: number }[]>`
    select (select count(*) from person_rights r join accounts a on a.id = r.account_id where r.restricted_at is not null and a.tenant_id is null)::int as accounts,
      (select count(*) from person_restriction_exceptions e join person_rights r on r.account_id = e.account_id
        where e.tenant_id is null and e.ended_at is null and e.restriction_since = r.restricted_at)::int as exceptions,
      (select count(*) from person_restriction_lifts l join person_rights r on r.account_id = l.account_id
        where l.tenant_id is null and l.cancelled_at is null and l.restriction_since = r.restricted_at)::int as lifts`;
  const [tickets] = await sql<{ open: number; total: number }[]>`
    select count(*) filter (where status not in ('resolved', 'closed'))::int as open, count(*)::int as total from support_tickets where queue = 'platform' and category = 'privacy'`;
  return {
    consents: kinds.map((kind) => {
      const c = consents.find((x) => x.kind === kind);
      return {
        kind,
        inForce: c?.inForce ?? 0,
        withdrawn: c?.withdrawn ?? 0,
        given30d: c?.given30d ?? 0,
        withdrawn30d: c?.withdrawn30d ?? 0,
        withdrawnVia: Object.fromEntries(how.filter((h) => h.kind === kind).map((h) => [h.via, h.n])),
      };
    }),
    restrictions: {
      restricted: rights?.restricted ?? 0,
      profilingObjected: rights?.objected ?? 0,
      byPurpose: Object.fromEntries(
        RESTRICTION_PURPOSES.map((p) => [p, purposes.find((x) => x.purpose === p)?.n ?? 0]),
      ),
      byGround: Object.fromEntries(grounds.map((g) => [g.ground, g.n])),
      platform: platform!,
    },
    privacyTickets: tickets!,
  };
}

/** A job a privacy route asks for: the request, the job's kind and payload, the log's action and detail. */
interface RightsJob {
  req: FastifyRequest;
  reply: FastifyReply;
  kind: JobKind;
  payload: Record<string, unknown>;
  action: string;
  detail: Record<string, unknown>;
}

/** What the privacy routes share, built once: the database, the log, the platform account check and job. */
interface PrivacyContext {
  sql: Sql;
  auth: Auth;
  platformAccount: (id: string) => Promise<AccountRow>;
  job: (j: RightsJob) => Promise<FastifyReply>;
}

/** The routes of Privacy: a person's data protection view, the platform's restriction decisions, the overview. */
export function privacyRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);

  /** A platform account the platform decides on; an organisation's account is its administrators' (as the portal refuses it). */
  async function platformAccount(id: string): Promise<AccountRow> {
    const a = await accountOf(sql, id);
    if (a.tenantId !== null)
      throw new AuthError(
        409,
        "organisation_account",
        "this account belongs to an organisation: its administrators decide on its restriction, in the portal",
      );
    return a;
  }

  /** Asks for a job, records it with the purpose in the console's log, waits for the portal's outcome. */
  async function job({ req, reply, kind, payload, action, detail }: RightsJob) {
    const id = await ask(sql, kind, payload, req.staff!);
    await auth.audit(req.staff!.id, action, { ...detail, job: id }, req.ip);
    const out = answer(await wait(sql, id, WAIT_MS));
    return reply.code(out.status).send(out.body);
  }

  const ctx: PrivacyContext = { sql, auth, platformAccount, job };
  registerRightsView(app, ctx);
  registerExceptions(app, ctx);
  registerLifts(app, ctx);
}

/** A person's data protection view. */
function registerRightsView(app: FastifyInstance, ctx: PrivacyContext) {
  const { sql, auth } = ctx;

  /** A person's data protection view; opening it is recorded with its purpose. */
  app.get<{ Params: { id: string } }>(
    "/api/accounts/:id/rights",
    { preHandler: guard("privacy", "read") },
    async (req) => {
      const { id } = Id.parse(req.params);
      const access = await readAccess(sql, req);
      const a = await accountOf(sql, id);
      const view = await newerPortal(() => rightsView(sql, a));
      await auth.audit(req.staff!.id, "person_rights_viewed", { accountId: id, email: a.email, access }, req.ip);
      return view;
    },
  );
}

/** The platform's exceptions to a platform account's restriction: granting and ending one. */
function registerExceptions(app: FastifyInstance, ctx: PrivacyContext) {
  const { sql, platformAccount, job } = ctx;

  /** An exception under Art. 18(2) for one purpose of a platform account's restriction; the portal mails the person. */
  app.post<{ Params: { id: string } }>(
    "/api/accounts/:id/restriction/exceptions",
    { preHandler: guard("privacy", "write") },
    async (req, reply) => {
      const { id } = Id.parse(req.params);
      const access = await accessOf(sql, req.body);
      const body = RestrictionException.parse(req.body);
      const a = await platformAccount(id);
      return job({
        req,
        reply,
        kind: "person_restriction_exception",
        payload: { accountId: id, purpose: body.purpose, basis: body.basis, reason: body.reason },
        action: "person_restriction_exception_granted",
        detail: {
          accountId: id,
          email: a.email,
          purpose: body.purpose,
          basis: body.basis,
          reason: body.reason,
          access,
        },
      });
    },
  );

  /** Ends such an exception: the purpose is restricted again at once. */
  app.delete<{ Params: { id: string; exceptionId: string } }>(
    "/api/accounts/:id/restriction/exceptions/:exceptionId",
    { preHandler: guard("privacy", "write") },
    async (req, reply) => {
      const { id, exceptionId } = ExceptionId.parse(req.params);
      const access = await accessOf(sql, req.body);
      const a = await platformAccount(id);
      return job({
        req,
        reply,
        kind: "person_restriction_exception_end",
        payload: { accountId: id, exceptionId },
        action: "person_restriction_exception_ended",
        detail: { accountId: id, email: a.email, exceptionId, access },
      });
    },
  );
}

/** The platform's lifting of a platform account's restriction, and the overview. */
function registerLifts(app: FastifyInstance, ctx: PrivacyContext) {
  const { sql, platformAccount, job } = ctx;

  /** Announces the lifting (Art. 18(3)): the portal mails the person first; it counts after the notice period. */
  app.post<{ Params: { id: string } }>(
    "/api/accounts/:id/restriction/lift",
    { preHandler: guard("privacy", "write") },
    async (req, reply) => {
      const { id } = Id.parse(req.params);
      const access = await accessOf(sql, req.body);
      const body = RestrictionLift.parse(req.body);
      const a = await platformAccount(id);
      return job({
        req,
        reply,
        kind: "person_restriction_lift",
        payload: { accountId: id, reason: body.reason },
        action: "person_restriction_lift_announced",
        detail: { accountId: id, email: a.email, reason: body.reason, access },
      });
    },
  );

  /** Takes the platform's announced lifting back. */
  app.delete<{ Params: { id: string } }>(
    "/api/accounts/:id/restriction/lift",
    { preHandler: guard("privacy", "write") },
    async (req, reply) => {
      const { id } = Id.parse(req.params);
      const access = await accessOf(sql, req.body);
      const a = await platformAccount(id);
      return job({
        req,
        reply,
        kind: "person_restriction_lift_cancel",
        payload: { accountId: id },
        action: "person_restriction_lift_cancelled",
        detail: { accountId: id, email: a.email, access },
      });
    },
  );

  /** Counts without names: no purpose needed, nobody's data is opened. */
  app.get("/api/privacy/overview", { preHandler: guard("privacy", "read") }, async () =>
    newerPortal(() => overview(sql)),
  );
}
