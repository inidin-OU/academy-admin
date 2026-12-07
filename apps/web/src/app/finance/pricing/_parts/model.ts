/** The price list as the API returns it, the fixed lists the page shows, and what a save sends. */
import { api } from "@/lib/api";
import type { AddonEffect, PlanQuotas, PricingCosts } from "@/lib/finance";

export interface Plan {
  key: string;
  monthlyCents: number;
  yearlyCents: number | null;
  currency: string;
  learners: number;
  extraLearnersCents: number | null;
  supportMinutes: number;
  baseShareCents: number;
  quotas: PlanQuotas;
  published: boolean;
  updatedAt: string;
  /** Functions the plan includes (the portal's ADR 0370); null while the portal doesn't keep them. */
  features: string[] | null;
}
/** The plan features the portal knows, in the order the page shows them. */
export const PLAN_FEATURES = ["own_mascot"] as const;
export interface Learner {
  aiDailyRequests: number;
  aiDailyBudgetEur: number;
  monthCents: number;
  yearCents: number | null;
  trialDays: number;
  voiceMinutesFree?: number;
  voiceMinutesPro?: number;
}
export interface Courses {
  sizes: Record<"short" | "medium" | "long", { cents: number; points: number }>;
  pointsMonth: number;
  discountPercent: number;
}
/** An add-on for organisations (the portal's ADR 0412); its key and kind are fixed by the portal. */
export interface Addon {
  key: string;
  kind: "recurring" | "one_time" | "on_request";
  monthlyCents: number | null;
  yearlyCents: number | null;
  onceCents: number | null;
  currency: string;
  effect: AddonEffect;
  plans: string[];
  maxQuantity: number;
  costCents: number;
  published: boolean;
  updatedAt: string;
  /** Whether the portal can sell it at all (the console's billing.ts orderable); absent from an older console API: yes. */
  orderable?: boolean;
}
/** A course feature (the portal's ADR 0437): points and list price per course size, who may buy it, whether it is offered. */
export interface CourseFeature {
  key: string;
  prices: Record<"short" | "medium" | "long", { points: number; cents: number }>;
  audience: ("pro" | "free")[];
  published: boolean;
  updatedAt: string;
}
/** addons: null while the portal doesn't keep them (its migration 0441); courseFeatures likewise (its migration 0470). */
export interface View {
  plans: Plan[];
  costs: PricingCosts;
  learner: Learner;
  courses: Courses;
  addons: Addon[] | null;
  courseFeatures?: CourseFeature[] | null;
  updatedAt: string;
}
export const AUDIENCES = ["pro", "free"] as const;
export const PLANS = ["free", "pro", "business", "enterprise"] as const;
/** Add-ons asked for and quoted by the hour: their price once is per hour. */
export const HOURLY = ["consulting_hour", "subject_review_hour"];
export const without = <T extends object>(o: T, k: string): T =>
  Object.fromEntries(Object.entries(o).filter(([x]) => x !== k)) as T;
export const load = () => api<View>("/pricing");
export const UNITLESS: string[] = [
  "requestInputTokens",
  "requestOutputTokens",
  "companionRequestsPerLearner",
  "learnerRequestsHeavy",
  "charsPerTranslation",
  "translationsPerLearner",
  "buffer",
];
export const PERCENT: string[] = ["paymentPercent", "vatPercent", "targetMargin"];
export const SIZES = ["short", "medium", "long"] as const;
export const TABS = ["plans", "addons", "learners", "courses", "features", "costs"] as const;
export const int = (v: number | null) => Math.round(v ?? 0);

/** What a save sends: every plan, add-on and course feature with each field, the costs and the learners' and courses' prices. */
export function pricingBody(view: View) {
  const plans = Object.fromEntries(
    view.plans.map((p) => [
      p.key,
      {
        monthlyCents: p.monthlyCents,
        yearlyCents: p.yearlyCents,
        learners: p.learners,
        extraLearnersCents: p.extraLearnersCents,
        supportMinutes: p.supportMinutes,
        baseShareCents: p.baseShareCents,
        quotas: p.quotas,
        published: p.published,
        ...(p.features ? { features: p.features } : {}),
      },
    ]),
  );
  // Each add-on with every field; left out while the portal doesn't keep them.
  const addons =
    view.addons &&
    Object.fromEntries(
      view.addons.map((a) => [
        a.key,
        {
          monthlyCents: a.monthlyCents,
          yearlyCents: a.yearlyCents,
          onceCents: a.onceCents,
          effect: a.effect,
          plans: a.plans,
          maxQuantity: a.maxQuantity,
          costCents: a.costCents,
          published: a.published,
        },
      ]),
    );
  // Each course feature likewise; left out while the portal doesn't keep them.
  const courseFeatures =
    view.courseFeatures &&
    Object.fromEntries(
      view.courseFeatures.map((f) => [f.key, { prices: f.prices, audience: f.audience, published: f.published }]),
    );
  return {
    plans,
    costs: view.costs,
    learner: view.learner,
    courses: view.courses,
    ...(addons ? { addons } : {}),
    ...(courseFeatures ? { courseFeatures } : {}),
  };
}
