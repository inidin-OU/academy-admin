/** Content moderation's vocabulary and forms, as the portal's contracts have them, and the organisation's deadline. */
import { z } from "zod";
import type { Sql } from "../db.js";
import { AccessFields } from "../privacy.js";

/** As the portal's contracts (packages/contracts/src/notices.ts). */
export const NOTICE_ITEM_KINDS = [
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
] as const;
/** What a notice can be about: the content kinds, or something else the reporter describes. */
export const NOTICE_ENTERED_KINDS = [...NOTICE_ITEM_KINDS, "other"] as const;
/** One of the kinds a notice can be about. */
export type NoticeKind = (typeof NOTICE_ENTERED_KINDS)[number];
/** Why the reporter thinks the content must go: against the law, or against the terms. */
export const NOTICE_GROUNDS = ["illegal", "terms"] as const;
/** The categories of a notice of illegal content. */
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
/** The categories of a notice of content against the terms. */
export const TERMS_CATEGORIES = [
  "terms_harassment",
  "terms_spam",
  "terms_inappropriate",
  "terms_misleading",
  "terms_other",
] as const;
/** Every category a notice can have. */
export const NOTICE_CATEGORIES = [...ILLEGAL_CATEGORIES, ...TERMS_CATEGORIES] as const;
/** What can be decided on a notice. */
export const NOTICE_DECISIONS = [
  "removed",
  "restricted",
  "account_restricted",
  "account_suspended",
  "no_action",
] as const;
/** One of the decisions on a notice. */
export type NoticeDecision = (typeof NOTICE_DECISIONS)[number];
/** What a decision rests on: the law, or the terms. */
export const DECISION_GROUNDS = ["law", "terms"] as const;
/** The languages the portal writes to a reporter in. */
export const NOTICE_LOCALES = ["en", "de", "fr", "es", "it", "et"] as const;
/** Which decisions fit a kind (the portal's DECISIONS_FOR). */
export const DECISIONS_FOR: Record<NoticeKind, readonly NoticeDecision[]> = {
  course: ["removed", "restricted", "account_restricted", "account_suspended", "no_action"],
  lesson: ["removed", "account_restricted", "account_suspended", "no_action"],
  course_file: ["removed", "account_restricted", "account_suspended", "no_action"],
  video: ["removed", "account_restricted", "account_suspended", "no_action"],
  presentation: ["removed", "account_restricted", "account_suspended", "no_action"],
  creative_artifact: ["removed", "restricted", "account_restricted", "account_suspended", "no_action"],
  mentoring_file: ["removed", "account_restricted", "account_suspended", "no_action"],
  trainer_profile: ["restricted", "account_restricted", "account_suspended", "no_action"],
  mentor_profile: ["restricted", "account_restricted", "account_suspended", "no_action"],
  message: ["account_restricted", "account_suspended", "no_action"],
  organisation: ["restricted", "no_action"],
  community_post: ["removed", "restricted", "account_restricted", "account_suspended", "no_action"],
  other: ["no_action"],
};
/** Whether a category belongs to the ground the reporter gave. */
export const categoryFits = (ground: string, category: string) =>
  ground === "illegal"
    ? (ILLEGAL_CATEGORIES as readonly string[]).includes(category)
    : (TERMS_CATEGORIES as readonly string[]).includes(category);

/**
 * The days an organisation has to decide a notice before the platform's team takes it over: the
 * platform's setting 'contentNoticeOrganisationDays', which the portal reads live. Migration 0020 seeds it
 * (`on conflict do nothing`); the portal writes nothing. This is the value the portal falls back to
 * (its CONTENT_NOTICE_ORGANISATION_DAYS, 7) while the key is missing.
 */
export const ORGANISATION_DAYS = 7;
/** The platform setting's key for the organisation's days. */
export const NOTICE_DAYS_KEY = "contentNoticeOrganisationDays";
/** As the portal takes a stored value: a whole number of days from 1 to 60, else its fallback. */
export const NoticeDays = z.int().min(1).max(60);
/** The organisation's days as the portal reads them now: the stored setting, else its fallback. */
export async function organisationDays(sql: Sql): Promise<number> {
  const [row] = await sql<{ value: unknown }[]>`select value from platform_settings where key = ${NOTICE_DAYS_KEY}`;
  const days = NoticeDays.safeParse(row?.value);
  return days.success ? days.data : ORGANISATION_DAYS;
}
/** The form that changes the organisation's days. */
export const SaveNoticeDays = z.object({ days: NoticeDays });
/** The lists of the moderation page. */
export const NOTICE_QUEUES = ["platform", "illegal", "organisations", "decided"] as const;

/** A notice that came by email, as the team enters it (the portal's job content_notice_enter). */
export const EnterNotice = z.object({
  reporterName: z.string().trim().max(200).default(""),
  reporterEmail: z
    .email()
    .max(320)
    .transform((s) => s.toLowerCase()),
  reporterLocale: z.enum(NOTICE_LOCALES).nullable().default(null),
  kind: z.enum(NOTICE_ENTERED_KINDS),
  itemId: z.uuid().nullable().default(null),
  link: z.string().trim().max(2000).nullable().default(null),
  label: z.string().trim().max(300).default(""),
  ground: z.enum(NOTICE_GROUNDS),
  category: z.enum(NOTICE_CATEGORIES),
  explanation: z.string().trim().min(10).max(5000),
  goodFaith: z.literal(true),
  receivedAt: z.iso.datetime({ offset: true }),
  ...AccessFields,
});
/** The platform's decision on a notice (the portal's job content_notice_decide). */
export const DecideNotice = z.object({
  decision: z.enum(NOTICE_DECISIONS),
  facts: z.string().trim().min(10).max(3000),
  ground: z.enum(DECISION_GROUNDS).nullable().default(null),
  rule: z.string().trim().max(500).default(""),
  automated: z.boolean().default(false),
  until: z.iso.datetime({ offset: true }).nullable().default(null),
  ...AccessFields,
});
/** A measure on an account outside a notice (the portal's job account_moderation). */
export const ModerateAccount = z.object({
  kind: z.enum(["restricted", "suspended"]),
  facts: z.string().trim().min(10).max(3000),
  ground: z.enum(DECISION_GROUNDS),
  rule: z.string().trim().min(3).max(500),
  until: z.iso.datetime({ offset: true }).nullable().default(null),
  ...AccessFields,
});
/** Lifting a measure on an account: a note why, and the purpose of the access. */
export const LiftModeration = z.object({ note: z.string().trim().min(5).max(2000), ...AccessFields });
/** Which of the moderation page's lists to show. */
export const NoticeQuery = z.object({ queue: z.enum(NOTICE_QUEUES).default("platform") });
