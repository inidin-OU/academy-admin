/**
 * What the billing routes accept and the portal's contracts behind them: plans, costs, Pro's
 * settings, the add-on catalogue and vouchers. Their own part, as several routes and modules read them.
 */
import { z } from "zod";
import { COURSE_FEATURES, SaveCourseFeature } from "../course-points.js";

// ── The portal's contracts (pricing.ts, premium.ts, platform-finance.ts) ──

/** The plans an organisation can be on, in the order the price list shows them. */
export const PRICING_PLANS = ["free", "pro", "business", "enterprise"] as const;
/** One of the plans. */
export type PlanKey = (typeof PRICING_PLANS)[number];
const count = z.int().min(0).max(100_000_000);
/** What a plan allows an organisation: knowledge, files, delivery, live hours, rooms and the lab. */
export const PlanQuotas = z.object({
  knowledgeSources: count,
  knowledgeDocuments: count,
  knowledgeMb: count,
  knowledgePages: count,
  mediaGb: count,
  deliveryGb: count,
  liveHours: count,
  liveRoomSize: count,
  creativeRooms: count,
  labPlaces: count,
  labStorageGb: count,
  /** Courses the course factory makes for an organisation in a calendar month (the portal's ADR 0413); left out: no limit. */
  factoryRuns: count.optional(),
});
/** Functions a plan includes (the portal's ADR 0370, its pricing_plans.features since migration 0413). */
export const PLAN_FEATURES = ["own_mascot"] as const;
const PricingPlanInput = z.object({
  monthlyCents: count,
  yearlyCents: count.nullable(),
  learners: count,
  extraLearnersCents: count.nullable(),
  supportMinutes: count,
  baseShareCents: count,
  quotas: PlanQuotas,
  published: z.boolean(),
  /** Left out: unchanged (and a portal without features keeps working). */
  features: z.array(z.enum(PLAN_FEATURES)).max(PLAN_FEATURES.length).optional(),
});
const eur = z.number().min(0).max(1_000_000);
/** The cost assumptions the price list is worked out from (the portal's pricing_costs). */
export const PricingCosts = z.object({
  aiInputPerMillion: eur,
  aiOutputPerMillion: eur,
  requestInputTokens: count,
  requestOutputTokens: count,
  companionRequestsPerLearner: eur,
  learnerRequestsHeavy: eur,
  deeplPerMillionChars: eur,
  charsPerTranslation: count,
  translationsPerLearner: eur,
  // What the course factory pays per million characters for a translation's sense check and for a
  // language course's explanations written anew (the portal's kits/translate.ts, migration 0467):
  // the one price source of portal and console. Left out on saving: unchanged.
  translationCheckPerMillionChars: eur.optional(),
  languageAdaptPerMillionChars: eur.optional(),
  serverBase: eur,
  storagePerGb: eur,
  deliveryPerGb: eur,
  livePerHour: eur,
  knowledgePerPage: eur,
  supportPerHour: eur,
  paymentPercent: z.number().min(0).max(100),
  paymentFixed: eur,
  vatPercent: z.number().min(0).max(100),
  proFeaturesPerLearner: eur,
  proSupportPerLearner: eur,
  buffer: z.number().min(0).max(20),
  targetMargin: z.number().min(0).max(100),
});
const LearnerPricing = z.object({
  aiDailyRequests: z.int().min(0).max(10000),
  aiDailyBudgetEur: z.number().min(0).max(100000),
  monthCents: z.int().min(0).max(100000),
  yearCents: z.int().min(0).max(1000000).nullable(),
  trialDays: z.int().min(0).max(60),
  voiceMinutesFree: z.int().min(0).max(600).optional(),
  voiceMinutesPro: z.int().min(0).max(600).optional(),
});
const CourseSizePrice = z.object({ cents: z.int().min(0).max(100000), points: z.int().min(0).max(1000) });
/** The prices of courses on request by size, their points per month and the discount. */
export const CoursePricing = z.object({
  sizes: z.object({ short: CourseSizePrice, medium: CourseSizePrice, long: CourseSizePrice }),
  pointsMonth: z.int().min(0).max(1000),
  discountPercent: z.int().min(0).max(90),
});
/**
 * Add-ons for organisations (the portal's ADR 0412, its organisation_addons since migration 0441): the
 * keys are fixed by the portal's code; the console keeps their prices, effect, plans, highest
 * quantity, direct cost and whether they are offered.
 */
export const ORGANISATION_ADDONS = [
  "lab_node",
  "storage_100gb",
  "factory_runs_25",
  "onboarding_team",
  "onboarding_business",
  "onboarding_enterprise",
  "consulting_hour",
  "subject_review_hour",
] as const;
/** One of the add-ons the portal knows. */
export type AddonKey = (typeof ORGANISATION_ADDONS)[number];
/** How an add-on is paid: with the plan, once, or on request. */
export type AddonKind = "recurring" | "one_time" | "on_request";
/**
 * Whether the portal can sell an add-on at all, as its code decides: one paid once or asked for
 * always; one billed with the plan only when it is the lab node (the portal's
 * billing/subscriptions.ts, recurring-addons.ts and its plan page show no other). Storage has a
 * price, but no way to order it until media move to object storage (its ADR 0415): it can only be
 * given by hand with a plan. Offering it would change nothing anywhere, so it can't be ticked here
 * Change together with the portal.
 */
export const orderable = (key: AddonKey, kind: AddonKind) => kind !== "recurring" || key === "lab_node";
/** Net prices in cents; null where one doesn't apply or the add-on is quoted (the portal's checks want more than 0). */
const addonPrice = z.int().min(0).max(100_000_000).nullable();
/** One add-on as the price list saves it. */
export const OrganisationAddonInput = z.object({
  monthlyCents: addonPrice,
  yearlyCents: addonPrice,
  onceCents: addonPrice,
  /** What one unit adds to the organisation's quotas, e.g. { factoryRuns: 25 } or { mediaGb: 100 }. */
  effect: PlanQuotas.partial(),
  plans: z.array(z.enum(PRICING_PLANS)).max(PRICING_PLANS.length),
  maxQuantity: z.int().min(1).max(1000),
  /** The platform's direct cost per unit and month (recurring) or once, in cents. */
  costCents: count,
  published: z.boolean(),
});
/** The price list's form: each part left out stays as it is. */
export const SavePricing = z.object({
  plans: z.partialRecord(z.enum(PRICING_PLANS), PricingPlanInput).optional(),
  /** Left out: unchanged (and a portal without add-ons keeps working). */
  addons: z.partialRecord(z.enum(ORGANISATION_ADDONS), OrganisationAddonInput).optional(),
  costs: PricingCosts.optional(),
  learner: LearnerPricing.optional(),
  courses: CoursePricing.optional(),
  /** The course features (the portal's ADR 0437); left out: unchanged (and a portal without them keeps working). */
  courseFeatures: z.partialRecord(z.enum(COURSE_FEATURES), SaveCourseFeature).optional(),
});
/** Pro's settings: its prices, the trial and the address of its terms. */
export const SavePremiumSettings = z.object({
  monthCents: z.int().min(0).max(100000),
  yearCents: z.int().min(0).max(1000000).nullable(),
  trialDays: z.int().min(0).max(60),
  termsUrl: z
    .url({ protocol: /^https$/ })
    .max(500)
    .nullable(),
});
/** What a voucher is for; one of `points` (the portal's ADR 0437) takes nothing off and gives course points, handed out free to learners. */
const VOUCHER_KINDS = ["premium", "organisation_plan", "course_request", "points"] as const;
/** A new voucher: what it takes off or gives, for whom, how long and how often. */
export const CreateVoucher = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9-]{4,32}$/, "4 to 32 letters, digits or dashes")
      .optional(),
    percentOff: z.number().int().min(1).max(100).optional(),
    amountOffCents: z.number().int().min(1).max(100_000_00).optional(),
    currency: z
      .string()
      .regex(/^[a-z]{3}$/)
      .optional(),
    appliesTo: z.enum(["all", ...VOUCHER_KINDS]).default("all"),
    learnerEmail: z.email().optional(),
    organisationSlug: z.string().trim().min(1).max(100).optional(),
    duration: z.enum(["once", "months"]).default("once"),
    durationMonths: z.number().int().min(1).max(36).optional(),
    validUntil: z.iso.datetime({ offset: true }).optional(),
    maxRedemptions: z.number().int().min(1).max(100_000).optional(),
    note: z.string().trim().max(200).default(""),
    /** A voucher of points: how many, and for how many days after it is redeemed. */
    points: z.number().int().min(1).max(200).optional(),
    pointsDays: z.number().int().min(1).max(365).optional(),
  })
  .refine((v) => v.appliesTo === "points" || (v.percentOff === undefined) !== (v.amountOffCents === undefined), {
    message: "give either percentOff or amountOffCents",
  })
  .refine((v) => (v.appliesTo === "points") === (v.points !== undefined && v.pointsDays !== undefined), {
    message: "a voucher of points needs its points and days, and only it has them",
    path: ["points"],
  })
  .refine(
    (v) =>
      v.appliesTo !== "points" ||
      (v.percentOff === undefined &&
        v.amountOffCents === undefined &&
        v.currency === undefined &&
        v.organisationSlug === undefined),
    { message: "a voucher of points takes nothing off and is for learners", path: ["appliesTo"] },
  )
  .refine((v) => v.appliesTo !== "points" || v.duration === "once", {
    message: "a voucher of points is redeemed once",
    path: ["duration"],
  })
  .refine((v) => v.amountOffCents === undefined || v.currency !== undefined, {
    message: "an amount needs its currency",
  })
  .refine((v) => (v.duration === "months") === (v.durationMonths !== undefined), {
    message: "months need their number",
    path: ["durationMonths"],
  })
  .refine((v) => !(v.learnerEmail && v.organisationSlug), { message: "a learner or an organisation, not both" });

/** A route's id parameter. */
export const Id = z.object({ id: z.uuid() });
