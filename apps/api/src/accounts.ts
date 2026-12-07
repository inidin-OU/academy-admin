import type { FastifyInstance, FastifyRequest } from "fastify";
import type postgres from "postgres";
import { z } from "zod";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";
import { noPersonalQuery, searchOf } from "./privacy.js";
import { ticketForAccountRoutes } from "./ticket-for-account.js";
import { proInForceSql } from "./time/person.js";
import { addMonthsLocal } from "./time/calendar.js";
import { now } from "./time/clock.js";
import { operationPeriod } from "./time/operation.js";
import { zoneOf } from "./time/zones.js";

/*
 * The platform's accounts (accounts.tenant_id is null) for those whose task needs them (ADR 0022). The
 * account belongs to the platform: administrators and auditors list and search them with what was given
 * at registration, without a purpose and without a log entry, as a name on a doorbell says who lives
 * there and nothing of what is inside. Operations sees figures only. Accounting sees the paying ones
 * (people.ts, /api/learners); what is done to an account is people.ts's, and logged there.
 * Organisations' members are not listed: the console doesn't see them.
 */

type Fragment = postgres.PendingQuery<postgres.Row[]>;

/** A term matched as typed: %, _ and \ stand for themselves (\ is LIKE's escape). */
export const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * Whether an account has Pro now: a plan set by the team (until 24:00 of its last day in the person's zone), or a
 * running subscription. Aliases: a (accounts), pp (platform_plans).
 */
export const proActive = (sql: Sql) =>
  sql`((pp.account_id is not null and ${proInForceSql(sql, "pp")})
    or exists (select 1 from premium_subscriptions ps where ps.account_id = a.id and ps.status in ('trialing', 'active', 'past_due')))`;

/**
 * Counts only: no names, no ids. The months are the platform's, from midnight on the 1st in its zone (stage 1, ADR 0021
 * addendum Z7), as its other figures; "active" is the last 30 × 24 hours, a rolling window.
 */
export async function accountFigures(sql: Sql, at: Date = now()) {
  const month = operationPeriod("month", at).start;
  const last = addMonthsLocal(zoneOf("operation"), month, -1);
  const [f] = await sql<
    {
      total: number;
      pro: number;
      newThisMonth: number;
      newLastMonth: number;
      active30d: number;
      deletionRequested: number;
    }[]
  >`
    select count(*)::int as total,
      count(*) filter (where ${proActive(sql)})::int as pro,
      count(*) filter (where a.created_at >= ${month})::int as new_this_month,
      count(*) filter (where a.created_at >= ${last} and a.created_at < ${month})::int as new_last_month,
      count(*) filter (where a.last_sign_in_at > now() - interval '30 days')::int as active30d,
      count(*) filter (where a.deletion_requested_at is not null)::int as deletion_requested
    from accounts a left join platform_plans pp on pp.account_id = a.id
    where a.tenant_id is null`;
  if (!f) throw new Error("the figures of the accounts came back empty");
  return { ...f, free: f.total - f.pro };
}

/** A list's search term: the x-academy-search header; refused in the address, which the server's access log keeps. */
export function searchTerm(req: FastifyRequest): string {
  noPersonalQuery(req);
  return z.string().trim().max(200).parse(searchOf(req));
}

export const ACCOUNTS_PAGE = 50;
/** The list's inputs (the MCP tool's too): the term comes as the x-academy-search header, the page in the address. */
export const AccountsQuery = z.object({
  q: z.string().trim().max(200).default("").describe("Part of the email or name; empty lists all."),
  page: z.coerce.number().int().min(1).max(10_000).default(1).describe("The page, 50 accounts each, newest first."),
});
const Page = AccountsQuery.pick({ page: true });

type Row = {
  id: string;
  name: string;
  email: string;
  createdAt: Date;
  emailVerifiedAt: Date | null;
  deletionRequestedAt: Date | null;
  pro: boolean;
};

/** What was given at registration, and where the account stands: nothing else. */
export const accountView = (r: Row) => ({
  accountId: r.id,
  name: r.name,
  email: r.email,
  createdAt: r.createdAt.toISOString(),
  status: r.deletionRequestedAt ? "deletion_requested" : r.emailVerifiedAt ? "confirmed" : "unconfirmed",
  plan: r.pro ? "pro" : "free",
});

/** The registration fields of platform accounts, for the list and for one account. */
export const accountRows = (sql: Sql, where: Fragment, limit: number, offset = 0) => sql<Row[]>`
  select a.id, a.name, a.email, a.created_at, a.email_verified_at, a.deletion_requested_at, ${proActive(sql)} as pro
  from accounts a left join platform_plans pp on pp.account_id = a.id
  where a.tenant_id is null and ${where}
  order by a.created_at desc, a.id
  limit ${limit} offset ${offset}`;

export function platformAccountRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  ticketForAccountRoutes(app, db, config);

  /** Every platform account, newest first, or those whose email or name holds the term. No purpose, no log entry. */
  app.get("/api/accounts", { preHandler: guard("accounts") }, async (req) => {
    const q = searchTerm(req);
    const { page } = Page.parse(req.query);
    const where = q ? sql`(a.email ilike ${like(q)} or a.name ilike ${like(q)})` : sql`true`;
    const [c] = await sql<
      { n: number }[]
    >`select count(*)::int as n from accounts a where a.tenant_id is null and ${where}`;
    const rows = await accountRows(sql, where, ACCOUNTS_PAGE, (page - 1) * ACCOUNTS_PAGE);
    return { accounts: rows.map(accountView), total: c?.n ?? 0, page, pageSize: ACCOUNTS_PAGE };
  });

  /** How many accounts the platform has: for operations, without anyone's data. */
  app.get("/api/accounts/stats", { preHandler: guard("accounts.stats") }, async () => ({
    figures: await accountFigures(sql),
  }));
}
