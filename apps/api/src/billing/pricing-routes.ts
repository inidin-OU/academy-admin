/**
 * The price list's routes (the portal's /v1/operator/pricing, its ADR 0096 and 0227): plans, costs, the
 * learners' and courses' prices, add-ons and course features, read and saved in one form.
 */
import type { FastifyInstance } from "fastify";
import { AuthError } from "../auth.js";
import { courseFeatureSchema, featureCatalogue, featuresOutdated, saveCourseFeatures } from "../course-points.js";
import type { Sql } from "../db.js";
import { addonCatalogue, addonSchema, portalOutdated, saveAddons } from "./addons.js";
import type { BillingContext } from "./context.js";
import { CoursePricing, type PlanKey, PLAN_FEATURES, PRICING_PLANS, PricingCosts, SavePricing } from "./schemas.js";

type PlanRow = {
  key: PlanKey;
  monthlyCents: number;
  yearlyCents: number | null;
  currency: string;
  learners: number;
  extraLearnersCents: number | null;
  supportMinutes: number;
  baseShareCents: number;
  quotas: Record<string, number>;
  features: string[] | null;
  published: boolean;
  updatedAt: Date;
};

/** Whether the portal keeps plan features yet (its migration 0413). */
const keepsFeaturesOf = (sql: Sql) => async () =>
  (
    await sql`select 1 from information_schema.columns
    where table_schema in ('public', 'platform') and table_name = 'pricing_plans' and column_name = 'features'`
  ).length > 0;

/** The price list as the pricing page shows it, read anew on each call. */
const pricingViewOf = (sql: Sql, keepsFeatures: () => Promise<boolean>) => async () => {
  const features = await keepsFeatures();
  const plans = await sql<
    PlanRow[]
  >`select key, monthly_cents, yearly_cents, currency, learners, extra_learners_cents, support_minutes, base_share_cents, quotas,
      ${features ? sql`features` : sql`null::text[] as features`}, published, updated_at
      from pricing_plans order by position`;
  const [c] = await sql<{ costs: unknown; updatedAt: Date }[]>`select costs, updated_at from pricing_costs`;
  if (!c) throw new AuthError(409, "pricing_missing", "the portal's price list isn't set up yet");
  const [s] = await sql<
    {
      aiDailyRequests: number;
      aiDailyBudgetEur: string;
      monthCents: number;
      yearCents: number | null;
      trialDays: number;
      voiceMinutesFree: number;
      voiceMinutesPro: number;
      coursePrices: unknown;
      coursePointsMonth: number;
      courseDiscountPercent: number;
    }[]
  >`
      select ai_daily_requests, ai_daily_budget_eur, month_cents, year_cents, trial_days, voice_minutes_free, voice_minutes_pro,
        course_prices, course_points_month, course_discount_percent from premium_settings`;
  if (!s) throw new AuthError(409, "pricing_missing", "the portal's price list isn't set up yet");
  // Null: the portal doesn't keep add-ons yet.
  const addons = (await addonSchema(sql)).catalogue ? await addonCatalogue(sql) : null;
  // Null: the portal doesn't keep course features yet (its migration 0470).
  const courseFeatures = (await courseFeatureSchema(sql)) ? await featureCatalogue(sql) : null;
  const latest = [
    c.updatedAt,
    ...plans.map((p) => p.updatedAt),
    ...[...(addons ?? []), ...(courseFeatures ?? [])].map((a) => new Date(a.updatedAt)),
  ].reduce((a, b) => (a > b ? a : b));
  return {
    plans: plans.map((r) => ({
      key: r.key,
      monthlyCents: r.monthlyCents,
      yearlyCents: r.yearlyCents,
      currency: r.currency,
      learners: r.learners,
      extraLearnersCents: r.extraLearnersCents,
      supportMinutes: r.supportMinutes,
      baseShareCents: r.baseShareCents,
      quotas: r.quotas,
      published: r.published,
      updatedAt: r.updatedAt.toISOString(),
      // Null: the portal doesn't keep features yet.
      features: r.features ? PLAN_FEATURES.filter((f) => r.features!.includes(f)) : null,
    })),
    // A portal before its 0467 lacks the factory's two: the values it seeds then.
    costs: { translationCheckPerMillionChars: 0, languageAdaptPerMillionChars: 0, ...PricingCosts.parse(c.costs) },
    learner: {
      aiDailyRequests: s.aiDailyRequests,
      aiDailyBudgetEur: Number(s.aiDailyBudgetEur),
      monthCents: s.monthCents,
      yearCents: s.yearCents,
      trialDays: s.trialDays,
      voiceMinutesFree: s.voiceMinutesFree,
      voiceMinutesPro: s.voiceMinutesPro,
    },
    courses: CoursePricing.parse({
      sizes: s.coursePrices,
      pointsMonth: s.coursePointsMonth,
      discountPercent: s.courseDiscountPercent,
    }),
    addons,
    courseFeatures,
    updatedAt: latest.toISOString(),
  };
};

/** Registers the price list's two routes: reading it, and saving any of its parts in one transaction. */
export function pricingRoutes(app: FastifyInstance, ctx: BillingContext) {
  const { sql, auth, read, write } = ctx;
  const keepsFeatures = keepsFeaturesOf(sql);
  const pricingView = pricingViewOf(sql, keepsFeatures);

  app.get("/api/pricing", read, pricingView);

  app.put("/api/pricing", write, async (req) => {
    const body = SavePricing.parse(req.body);
    const withFeatures = Object.values(body.plans ?? {}).some((p) => p?.features);
    if (withFeatures && !(await keepsFeatures()))
      throw new AuthError(409, "portal_outdated", "the portal doesn't keep plan features yet (its migration 0413)");
    if (body.addons && !(await addonSchema(sql)).catalogue) throw portalOutdated("0441");
    if (body.courseFeatures && !(await courseFeatureSchema(sql))) throw featuresOutdated();
    // Each plan whose features change gets its own entry: who switched what, from what to what.
    const switched: { plan: PlanKey; from: string[]; to: string[] }[] = [];
    await sql.begin(async (tx) => {
      for (const key of PRICING_PLANS) {
        const p = body.plans?.[key];
        if (!p) continue;
        await tx`update pricing_plans set monthly_cents = ${p.monthlyCents}, yearly_cents = ${p.yearlyCents}, learners = ${p.learners},
          extra_learners_cents = ${p.extraLearnersCents}, support_minutes = ${p.supportMinutes}, base_share_cents = ${p.baseShareCents},
          quotas = ${tx.json(p.quotas)}, published = ${p.published}, updated_by = null, updated_at = now() where key = ${key}`;
        if (p.features) {
          const to = PLAN_FEATURES.filter((f) => p.features!.includes(f));
          const [old] = await tx<
            { features: string[] }[]
          >`select features from pricing_plans where key = ${key} for update`;
          const from = PLAN_FEATURES.filter((f) => old?.features.includes(f));
          if (from.join() !== to.join()) {
            await tx`update pricing_plans set features = ${to}::text[] where key = ${key}`;
            switched.push({ plan: key, from, to });
          }
        }
      }
      if (body.addons) await saveAddons(tx as unknown as Sql, body.addons);
      if (body.courseFeatures) await saveCourseFeatures(tx as unknown as Sql, body.courseFeatures);
      // Merged into what is stored: a key the console doesn't edit (yet) stays as the portal keeps it.
      if (body.costs)
        await tx`update pricing_costs set costs = costs || ${tx.json(body.costs)}, updated_by = null, updated_at = now()`;
      if (body.learner) {
        const l = body.learner;
        await tx`update premium_settings set ai_daily_requests = ${l.aiDailyRequests}, ai_daily_budget_eur = ${l.aiDailyBudgetEur}, month_cents = ${l.monthCents}, year_cents = ${l.yearCents},
          trial_days = ${l.trialDays}, voice_minutes_free = coalesce(${l.voiceMinutesFree ?? null}, voice_minutes_free),
          voice_minutes_pro = coalesce(${l.voiceMinutesPro ?? null}, voice_minutes_pro), updated_by = null, updated_at = now()`;
      }
      if (body.courses) {
        const c = body.courses;
        await tx`update premium_settings set course_prices = ${tx.json(c.sizes)}, course_points_month = ${c.pointsMonth}, course_discount_percent = ${c.discountPercent},
          updated_by = null, updated_at = now()`;
      }
    });
    // The portal forgets its AI limit at once on its own page; from here it reads it again within a minute.
    await auth.audit(req.staff!.id, "pricing_saved", body as Record<string, unknown>, req.ip);
    for (const s of switched) await auth.audit(req.staff!.id, "plan_features_changed", s, req.ip);
    return pricingView();
  });
}
