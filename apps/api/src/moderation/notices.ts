/** The notices about content: the moderation page's lists with their counts, and one notice in full. */
import { AuthError } from "../auth.js";
import type { Sql } from "../db.js";
import { iso } from "./common.js";
import { DECISIONS_FOR, NOTICE_QUEUES, type NoticeDecision, type NoticeKind, organisationDays } from "./schemas.js";
import { measuresOf, measureView, STATEMENTS, type StatementRow, statementView } from "./statements.js";

/** A notice as the portal stores it, with its organisation's name. */
export interface NoticeRow {
  id: string;
  ref: string;
  source: "portal" | "email";
  itemKind: NoticeKind;
  ground: string;
  category: string;
  handler: "organisation" | "platform";
  status: "open" | "decided";
  decision: NoticeDecision | null;
  receivedAt: Date;
  escalatedAt: Date | null;
  decidedAt: Date | null;
  receiptSentAt: Date | null;
  reporterToldAt: Date | null;
  tenantId: string | null;
  organisation: string | null;
}

/** A notice in a list: no names, emails, labels or texts. */
export const listView = (r: NoticeRow, days: number) => ({
  id: r.id,
  ref: Number(r.ref),
  source: r.source,
  kind: r.itemKind,
  ground: r.ground,
  category: r.category,
  handler: r.handler,
  status: r.status,
  decision: r.decision,
  receivedAt: iso(r.receivedAt)!,
  escalatedAt: iso(r.escalatedAt),
  decidedAt: iso(r.decidedAt),
  // When the organisation's time runs out, by the platform's setting the portal escalates by.
  dueAt:
    r.handler === "organisation" && r.status === "open"
      ? new Date(new Date(r.receivedAt).getTime() + days * 86_400_000).toISOString()
      : null,
  receiptSent: !!r.receiptSentAt,
  reporterTold: r.status === "decided" ? !!r.reporterToldAt : null,
  organisation: r.tenantId ? { id: r.tenantId, name: r.organisation ?? "" } : null,
});

/** The notices with their organisation, for a where clause to follow. */
export const LIST = (sql: Sql) => sql`
  select n.id, n.ref, n.source, n.item_kind, n.ground, n.category, n.handler, n.status, n.decision, n.received_at, n.escalated_at, n.decided_at,
    n.receipt_sent_at, n.reporter_told_at, n.tenant_id, t.name as organisation
  from content_notices n left join tenants t on t.id = n.tenant_id`;

/** One of the moderation page's lists, the counts of all of them and the organisation's days. */
export async function listNotices(sql: Sql, queue: (typeof NOTICE_QUEUES)[number]) {
  const where =
    queue === "platform"
      ? sql`n.status = 'open' and n.handler = 'platform'`
      : // Notices of illegal content stay in view while an organisation decides them; the platform may decide again.
        queue === "illegal"
        ? sql`n.ground = 'illegal' and n.handler = 'organisation'`
        : queue === "organisations"
          ? sql`n.status = 'open' and n.handler = 'organisation'`
          : sql`n.status = 'decided'`;
  const order = queue === "decided" ? sql`n.decided_at desc` : sql`n.received_at`;
  const rows = await sql<NoticeRow[]>`${LIST(sql)} where ${where} order by ${order} limit 200`;
  const [c] = await sql<{ platform: number; illegal: number; organisations: number; decided: number }[]>`
    select count(*) filter (where status = 'open' and handler = 'platform')::int as platform,
      count(*) filter (where ground = 'illegal' and handler = 'organisation' and status = 'open')::int as illegal,
      count(*) filter (where status = 'open' and handler = 'organisation')::int as organisations,
      count(*) filter (where status = 'decided')::int as decided
    from content_notices`;
  const days = await organisationDays(sql);
  return { queue, notices: rows.map((r) => listView(r, days)), counts: c!, organisationDays: days };
}
/** A notice in full: reporter, item, person concerned, decisions, statements and measures in force. */
export async function noticeView(sql: Sql, id: string) {
  const [n] = await sql<
    (NoticeRow & {
      reporterAccountId: string | null;
      reporterName: string;
      reporterEmail: string | null;
      reporterLocale: string | null;
      itemId: string | null;
      itemLabel: string;
      itemLink: string | null;
      itemExcerpt: string | null;
      affectedAccountId: string | null;
      affectedUserId: string | null;
      explanation: string;
      enteredBy: string | null;
      accountName: string | null;
      accountEmail: string | null;
      affectedName: string | null;
      affectedEmail: string | null;
      affectedUserName: string | null;
      affectedUserEmail: string | null;
    })[]
  >`
    select n.id, n.ref, n.source, n.item_kind, n.ground, n.category, n.handler, n.status, n.decision, n.received_at, n.escalated_at, n.decided_at,
      n.receipt_sent_at, n.reporter_told_at, n.tenant_id, t.name as organisation, n.reporter_account_id, n.reporter_name, n.reporter_email, n.reporter_locale,
      n.item_id, n.item_label, n.item_link, n.item_excerpt, n.affected_account_id, n.affected_user_id, n.explanation, n.entered_by,
      ra.name as account_name, ra.email as account_email, aa.name as affected_name, aa.email as affected_email, au.name as affected_user_name, au.email as affected_user_email
    from content_notices n left join tenants t on t.id = n.tenant_id left join accounts ra on ra.id = n.reporter_account_id
      left join accounts aa on aa.id = n.affected_account_id left join users au on au.id = n.affected_user_id
    where n.id = ${id}`;
  if (!n) throw new AuthError(404, "not_found", "no such notice");
  const decisions = await sql<
    {
      decidedBy: string;
      operator: string | null;
      actorName: string | null;
      decision: NoticeDecision;
      facts: string;
      ground: string | null;
      rule: string;
      automated: boolean;
      createdAt: Date;
      statementId: string | null;
    }[]
  >`
    select d.decided_by, d.operator, coalesce(u.name, a.name) as actor_name, d.decision, d.facts, d.ground, d.rule, d.automated, d.created_at, d.statement_id
    from content_notice_decisions d left join users u on u.id = d.actor_user_id left join accounts a on a.id = d.actor_account_id
    where d.notice_id = ${id} order by d.created_at`;
  const statements = await sql<StatementRow[]>`${STATEMENTS(sql)} where s.notice_id = ${id} order by s.created_at`;
  const measures = n.affectedAccountId
    ? (await measuresOf(sql, n.affectedAccountId)).map(measureView).filter((m) => m.inForce)
    : [];
  return {
    notice: {
      ...listView(n, await organisationDays(sql)),
      reporter: {
        // Who reported it: as the account is now (from the portal), or as the email gave them.
        accountId: n.reporterAccountId,
        name: n.accountName ?? n.reporterName,
        email: n.accountEmail ?? n.reporterEmail,
        locale: n.reporterLocale,
      },
      enteredBy: n.enteredBy,
      item: { kind: n.itemKind, id: n.itemId, label: n.itemLabel, link: n.itemLink, excerpt: n.itemExcerpt },
      affected:
        n.affectedAccountId || n.affectedUserId
          ? {
              accountId: n.affectedAccountId,
              userId: n.affectedUserId,
              name: n.affectedName ?? n.affectedUserName ?? "",
              email: n.affectedEmail ?? n.affectedUserEmail ?? null,
            }
          : null,
      explanation: n.explanation,
      decisions: decisions.map((d) => ({ ...d, createdAt: iso(d.createdAt)! })),
      statements: statements.map(statementView),
      measuresInForce: measures,
      // The platform decides any notice, also again; what fits the kind.
      allowed: DECISIONS_FOR[n.itemKind] ?? ["no_action"],
    },
  };
}
