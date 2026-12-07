/*
 * The people of every organisation (the portal's operator routes) and the platform's free learners
 * with their Premium (its premium routes). Signing someone out, resetting their second step, emailing
 * them an access link, lifting a sign-in lockout and erasing a membership are platform jobs: the
 * portal does them with its Redis, its mailer and its erasure (platform-jobs.ts), support asks here.
 * An access link is only ever emailed to the person, never shown here.
 *
 * Every search of organisations' members and every action on them states its purpose (privacy.ts, the
 * portal's ADR 0305), which the console's log keeps with whom it touched. On a platform account
 * (ADR 0022) support acts only from a ticket that account reported; an administrator acts without a
 * purpose, and each action is logged. The portal emails the person what was done to their account
 * (sign-out, second step, lockout, erasure): with one person in the team, the person is the second
 * pair of eyes. A ticket number goes along so the email can name it.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type postgres from "postgres";
import { z } from "zod";
import { readTicketFor, ticketFor } from "./account-tickets.js";
import {
  accountFigures,
  accountRows,
  accountView,
  like,
  platformAccountRoutes,
  proActive,
  searchTerm,
} from "./accounts.js";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";
import { answer, ask, wait, WAIT_MS, type JobKind } from "./platform-jobs.js";
import {
  AccessFields,
  accessOf,
  instructionOf,
  readAccess,
  searchOf,
  ticketOf,
  type AccessPurpose,
} from "./privacy.js";
import { accountDaySql, proInForceSql } from "./time/person.js";

type Fragment = postgres.PendingQuery<postgres.Row[]>;
const Id = z.object({ id: z.uuid() });
/**
 * As the portal's contracts (operator.ts, premium.ts). A search also states why (privacy.ts, the
 * portal's ADR 0305); the term and the purpose come as headers (x-academy-search and the access
 * headers), never in the query string. These are the MCP tools' inputs; the tools send them so.
 */
export const PeopleQuery = z.object({ q: z.string().trim().min(2).max(200), ...AccessFields });
/** The paying accounts for finance (ADR 0022): no purpose; the term as the x-academy-search header. */
export const LearnersQuery = z.object({ q: z.string().trim().max(200).default("") });
const Term = z.string().trim().min(2).max(200);
/** Pro set by hand on a platform account: on or off, until which day, and a note. */
export const LearnerPlan = z.object({
  premium: z.boolean(),
  until: z.iso.date().nullable().default(null),
  note: z.string().trim().max(500).default(""),
});

const iso = (d: Date | null) => d?.toISOString() ?? null;

type PersonRow = {
  id: string;
  name: string;
  email: string;
  roles: string[];
  external: boolean;
  createdAt: Date;
  lastSignInAt: Date | null;
  erasedAt: Date | null;
  tenantId: string;
  accountId: string | null;
  hasPassword: boolean;
  twoFactor: boolean;
  connected: string[];
  orgSlug: string;
  orgName: string;
};

/** What support does for a person through a platform job (the portal's Redis, mailer and accounts). */
export const PERSON_ACTIONS = {
  "sign-out": "sign_out",
  "reset-two-factor": "reset_two_factor",
  "access-link": "access_link",
  unlock: "unlock",
} as const satisfies Record<string, JobKind>;
const AUDIT: Record<keyof typeof PERSON_ACTIONS, string> = {
  "sign-out": "person_signed_out",
  "reset-two-factor": "person_two_factor_reset",
  "access-link": "person_access_link_emailed",
  unlock: "person_sign_in_unlocked",
};

/** A platform account with its Pro and what it paid (finance) or its Pro (support, administrators). */
type LearnerRow = {
  accountId: string;
  email: string;
  name: string;
  createdAt: Date;
  lastSignInAt: Date | null;
  twoFactor: boolean;
  organisations: number;
  until: Date | null;
  note: string | null;
  manual: boolean;
  sub: Record<string, unknown> | null;
  paidCents: number;
  lastPaymentAt: Date | null;
};
const learnersOf = async (sql: Sql, where: Fragment, limit: number) => {
  const rows = await sql<LearnerRow[]>`
    select a.id as account_id, a.email, a.name, a.created_at, a.last_sign_in_at, a.totp_enabled_at is not null as two_factor,
      (select count(*)::int from users u where u.account_id = a.id and u.erased_at is null) as organisations,
      pp.until, pp.note, (pp.account_id is not null and ${proInForceSql(sql, "pp")}) as manual,
      (select json_build_object('interval', ps.interval, 'amountCents', ps.amount_cents, 'currency', ps.currency, 'status', ps.status,
         'periodEnd', ps.period_end, 'trialEnd', ps.trial_end, 'cancelAtPeriodEnd', ps.cancel_at_period_end, 'thenMonthCents', ps.then_month_cents)
       from premium_subscriptions ps where ps.account_id = a.id and ps.status in ('trialing', 'active', 'past_due') order by ps.created_at desc limit 1) as sub,
      -- What they paid the platform (refunds taken off), as the payments ledger counts it.
      coalesce((select sum(case when p.status in ('paid', 'refunded') then p.amount_cents - p.refunded_cents else 0 end) from platform_payments p where p.account_id = a.id), 0)::int as paid_cents,
      (select max(p.occurred_at) from platform_payments p where p.account_id = a.id and p.status = 'paid') as last_payment_at
    from accounts a left join platform_plans pp on pp.account_id = a.id
    where a.tenant_id is null and ${where}
    order by a.created_at desc limit ${limit}`;
  return rows.map((r) => ({
    accountId: r.accountId,
    email: r.email,
    name: r.name,
    createdAt: r.createdAt.toISOString(),
    lastSignInAt: iso(r.lastSignInAt),
    twoFactor: r.twoFactor,
    organisations: r.organisations,
    premium: r.manual || !!r.sub,
    // zone: utc – a date column reaches JavaScript as UTC midnight, so its day comes back unchanged
    until: r.manual && r.until ? r.until.toISOString().slice(0, 10) : null,
    note: r.note ?? "",
    source: r.manual ? "manual" : r.sub ? "subscription" : null,
    subscription: r.sub,
    paidCents: r.paidCents,
    lastPaymentAt: iso(r.lastPaymentAt),
  }));
};

/**
 * A job a people route asks for: the request, the job's kind and payload, the log's action and detail,
 * and the stated purpose (null where an administrator acts without one).
 */
interface PersonJob {
  req: FastifyRequest;
  reply: FastifyReply;
  kind: JobKind;
  payload: Record<string, unknown>;
  action: string;
  detail: Record<string, unknown>;
  access: AccessPurpose | null;
}

/** The people routes, the paying accounts and one platform account with its Pro. */
export function peopleRoutes(app: FastifyInstance, db: Db, config: Config) {
  platformAccountRoutes(app, db, config);
  const ctx = peopleContext(db, config);
  registerPersonActions(app, ctx);
  registerPersonErasure(app, ctx);
  registerPeopleSearch(app, ctx);
  registerLearners(app, ctx);
}

/** What the people routes share, built once: the database, the log, the job, the lookups and views. */
function peopleContext(db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);

  /** Asks for a job, records it in the console's log, waits for the portal's outcome. */
  async function job({ req, reply, kind, payload, action, detail, access }: PersonJob) {
    const id = await ask(sql, kind, { ...payload, ...(access ? ticketOf(access) : {}) }, req.staff!);
    await auth.audit(req.staff!.id, action, { ...detail, ...(access ? { access } : {}), job: id }, req.ip);
    const out = answer(await wait(sql, id, WAIT_MS));
    return reply.code(out.status).send(out.body);
  }

  /** A platform account's email, or 404 for anything else (an organisation's account, an unknown id). */
  async function platformAccount(id: string): Promise<{ email: string }> {
    const [a] = await sql<{ email: string }[]>`select email from accounts a where id = ${id} and tenant_id is null`;
    if (!a) throw new AuthError(404, "not_found", "no such platform account");
    return a;
  }

  const personQuery = (where: Fragment) => sql<PersonRow[]>`
    select u.id, u.name, u.email, u.roles, u.external, u.created_at, u.last_sign_in_at, u.erased_at, u.tenant_id, u.account_id,
      coalesce(console_account_has_password(u.account_id), false) as has_password,
      coalesce((select a.totp_enabled_at is not null from accounts a where a.id = u.account_id), false) as two_factor,
      coalesce((select array_agg(i.provider order by i.provider) from user_identities i where i.account_id = u.account_id and i.provider <> 'sso'), '{}') as connected,
      t.slug as org_slug, t.name as org_name
    from users u join tenants t on t.id = u.tenant_id
    where ${where}
    order by u.erased_at nulls first, u.last_sign_in_at desc nulls last, u.name
    limit 50`;
  const view = (p: PersonRow) => ({
    id: p.id,
    name: p.name,
    email: p.email,
    roles: p.roles,
    external: p.external,
    hasPassword: p.hasPassword,
    twoFactor: p.twoFactor,
    connected: p.connected,
    status: p.erasedAt ? "erased" : p.lastSignInAt ? "active" : "invited",
    createdAt: p.createdAt.toISOString(),
    lastSignInAt: iso(p.lastSignInAt),
    organisation: { id: p.tenantId, slug: p.orgSlug, name: p.orgName },
    accountId: p.accountId,
  });

  const learners = (where: Fragment, limit: number) => learnersOf(sql, where, limit);

  /** What an account registered with and where it stands, its second step and its Pro: never payments. */
  async function accountDetail(id: string) {
    const [row] = await accountRows(sql, sql`a.id = ${id}`, 1);
    const [l] = await learners(sql`a.id = ${id}`, 1);
    if (!row || !l) throw new AuthError(404, "not_found", "no such platform account");
    return {
      ...accountView(row),
      twoFactor: l.twoFactor,
      premium: l.premium,
      until: l.until,
      note: l.note,
      source: l.source,
    };
  }

  /** Sets or ends Pro by hand; the log keeps who did it, and with support's ticket. */
  async function setPlan(req: FastifyRequest, id: string, access: AccessPurpose | null) {
    const body = LearnerPlan.parse(req.body);
    // The last day is the person's: it may not lie before their today, in their zone (ADR 0535, stage 2).
    const [today] = body.until
      ? await sql<{ day: string }[]>`select ${accountDaySql(sql, sql`${id}::uuid`)}::text as day`
      : [];
    if (body.until && today && body.until < today.day)
      throw new AuthError(400, "premium_past", "the end date lies in the past");
    if (body.premium) {
      await sql`insert into platform_plans (account_id, until, note, set_by) values (${id}, ${body.until}, ${body.note}, null)
        on conflict (account_id) do update set until = excluded.until, note = excluded.note, set_by = null, set_at = now()`;
    } else await sql`delete from platform_plans where account_id = ${id}`;
    await auth.audit(
      req.staff!.id,
      body.premium ? "premium_set" : "premium_ended",
      { id, until: body.until, note: body.note, ...(access ? { access } : {}) },
      req.ip,
    );
    const [l] = await learners(sql`a.id = ${id}`, 1);
    return { learner: l };
  }

  return { sql, auth, job, platformAccount, personQuery, view, learners, accountDetail, setPlan };
}

/** What the people routes share (peopleContext). */
type PeopleContext = ReturnType<typeof peopleContext>;

/** Each person action on a member, a platform account by support and the same by an administrator. */
function registerPersonActions(app: FastifyInstance, ctx: PeopleContext) {
  const { sql, auth, job, platformAccount } = ctx;
  for (const [path, kind] of Object.entries(PERSON_ACTIONS) as [keyof typeof PERSON_ACTIONS, JobKind][]) {
    // A membership (users.id), as the search shows it.
    app.post<{ Params: { id: string } }>(
      `/api/people/:id/${path}`,
      { preHandler: guard("people", "write") },
      async (req, reply) => {
        const { id } = Id.parse(req.params);
        const access = await accessOf(sql, req.body);
        // A member of an organisation: its instruction and a fresh second step (the portal's ADR 0433).
        const instruction = instructionOf(access, req.body);
        await auth.requireFresh(req.sessionToken);
        // (A platform administrator's account has no membership: the portal's users_learner_records refuses it.)
        const [p] = await sql<
          { tenantId: string; email: string }[]
        >`select tenant_id, email from users where id = ${id}`;
        if (!p) throw new AuthError(404, "not_found", "no such person");
        return job({
          req,
          reply,
          kind,
          payload: { userId: id, instruction },
          action: AUDIT[path],
          detail: { id, tenantId: p.tenantId, email: p.email, instruction },
          access,
        });
      },
    );
    // A platform account (accounts.id, no organisation), by support: only from a ticket it reported (ADR 0022).
    app.post<{ Params: { id: string } }>(
      `/api/learners/:id/${path}`,
      { preHandler: guard("learners.support", "write") },
      async (req, reply) => {
        const { id } = Id.parse(req.params);
        const a = await platformAccount(id);
        const access = await ticketFor(sql, req.body, id);
        return job({
          req,
          reply,
          kind,
          payload: { accountId: id },
          action: AUDIT[path],
          detail: { accountId: id, email: a.email },
          access,
        });
      },
    );
    // The same by an administrator, from Accounts: basic administration, no purpose; the action is logged.
    app.post<{ Params: { id: string } }>(
      `/api/accounts/:id/${path}`,
      { preHandler: guard("accounts", "write") },
      async (req, reply) => {
        const { id } = Id.parse(req.params);
        const a = await platformAccount(id);
        return job({
          req,
          reply,
          kind,
          payload: { accountId: id },
          action: AUDIT[path],
          detail: { accountId: id, email: a.email },
          access: null,
        });
      },
    );
  }
}

/** Taking someone out of an organisation. */
function registerPersonErasure(app: FastifyInstance, ctx: PeopleContext) {
  const { sql, auth, job } = ctx;

  /**
   * Takes someone out of an organisation as its administrators would (GDPR Art. 17): what they made
   * stays, pseudonymised; the account goes when nothing else needs it. Memberships only: free
   * learners delete their own account. Refused for the organisation's last global administrator.
   */
  app.delete<{ Params: { id: string } }>(
    "/api/people/:id",
    { preHandler: guard("people", "write") },
    async (req, reply) => {
      const { id } = Id.parse(req.params);
      const access = await accessOf(sql, req.body);
      const instruction = instructionOf(access, req.body);
      await auth.requireFresh(req.sessionToken);
      const [p] = await sql<
        { tenantId: string; email: string; erasedAt: Date | null }[]
      >`select tenant_id, email, erased_at from users where id = ${id}`;
      if (!p) throw new AuthError(404, "not_found", "no such person");
      if (p.erasedAt) throw new AuthError(409, "already_erased", "this person has been erased already");
      return job({
        req,
        reply,
        kind: "erase_person",
        payload: { userId: id, instruction },
        action: "person_erased",
        detail: { id, tenantId: p.tenantId, email: p.email, instruction },
        access,
      });
    },
  );
}

/** Searching organisations' members. */
function registerPeopleSearch(app: FastifyInstance, ctx: PeopleContext) {
  const { sql, auth, personQuery, view } = ctx;

  /**
   * Search organisations' members by email, name or organisation, across all organisations. The
   * console's log keeps the purpose and whom it found, not the term: it may name someone who isn't on
   * the platform.
   */
  app.get("/api/people", { preHandler: guard("people", "read") }, async (req) => {
    const access = await readAccess(sql, req);
    const q = Term.parse(searchOf(req));
    const rows = await personQuery(
      sql`(u.email ilike ${like(q)} or u.name ilike ${like(q)} or t.name ilike ${like(q)} or t.slug ilike ${like(q)})`,
    );
    await auth.audit(req.staff!.id, "people_searched", { access, found: { people: rows.map((r) => r.id) } }, req.ip);
    // Platform accounts are not in this search any more (ADR 0022): administrators and auditors find
    // them under Accounts, support opens one from the person's ticket.
    return { people: rows.map(view) };
  });
}

// ── The platform's accounts: paying ones for finance, one account from its ticket for support ──

/** The paying accounts for finance, one platform account for support and administrators, Pro by hand. */
function registerLearners(app: FastifyInstance, ctx: PeopleContext) {
  const { sql, auth, platformAccount, learners, accountDetail, setPlan } = ctx;

  /**
   * The paying accounts, for finance (ADR 0022): Pro now, or anything paid. No purpose and no log entry:
   * they are the platform's customers. The free accounts only as figures.
   */
  app.get("/api/learners", { preHandler: guard("learners") }, async (req) => {
    const q = searchTerm(req);
    const paying = sql`(${proActive(sql)} or exists (select 1 from platform_payments p where p.account_id = a.id))`;
    const where = sql`${paying} ${q ? sql`and (a.email ilike ${like(q)} or a.name ilike ${like(q)})` : sql``}`;
    const [c] = await sql<{ paying: number }[]>`
      select count(*)::int as paying from accounts a left join platform_plans pp on pp.account_id = a.id
      where a.tenant_id is null and ${paying}`;
    return { learners: await learners(where, 200), paying: c?.paying ?? 0, figures: await accountFigures(sql) };
  });

  /**
   * One platform account for support, opened from the ticket it reported (ADR 0022): what it registered
   * with, whether it has a second step, and its Pro. The opening is logged with the ticket.
   */
  app.get<{ Params: { id: string } }>("/api/learners/:id", { preHandler: guard("learners.support") }, async (req) => {
    const { id } = Id.parse(req.params);
    await platformAccount(id);
    const access = await readTicketFor(sql, req, id);
    await auth.audit(req.staff!.id, "account_opened_from_ticket", { accountId: id, access }, req.ip);
    return { account: await accountDetail(id) };
  });
  /** The same for an administrator or auditor from Accounts: basic administration, no purpose, no log entry. */
  app.get<{ Params: { id: string } }>("/api/accounts/:id", { preHandler: guard("accounts") }, async (req) => {
    const { id } = Id.parse(req.params);
    await platformAccount(id);
    return { account: await accountDetail(id) };
  });

  /** Pro by hand, by support: from the ticket the account reported (ADR 0022; before, accounting's). */
  app.put<{ Params: { id: string } }>(
    "/api/learners/:id/plan",
    { preHandler: guard("learners.support", "write") },
    async (req) => {
      const { id } = Id.parse(req.params);
      await platformAccount(id);
      return setPlan(req, id, await ticketFor(sql, req.body, id));
    },
  );
  /** The same by an administrator, from Accounts, without a purpose. */
  app.put<{ Params: { id: string } }>(
    "/api/accounts/:id/plan",
    { preHandler: guard("accounts", "write") },
    async (req) => {
      const { id } = Id.parse(req.params);
      await platformAccount(id);
      return setPlan(req, id, null);
    },
  );
}
