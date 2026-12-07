import { purposeReady, type AccessPurpose } from "@/components/access-purpose";
import { fromInput } from "./dates";

/**
 * Content moderation (the API's moderation.ts, the portal's ADR 0332): the notices' words, which
 * decisions fit a kind, and reading an item's id out of a portal link pasted from an email.
 */
export const NOTICE_KINDS = [
  "course",
  "lesson",
  "course_file",
  "video",
  "presentation",
  "creative_artifact",
  "mentoring_file",
  "trainer_profile",
  "mentor_profile",
  "message",
  "organisation",
  "community_post",
  "other",
] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];
export const ILLEGAL_CATEGORIES = [
  "illegal_hate_violence",
  "illegal_intellectual_property",
  "illegal_privacy",
  "illegal_child_safety",
  "illegal_scam_fraud",
  "illegal_terrorism",
  "illegal_non_consensual_image",
  "illegal_other",
] as const;
export const TERMS_CATEGORIES = [
  "terms_harassment",
  "terms_spam",
  "terms_inappropriate",
  "terms_misleading",
  "terms_other",
] as const;
export const categoriesOf = (ground: "illegal" | "terms") =>
  ground === "illegal" ? ILLEGAL_CATEGORIES : TERMS_CATEGORIES;
export const NOTICE_DECISIONS = [
  "removed",
  "restricted",
  "account_restricted",
  "account_suspended",
  "no_action",
] as const;
export type NoticeDecision = (typeof NOTICE_DECISIONS)[number];
export const NOTICE_LOCALES = ["en", "de", "fr", "es", "it", "et"] as const;
export const NOTICE_QUEUES = ["platform", "illegal", "organisations", "decided", "statements"] as const;
export type NoticeQueue = (typeof NOTICE_QUEUES)[number];

/** A measure on an account has an end; the others are done once. */
export const onAccount = (d: NoticeDecision) => d === "account_restricted" || d === "account_suspended";

/**
 * The item's id in a portal link (https://…/courses/<id>, /learn/<course>/<lesson>): the last id in
 * its path, since a lesson's address names its course first; null when there is none.
 */
export function idInLink(link: string): string | null {
  const path = link.split(/[?#]/)[0] ?? "";
  const ids = path.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi);
  return ids ? ids[ids.length - 1]!.toLowerCase() : null;
}

/** A date and time from the form (datetime-local), read in the viewer's zone, as an ISO time, or null. */
export const isoOf = (local: string) => fromInput(local);

export interface NoticeSummary {
  id: string;
  ref: number;
  source: "portal" | "email";
  kind: NoticeKind;
  ground: "illegal" | "terms";
  category: string;
  handler: "organisation" | "platform";
  status: "open" | "decided";
  decision: NoticeDecision | null;
  receivedAt: string;
  escalatedAt: string | null;
  decidedAt: string | null;
  dueAt: string | null;
  receiptSent: boolean;
  reporterTold: boolean | null;
  organisation: { id: string; name: string } | null;
}
export interface Statement {
  id: string;
  ref: number;
  action: string;
  decidedBy: string;
  operator: string | null;
  itemKind: string | null;
  itemId: string | null;
  itemLabel: string;
  facts: string;
  ground: string;
  rule: string;
  until: string | null;
  noticeRef: number | null;
  automatedDetection: boolean;
  automatedDecision: boolean;
  organisation: { id: string; name: string } | null;
  createdAt: string;
  sentAt: string | null;
  sendAttempts: number;
  undeliverable: boolean;
}
export interface StatementSummary {
  id: string;
  ref: number;
  action: string;
  decidedBy: string;
  itemKind: string | null;
  ground: string;
  rule: string;
  noticeRef: number | null;
  automated: boolean;
  organisation: { id: string; name: string } | null;
  createdAt: string;
  sentAt: string | null;
  sendAttempts: number;
  undeliverable: boolean;
}
export interface Measure {
  id: string;
  kind: "restricted" | "suspended";
  facts: string;
  ground: string;
  rule: string;
  until: string | null;
  noticeRef: number | null;
  operator: string;
  createdAt: string;
  liftedAt: string | null;
  liftedBy: string | null;
  liftNote: string | null;
  inForce: boolean;
}
export interface NoticeDetail extends NoticeSummary {
  reporter: { accountId: string | null; name: string; email: string | null; locale: string | null };
  enteredBy: string | null;
  item: { kind: NoticeKind; id: string | null; label: string; link: string | null; excerpt: string | null };
  affected: { accountId: string | null; userId: string | null; name: string; email: string | null } | null;
  explanation: string;
  decisions: {
    decidedBy: string;
    operator: string | null;
    actorName: string | null;
    decision: NoticeDecision;
    facts: string;
    ground: string | null;
    rule: string;
    automated: boolean;
    createdAt: string;
    statementId: string | null;
  }[];
  statements: Statement[];
  measuresInForce: Measure[];
  allowed: NoticeDecision[];
}

/** Where a statement's mail stands. */
export const mailState = (s: { sentAt: string | null; undeliverable: boolean; sendAttempts: number }) =>
  s.sentAt ? "sent" : s.undeliverable ? "undeliverable" : s.sendAttempts > 0 ? "retrying" : "pending";

/** The purpose for opening a notice: the bar's when stated, else the legal duty with the notice's number as the note. */
export function purposeFor(bar: AccessPurpose, ref: number): AccessPurpose {
  if (purposeReady(bar)) return bar;
  const ticket = /^\d{1,10}$/.test(bar.ticket.trim()) ? bar.ticket.trim() : "";
  return {
    accessPurpose: bar.accessPurpose && bar.accessPurpose !== "other" ? bar.accessPurpose : "legal_duty",
    accessNote: `Notice #${ref}`,
    ticket,
  };
}
