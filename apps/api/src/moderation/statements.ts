/** Statements of reasons and the measures on an account, as the portal keeps them, and their views. */
import type { Sql } from "../db.js";
import { iso } from "./common.js";

/** A statement of reasons as the portal stores it. */
export interface StatementRow {
  id: string;
  ref: string;
  accountId: string | null;
  userId: string | null;
  tenantId: string | null;
  organisation: string | null;
  decidedBy: string;
  operator: string | null;
  action: string;
  itemKind: string | null;
  itemId: string | null;
  itemLabel: string;
  facts: string;
  ground: string;
  rule: string;
  until: Date | null;
  noticeId: string | null;
  noticeRef: string | null;
  automatedDetection: boolean;
  automatedDecision: boolean;
  createdAt: Date;
  sentAt: Date | null;
  sendAttempts: number;
  undeliverable: boolean;
}
/** The statements of reasons with their organisation and notice, for a where clause to follow. */
export const STATEMENTS = (sql: Sql) => sql`
  select s.id, s.ref, s.account_id, s.user_id, s.tenant_id, t.name as organisation, s.decided_by, s.operator, s.action, s.item_kind, s.item_id, s.item_label,
    s.facts, s.ground, s.rule, s.until, s.notice_id, n.ref as notice_ref, s.automated_detection, s.automated_decision, s.created_at, s.sent_at, s.send_attempts, s.undeliverable
  from statements_of_reasons s left join tenants t on t.id = s.tenant_id left join content_notices n on n.id = s.notice_id`;
/** A statement in full: for a notice's or a person's view (with a purpose). */
export const statementView = (s: StatementRow) => ({
  id: s.id,
  ref: Number(s.ref),
  action: s.action,
  decidedBy: s.decidedBy,
  operator: s.operator,
  itemKind: s.itemKind,
  itemId: s.itemId,
  itemLabel: s.itemLabel,
  facts: s.facts,
  ground: s.ground,
  rule: s.rule,
  until: iso(s.until),
  noticeRef: s.noticeRef ? Number(s.noticeRef) : null,
  automatedDetection: s.automatedDetection,
  automatedDecision: s.automatedDecision,
  organisation: s.tenantId ? { id: s.tenantId, name: s.organisation ?? "" } : null,
  createdAt: iso(s.createdAt)!,
  sentAt: iso(s.sentAt),
  sendAttempts: s.sendAttempts,
  undeliverable: s.undeliverable,
});
/** A statement in the list: what, by whom, where it stands; no names, facts or labels. */
export const statementSummary = (s: StatementRow) => ({
  id: s.id,
  ref: Number(s.ref),
  action: s.action,
  decidedBy: s.decidedBy,
  itemKind: s.itemKind,
  ground: s.ground,
  rule: s.rule,
  noticeRef: s.noticeRef ? Number(s.noticeRef) : null,
  automated: s.automatedDetection || s.automatedDecision,
  organisation: s.tenantId ? { id: s.tenantId, name: s.organisation ?? "" } : null,
  createdAt: iso(s.createdAt)!,
  sentAt: iso(s.sentAt),
  sendAttempts: s.sendAttempts,
  undeliverable: s.undeliverable,
});

/** A measure on an account as the portal stores it. */
export interface MeasureRow {
  id: string;
  kind: "restricted" | "suspended";
  facts: string;
  ground: string;
  rule: string;
  until: Date | null;
  noticeRef: string | null;
  operator: string;
  createdAt: Date;
  liftedAt: Date | null;
  liftedBy: string | null;
  liftNote: string | null;
}
/** A measure on an account in full, and whether it is in force now. */
export const measureView = (m: MeasureRow) => ({
  id: m.id,
  kind: m.kind,
  facts: m.facts,
  ground: m.ground,
  rule: m.rule,
  until: iso(m.until),
  noticeRef: m.noticeRef ? Number(m.noticeRef) : null,
  operator: m.operator,
  createdAt: iso(m.createdAt)!,
  liftedAt: iso(m.liftedAt),
  liftedBy: m.liftedBy,
  liftNote: m.liftNote,
  // In force: not lifted and not run out.
  inForce: !m.liftedAt && (!m.until || new Date(m.until).getTime() > Date.now()),
});
/** The latest measures on an account, with the notice they came from. */
export const measuresOf = (sql: Sql, accountId: string) => sql<MeasureRow[]>`
  select m.id, m.kind, m.facts, m.ground, m.rule, m.until, n.ref as notice_ref, m.operator, m.created_at, m.lifted_at, m.lifted_by, m.lift_note
  from account_moderation m left join content_notices n on n.id = m.notice_id where m.account_id = ${accountId} order by m.created_at desc limit 50`;
