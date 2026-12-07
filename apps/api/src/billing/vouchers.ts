/** Vouchers' codes and rows: how redemptions are counted and how a voucher is shown. */
import { randomInt } from "node:crypto";
import type { Sql } from "../db.js";
import { iso } from "./context.js";

// ── Vouchers (the portal's payments/platform-vouchers.ts) ──────────────────

/** Letters and digits that can't be mistaken for each other when read out or typed. */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** A new voucher code of eight such letters and digits. */
export const makeVoucherCode = () => Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

/** Redemptions that count, as the portal counts them: entered later, or with a checkout paid, running or under an hour old. */
export const countedSql = (sql: Sql) => sql`(r.way = 'later' or case r.kind
  when 'premium' then exists (select 1 from premium_subscriptions t where t.id = r.target_id and (t.status not in ('pending', 'expired') or t.created_at > now() - interval '1 hour'))
  when 'organisation_plan' then exists (select 1 from organisation_subscriptions t where t.id = r.target_id and (t.status not in ('pending', 'expired') or t.created_at > now() - interval '1 hour'))
  when 'course_request' then exists (select 1 from console_course_orders() t where t.id = r.target_id and (t.status not in ('pending', 'expired', 'failed') or t.created_at > now() - interval '1 hour'))
  when 'points' then true
  end)`;

/** A voucher's row with its redemptions counted and its learner's and organisation's names. */
export interface VoucherRow {
  id: string;
  code: string;
  percentOff: number | null;
  amountOffCents: number | null;
  currency: string | null;
  appliesTo: string;
  accountId: string | null;
  tenantId: string | null;
  duration: "once" | "months";
  durationMonths: number | null;
  validUntil: Date | null;
  maxRedemptions: number | null;
  note: string;
  createdAt: Date;
  revokedAt: Date | null;
  /** Missing on a portal before its migration 0470. */
  points?: number | null;
  pointsDays?: number | null;
  redeemed: number;
  learnerName: string | null;
  learnerEmail: string | null;
  orgName: string | null;
  orgSlug: string | null;
}
/** A voucher as the routes answer it, with whether it can still be redeemed. */
export const voucherView = (v: VoucherRow) => ({
  id: v.id,
  code: v.code,
  percentOff: v.percentOff,
  amountOffCents: v.amountOffCents,
  currency: v.currency,
  appliesTo: v.appliesTo,
  learner: v.accountId ? { id: v.accountId, name: v.learnerName ?? "", email: v.learnerEmail ?? "" } : null,
  organisation: v.tenantId ? { id: v.tenantId, name: v.orgName ?? "", slug: v.orgSlug ?? "" } : null,
  duration: v.duration,
  durationMonths: v.durationMonths,
  validUntil: iso(v.validUntil),
  maxRedemptions: v.maxRedemptions,
  points: v.points ?? null,
  pointsDays: v.pointsDays ?? null,
  redeemed: v.redeemed,
  note: v.note,
  createdAt: v.createdAt.toISOString(),
  revokedAt: iso(v.revokedAt),
  active:
    !v.revokedAt &&
    (!v.validUntil || v.validUntil.getTime() > Date.now()) &&
    (v.maxRedemptions === null || v.redeemed < v.maxRedemptions),
});
