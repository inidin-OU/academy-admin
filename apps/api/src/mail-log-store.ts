/**
 * The mail log's queries (migration 0055, ADR 0050): the lines of a period with their filters, newest first, and the
 * counts per day by result. The table is the console's own in `platform`, so its own role reads it; the organisations'
 * names come from the portal's tables through the core role, where the portal is there.
 */
import type { Db, Sql } from "./db.js";
import { localDaySql } from "./time/sql.js";
import { platformTimeZone } from "./time/platform-zone.js";
import { missingTableIgnored } from "./ignored.js";

/** The applications that send mail and log it. */
export const MAIL_APPS = ["portal", "console", "site"] as const;
/** What came of a message: sent, deferred (a passing failure) or failed (refused). */
export const MAIL_RESULTS = ["sent", "deferred", "failed"] as const;

/** The filters of the list and of the counts: all but the period optional. */
export interface MailFilter {
  days: number;
  app?: (typeof MAIL_APPS)[number] | undefined;
  kind?: string | undefined;
  result?: (typeof MAIL_RESULTS)[number] | undefined;
  domain?: string | undefined;
  tenant?: string | undefined;
}

/** One line of the log as the page shows it (the organisation's name only for admins). */
export interface MailLine {
  id: string;
  at: string;
  app: string;
  kind: string;
  domain: string | null;
  tenant: { id: string; name?: string | null } | null;
  route: string;
  result: string;
  code: string | null;
  error: string | null;
  messageHash: string | null;
}

/** The counts of one day by result. */
export interface MailDay {
  day: string;
  sent: number;
  deferred: number;
  failed: number;
}

/** The conditions of a filter, joined with `and`. */
function whereOf(sql: Sql, f: MailFilter, before?: string) {
  return [
    sql`l.at >= now() - make_interval(days => ${f.days})`,
    f.app ? sql`l.app = ${f.app}` : sql`true`,
    f.kind ? sql`l.kind = ${f.kind}` : sql`true`,
    f.result ? sql`l.result = ${f.result}` : sql`true`,
    // A domain and its subdomains: example.com finds mail.example.com too.
    f.domain ? sql`(l.domain = ${f.domain} or l.domain like ${`%.${f.domain}`})` : sql`true`,
    f.tenant ? sql`l.tenant_id = ${f.tenant}` : sql`true`,
    before ? sql`l.id < ${before}::bigint` : sql`true`,
  ].reduce((a, b) => sql`${a} and ${b}`);
}

/** The organisations' names, from the portal's table; none where there is no portal yet. */
async function tenantNames(core: Sql, ids: readonly string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = await core<
    { id: string; name: string }[]
  >`select id, name from tenants where id = any(${ids}::uuid[])`.catch(
    missingTableIgnored("mail-log.tenant-names", "organisations whose names can't be read show without them", []),
  );
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** The lines of the period, newest first, a page at a time; with the kinds of the period to choose from. */
export async function listMail(db: Db, f: MailFilter & { before?: string | undefined; limit: number }, names: boolean) {
  const sql = db.admin;
  const rows = await sql<(Omit<MailLine, "at" | "tenant"> & { at: Date; tenantId: string | null })[]>`
    select l.id::text, l.at, l.app, l.kind, l.domain, l.tenant_id, l.route, l.result, l.code, l.error, l.message_hash
    from platform.mail_log l where ${whereOf(sql, f, f.before)}
    order by l.id desc limit ${f.limit + 1}`;
  const [facets] = await sql<{ kinds: string[] }[]>`
    select coalesce(array_agg(distinct kind order by kind), '{}') as kinds
    from platform.mail_log where at >= now() - make_interval(days => ${f.days})`;
  const page = rows.slice(0, f.limit);
  const ids = [...new Set(page.flatMap((r) => (r.tenantId ? [r.tenantId] : [])))];
  const named = names ? await tenantNames(db.core, ids) : new Map<string, string>();
  const lines = page.map(({ tenantId, ...r }): MailLine => ({
    ...r,
    at: r.at.toISOString(),
    tenant: tenantId ? { id: tenantId, ...(names ? { name: named.get(tenantId) ?? null } : {}) } : null,
  }));
  return {
    lines,
    kinds: facets?.kinds ?? [],
    next: rows.length > f.limit ? (lines.at(-1)?.id ?? null) : null,
  };
}

/** The counts per day of the period by result, the platform's days, oldest first; days without mail left out. */
export async function mailDays(sql: Sql, f: MailFilter): Promise<MailDay[]> {
  // zone: operation – the platform's own log, counted by the platform's days
  const day = localDaySql(sql, "l.at", platformTimeZone());
  const rows = await sql<{ day: string; sent: number; deferred: number; failed: number }[]>`
    select ${day}::text as day, count(*) filter (where l.result = 'sent')::int as sent,
      count(*) filter (where l.result = 'deferred')::int as deferred,
      count(*) filter (where l.result = 'failed')::int as failed
    from platform.mail_log l where ${whereOf(sql, f)}
    group by 1 order by 1`;
  return rows.map((r) => ({ day: r.day, sent: r.sent, deferred: r.deferred, failed: r.failed }));
}
