/** Cents as money, e.g. 0 → "€0.00". */
export const money = (cents: number, currency = "eur") =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);
/**
 * What one course point comes to in Pro, for orientation only (points have no money value and can't
 * be bought): Pro's monthly price in euros ÷ the points it gives a month; null without points.
 */
export const euroPerPoint = (monthCents: number, pointsMonth: number): number | null =>
  pointsMonth > 0 ? monthCents / 100 / pointsMonth : null;
/** Euros as money, for the cost assumptions and margins. */
export const euro = (eur: number) =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency: "EUR", maximumFractionDigits: 2 }).format(eur);
/** A price typed in euros ("24,90" or "24.90") as whole cents; null for an empty or unreadable field. */
export function centsOf(text: string): number | null {
  const v = Number(text.trim().replace(",", "."));
  return text.trim() === "" || !Number.isFinite(v) || v < 0 ? null : Math.round(v * 100);
}

/*
 * The portal's price calculation (its contracts' pricing.ts, ADR 0096), copied as it is so the
 * pricing page shows the margins the portal's page shows. Change it only together with the portal.
 */

export const PLAN_QUOTAS = [
  "knowledgeSources",
  "knowledgeDocuments",
  "knowledgeMb",
  "knowledgePages",
  "mediaGb",
  "deliveryGb",
  "liveHours",
  "liveRoomSize",
  "creativeRooms",
  "labPlaces",
  "labStorageGb",
] as const;
/** factoryRuns: course factory runs a month (the portal's ADR 0413); left out, the plan has no limit. */
export type PlanQuotas = Record<(typeof PLAN_QUOTAS)[number], number> & { factoryRuns?: number };
/** The quotas an add-on can add to (the portal's AddonEffect, its PlanQuotas.partial()), the usual ones first. */
export const ADDON_EFFECTS = ["factoryRuns", "mediaGb", ...PLAN_QUOTAS.filter((q) => q !== "mediaGb")] as const;
export type AddonEffect = Partial<Record<(typeof ADDON_EFFECTS)[number], number>>;
export const PRICING_COSTS = [
  "aiInputPerMillion",
  "aiOutputPerMillion",
  "requestInputTokens",
  "requestOutputTokens",
  "companionRequestsPerLearner",
  "learnerRequestsHeavy",
  "deeplPerMillionChars",
  "translationCheckPerMillionChars",
  "languageAdaptPerMillionChars",
  "charsPerTranslation",
  "translationsPerLearner",
  "serverBase",
  "storagePerGb",
  "deliveryPerGb",
  "livePerHour",
  "knowledgePerPage",
  "supportPerHour",
  "paymentPercent",
  "paymentFixed",
  "vatPercent",
  "proFeaturesPerLearner",
  "proSupportPerLearner",
  "buffer",
  "targetMargin",
] as const;
export type PricingCosts = Record<(typeof PRICING_COSTS)[number], number>;
export interface PricingPlanInput {
  monthlyCents: number;
  yearlyCents: number | null;
  learners: number;
  extraLearnersCents: number | null;
  supportMinutes: number;
  baseShareCents: number;
  quotas: PlanQuotas;
  published: boolean;
}

export interface PlanCalculation {
  ai: number;
  infra: number;
  support: number;
  payment: number;
  direct: number;
  directBuffered: number;
  margin: number | null;
  marginBuffered: number | null;
  minPrice: number;
}

export const costPerRequest = (c: PricingCosts) =>
  (c.requestInputTokens * c.aiInputPerMillion + c.requestOutputTokens * c.aiOutputPerMillion) / 1_000_000;
export const costPerTranslation = (c: PricingCosts) => (c.charsPerTranslation * c.deeplPerMillionChars) / 1_000_000;
const payment = (c: PricingCosts, gross: number) => (gross > 0 ? (gross * c.paymentPercent) / 100 + c.paymentFixed : 0);
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);
const priceFor = (c: PricingCosts, costs: number) => {
  const left = 1 - c.paymentPercent / 100 - c.targetMargin / 100;
  return left > 0 ? Math.ceil(((costs + c.paymentFixed) / left) * 100) / 100 : Infinity;
};

/** An organisation plan per month: the companion for its learners, its quotas used in full, support and payment. */
export function calculatePlan(
  p: Pick<PricingPlanInput, "monthlyCents" | "learners" | "supportMinutes" | "baseShareCents" | "quotas">,
  c: PricingCosts,
): PlanCalculation {
  const price = p.monthlyCents / 100,
    q = p.quotas;
  const ai = p.learners * c.companionRequestsPerLearner * costPerRequest(c);
  const infra =
    p.baseShareCents / 100 +
    (q.mediaGb + q.knowledgeMb / 1024 + (q.labStorageGb ?? 0)) * c.storagePerGb +
    q.deliveryGb * c.deliveryPerGb +
    q.liveHours * c.livePerHour +
    q.knowledgePages * c.knowledgePerPage;
  const support = (p.supportMinutes / 60) * c.supportPerHour;
  const pay = payment(c, price);
  const direct = ai + infra + support + pay,
    directBuffered = c.buffer * (ai + infra) + support + pay;
  return {
    ai,
    infra,
    support,
    payment: pay,
    direct,
    directBuffered,
    margin: pct(price - direct, price),
    marginBuffered: pct(price - directBuffered, price),
    minPrice: priceFor(c, c.buffer * (ai + infra) + support),
  };
}

/** 100 more monthly active learners: their companion and a share of the infrastructure, priced at `cents`. */
export function calculateExtraLearners(
  cents: number,
  c: PricingCosts,
): Pick<PlanCalculation, "direct" | "directBuffered" | "margin" | "marginBuffered" | "minPrice"> {
  const price = cents / 100,
    ai = 100 * c.companionRequestsPerLearner * costPerRequest(c),
    infra = 2,
    pay = payment(c, price);
  const direct = ai + infra + pay,
    directBuffered = c.buffer * (ai + infra) + pay;
  return {
    direct,
    directBuffered,
    margin: pct(price - direct, price),
    marginBuffered: pct(price - directBuffered, price),
    minPrice: priceFor(c, c.buffer * (ai + infra)),
  };
}

/** A learner per month (gross prices): heavy AI use, translations, and for Pro its functions and support. */
export function calculateLearner(grossCents: number | null, months: number, c: PricingCosts): PlanCalculation {
  const gross = (grossCents ?? 0) / 100,
    net = gross / (1 + c.vatPercent / 100) / months;
  const ai = c.learnerRequestsHeavy * costPerRequest(c) + c.translationsPerLearner * costPerTranslation(c);
  const infra = gross > 0 ? c.proFeaturesPerLearner : 0,
    support = gross > 0 ? c.proSupportPerLearner : 0;
  const pay = payment(c, gross) / months;
  const direct = ai + infra + support + pay,
    directBuffered = c.buffer * (ai + infra) + support + pay;
  const left = 1 - c.targetMargin / 100;
  return {
    ai,
    infra,
    support,
    payment: pay,
    direct,
    directBuffered,
    margin: pct(net - direct, net),
    marginBuffered: pct(net - directBuffered, net),
    minPrice:
      left > 0
        ? Math.ceil(((c.buffer * (ai + infra) + support + pay) / left) * (1 + c.vatPercent / 100) * months * 100) / 100
        : Infinity,
  };
}

/** An add-on as the pricing page edits it (the portal's OrganisationAddon, ADR 0412). */
export interface AddonPricing {
  kind: "recurring" | "one_time" | "on_request";
  monthlyCents: number | null;
  yearlyCents: number | null;
  onceCents: number | null;
  costCents: number;
}
export interface AddonCalculation {
  price: number;
  cost: number;
  payment: number;
  margin: number | null;
  marginYearly: number | null;
  minPrice: number;
}

/**
 * An add-on's contribution margin, net: a recurring one per month (and paid yearly, per month), the
 * others per unit once (an hour for those quoted by the hour). Its price less the platform's direct
 * cost and the payment fee; null without a price. The buffer isn't applied: the cost is what a unit
 * really costs (a node, a person's hours), not AI or traffic that may grow.
 */
export function calculateAddon(a: AddonPricing, c: PricingCosts): AddonCalculation {
  const price = ((a.kind === "recurring" ? a.monthlyCents : a.onceCents) ?? 0) / 100,
    cost = a.costCents / 100;
  const pay = payment(c, price);
  const yearly = a.kind === "recurring" && a.yearlyCents ? a.yearlyCents / 100 : null;
  const marginYearly = yearly === null ? null : pct(yearly / 12 - cost - payment(c, yearly) / 12, yearly / 12);
  return {
    price,
    cost,
    payment: pay,
    margin: pct(price - cost - pay, price),
    marginYearly,
    minPrice: priceFor(c, cost),
  };
}
