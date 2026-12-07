/*
 * What the platform sells and for how much (the portal's pricing, premium, billing and vouchers
 * routes): its price list and cost assumptions, Pro's settings and the cancellations that came in,
 * the organisations' plans and the platform's vouchers. All in the database the portal reads them
 * from: plans, prices, Pro's settings and vouchers on every use; the learners' AI limit and the
 * platform's AI budget per day for a minute at a time (its auth/premium.ts), so a change of those
 * takes up to a minute there. The public price list is cached for five minutes by its readers.
 *
 * Here: an organisation's plan in force, the vouchers' routes and the organisations' plans. The parts
 * are in billing/: the shared context, the forms (schemas.ts), the add-on catalogue (addons.ts), the
 * vouchers' rows (vouchers.ts), and the routes of the price list and of Pro (pricing-routes.ts,
 * premium-routes.ts).
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AuthError } from "./auth.js";
import { type BillingContext, openBilling } from "./billing/context.js";
import { premiumRoutes } from "./billing/premium-routes.js";
import { pricingRoutes } from "./billing/pricing-routes.js";
import { CreateVoucher, Id, type PlanKey } from "./billing/schemas.js";
import { countedSql, makeVoucherCode, type VoucherRow, voucherView } from "./billing/vouchers.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { courseFeatureSchema, featuresOutdated } from "./course-points.js";
import { planInForceSql, type Fragment } from "./time/customer.js";

export { type Addon, addonCatalogue, addonSchema, portalOutdated } from "./billing/addons.js";
export {
  type AddonKey,
  type AddonKind,
  CreateVoucher,
  ORGANISATION_ADDONS,
  OrganisationAddonInput,
  orderable,
  PLAN_FEATURES,
  PlanQuotas,
  PRICING_PLANS,
  PricingCosts,
  SavePremiumSettings,
  SavePricing,
} from "./billing/schemas.js";
export { makeVoucherCode } from "./billing/vouchers.js";

const escapeLike = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

// ── An organisation's plan (the portal's billing/plans.ts) ─────────────────

const LIVE = ["trialing", "active", "past_due"];

type Plan = {
  key: PlanKey;
  source: "manual" | "subscription" | "free";
  learners: number;
  extraPacks: number;
  quotas: Record<string, number>;
  published: boolean;
  until: string | null;
  /** The plan's features (the portal's pricing_plans.features). */
  features: string[];
  /** A plan from a beta code (the portal's ADR 0408): it yields to a subscription of the organisation's own. */
  beta: boolean;
};

/** The plan an organisation is on: one given by the platform wins, then a running subscription, else Free. */
export async function effectivePlan(sql: Sql, tenantId: string): Promise<Plan> {
  return (await effectivePlans(sql, [tenantId])).get(tenantId)!;
}

/** A plan given by hand, as effectivePlans reads it. */
type ManualRow = {
  tenantId: string;
  plan: PlanKey;
  extraPacks: number;
  until: Date | null;
  beta: boolean;
  addons: Record<string, number> | null;
};
/** A running subscription, as effectivePlans reads it. */
type SubscriptionRow = { id: string; tenantId: string; plan: PlanKey; extraPacks: number; periodEnd: Date | null };
/** A plan of the price list, as effectivePlans reads it. */
type PricingPlanRow = {
  key: string;
  learners: number;
  quotas: Record<string, number>;
  published: boolean;
  features: string[] | null;
};

// A portal without the add-on tables yet: none.
const none = (err: unknown) => {
  if ((err as { code?: string }).code === "42P01") return [];
  throw err;
};

/**
 * The add-ons each organisation has, by key and number: those given with a plan by hand, or those running
 * on the subscription (a cancelled one until its term ends).
 */
async function addonUnits(
  sql: Sql,
  ids: string[],
  manual: Map<string, ManualRow>,
  sub: Map<string, SubscriptionRow>,
): Promise<Map<string, Record<string, number>>> {
  const units = new Map<string, Record<string, number>>();
  for (const id of ids) {
    const m = manual.get(id);
    if (m)
      units.set(
        id,
        Object.fromEntries(Object.entries(m.addons ?? {}).map(([k, q]) => [k, Math.max(0, Number(q) || 0)])),
      );
  }
  const running = ids.flatMap((id) => (!manual.get(id) && sub.get(id) ? [sub.get(id)!.id] : []));
  if (running.length) {
    const tenantOf = new Map(ids.flatMap((id) => (sub.get(id) ? [[sub.get(id)!.id, id] as const] : [])));
    const rows = await sql<{ subscriptionId: string; addon: string; n: number }[]>`
      select subscription_id, addon, count(*)::int as n from organisation_subscription_addons
      where subscription_id = any(${running}::uuid[]) and status in ('active', 'ending') group by subscription_id, addon`.catch(
      none,
    );
    for (const r of rows) {
      const id = tenantOf.get(r.subscriptionId)!;
      units.set(id, { ...units.get(id), [r.addon]: r.n });
    }
  }
  return units;
}

/** The effects of the add-ons the organisations have, by add-on key. */
async function addonEffects(
  sql: Sql,
  units: Map<string, Record<string, number>>,
): Promise<Map<string, Record<string, unknown>>> {
  const addonKeys = [...new Set([...units.values()].flatMap((u) => Object.keys(u)))];
  return new Map(
    addonKeys.length
      ? (
          await sql<{ key: string; effect: Record<string, unknown> }[]>`
    select key, effect from organisation_addons where key = any(${addonKeys}::text[])`.catch(none)
        ).map((e) => [e.key, e.effect])
      : [],
  );
}

/** A plan's quotas with the add-ons' effects added, n times each. */
const addonQuotas =
  (effects: Map<string, Record<string, unknown>>) =>
  (quotas: Record<string, number>, u: Record<string, number> | undefined) => {
    const out = { ...quotas };
    for (const [k, n] of Object.entries(u ?? {}))
      for (const [q, v] of Object.entries(effects.get(k) ?? {})) {
        if (typeof v === "number" && (out[q] !== undefined || q === "factoryRuns")) out[q] = (out[q] ?? 0) + v * n;
      }
    return out;
  };

/** What effectivePlans read, to make one organisation's plan from. */
interface PlanParts {
  manual: Map<string, ManualRow>;
  sub: Map<string, SubscriptionRow>;
  byKey: Map<string, PricingPlanRow>;
  units: Map<string, Record<string, number>>;
  withAddons: ReturnType<typeof addonQuotas>;
}

// A plan given by hand ends on a calendar day; a subscription at an instant, shown in the viewer's zone.
// zone: utc – a date column: postgres.js reads it as midnight UTC of its calendar day
const untilOf = (m: ManualRow | undefined, x: SubscriptionRow | undefined) =>
  m?.until ? m.until.toISOString().slice(0, 10) : x?.periodEnd ? x.periodEnd.toISOString() : null;

/** Where an organisation's plan comes from. */
const sourceOf = (m: ManualRow | undefined, x: SubscriptionRow | undefined): Plan["source"] =>
  m ? "manual" : x ? "subscription" : "free";

/** One organisation's plan: the one given by hand, else its subscription's, else Free. */
function planOf(id: string, parts: PlanParts): [string, Plan] {
  const { manual, sub, byKey, units, withAddons } = parts;
  const m = manual.get(id),
    x = m ? undefined : sub.get(id);
  const key: PlanKey = m?.plan ?? x?.plan ?? "free";
  const p = byKey.get(key);
  const extraPacks = m?.extraPacks ?? x?.extraPacks ?? 0;
  return [
    id,
    {
      key,
      source: sourceOf(m, x),
      learners: (p?.learners ?? 0) + extraPacks * 100,
      extraPacks,
      quotas: withAddons(p?.quotas ?? {}, units.get(id)),
      features: p?.features ?? [],
      published: p?.published ?? false,
      until: untilOf(m, x),
      beta: !!m?.beta,
    },
  ];
}

/** effectivePlan for many organisations in three queries, not three each. */
export async function effectivePlans(sql: Sql, tenantIds: readonly string[]): Promise<Map<string, Plan>> {
  const ids = [...new Set(tenantIds)];
  // Add-ons (the portal's migrations 0441, 0443, 0444) and plan features as far as this portal has them:
  // read through the row as JSON, so an older portal answers null instead of failing.
  const manuals = ids.length
    ? await sql<ManualRow[]>`
    select tenant_id, plan, extra_packs, until, beta, to_jsonb(o) -> 'addons' as addons from organisation_plans o
    where tenant_id = any(${ids}::uuid[]) and ${planInForceSql(sql, "o")}`
    : [];
  const given = new Map(manuals.map((m) => [m.tenantId, m]));
  // A beta plan yields to a subscription of the organisation's own (the portal's ADR 0408); one set by hand wins.
  const rest = ids.filter((id) => !given.has(id) || given.get(id)!.beta);
  const subs = rest.length
    ? await sql<SubscriptionRow[]>`
    select distinct on (tenant_id) id, tenant_id, plan, extra_packs, period_end from organisation_subscriptions
    where tenant_id = any(${rest}::uuid[]) and status = any(${LIVE}) order by tenant_id, created_at desc`
    : [];
  const sub = new Map(subs.map((x) => [x.tenantId, x]));
  const manual = new Map([...given].filter(([id, m]) => !(m.beta && sub.has(id))));
  const keys = [...new Set(ids.map((id) => manual.get(id)?.plan ?? sub.get(id)?.plan ?? "free"))];
  const plans = keys.length
    ? await sql<PricingPlanRow[]>`
    select key, learners, quotas, published, to_jsonb(p) -> 'features' as features from pricing_plans p where key = any(${keys}::text[])`
    : [];
  const byKey = new Map(plans.map((p) => [p.key, p]));
  // Add-ons add their effect to the quotas, as the portal's billing/plans.ts reckons it (its ADR 0412,
  // 0415).
  const units = await addonUnits(sql, ids, manual, sub);
  const withAddons = addonQuotas(await addonEffects(sql, units));
  return new Map(ids.map((id): [string, Plan] => planOf(id, { manual, sub, byKey, units, withAddons })));
}

const monthStart = (offset = 0, now = new Date()) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));

/** People who learned in each organisation this month (the portal's activeLearners), in one query. */
async function activeLearners(
  sql: Sql,
  tenantIds: readonly string[],
  from = monthStart(),
  to = monthStart(1),
): Promise<Map<string, number>> {
  if (!tenantIds.length) return new Map();
  const ids = [...tenantIds];
  // Figures only: the portal's function reads the activity, the console never the rows (portal ADR 0442).
  const rows = await sql<
    { tenantId: string; n: number }[]
  >`select tenant_id, learners as n from console_active_learners(${ids}::uuid[], ${from}, ${to})`;
  return new Map(rows.map((r) => [r.tenantId, r.n]));
}

/** Files each organisation keeps (the portal's mediaBytes), in one query. */
async function mediaBytes(sql: Sql, tenantIds: readonly string[]): Promise<Map<string, number>> {
  if (!tenantIds.length) return new Map();
  const ids = [...tenantIds];
  // Sums only: the portal's function reads the files' rows (portal ADR 0442).
  const rows = await sql<
    { tenantId: string; b: string | null }[]
  >`select tenant_id, bytes::text as b from console_media_bytes(${ids}::uuid[])`;
  return new Map(rows.map((r) => [r.tenantId, Number(r.b ?? 0)]));
}

// ── Vouchers (the portal's /v1/operator/vouchers, its ADR 0222) ──────────

/** A new voucher's form, as checked. */
type VoucherForm = z.infer<typeof CreateVoucher>;
/** Whom a new voucher is for: a learner, an organisation, or (both undefined) anyone. */
type VoucherTargets = { learner: { id: string } | undefined; org: { id: string } | undefined };

/** The learner and the organisation a new voucher names; refuses one that doesn't exist or can't buy what it is for. */
async function voucherTargets(sql: Sql, body: VoucherForm): Promise<VoucherTargets> {
  // A learner is a platform account of their own; an organisation is named by its address.
  const [learner] = body.learnerEmail
    ? await sql<
        { id: string }[]
      >`select id from accounts where lower(email) = lower(${body.learnerEmail}) and tenant_id is null`
    : [];
  if (body.learnerEmail && !learner) throw new AuthError(404, "not_found", "no such learner");
  const [org] = body.organisationSlug
    ? await sql<{ id: string }[]>`select id from tenants where slug = ${body.organisationSlug}`
    : [];
  if (body.organisationSlug && !org) throw new AuthError(404, "not_found", "no such organisation");
  if (learner && body.appliesTo === "organisation_plan")
    throw new AuthError(400, "voucher_audience", "an organisation's plan is bought by an organisation, not a learner");
  if (org && body.appliesTo !== "all" && body.appliesTo !== "organisation_plan")
    throw new AuthError(400, "voucher_audience", "an organisation only buys a plan from the platform");
  return { learner, org };
}

/** Stores a new voucher and returns its id; a code taken already is refused. */
async function insertVoucher(sql: Sql, body: VoucherForm, t: VoucherTargets, points: boolean): Promise<string> {
  const { learner, org } = t;
  let id: string;
  try {
    const [created] = await sql<{ id: string }[]>`
        insert into platform_vouchers (code, percent_off, amount_off_cents, currency, applies_to, account_id, tenant_id, duration, duration_months, valid_until, max_redemptions, note, created_by
          ${points ? sql`, points, points_days` : sql``})
        values (${body.code ?? makeVoucherCode()}, ${body.percentOff ?? null}, ${body.amountOffCents ?? null}, ${body.currency ?? null}, ${body.appliesTo},
          ${learner?.id ?? null}, ${org?.id ?? null}, ${body.duration}, ${body.durationMonths ?? null}, ${body.validUntil ?? null},
          ${body.maxRedemptions ?? (learner || org ? 1 : null)}, ${body.note}, null
          ${points ? sql`, ${body.points!}, ${body.pointsDays!}` : sql``})
        returning id`;
    id = created!.id;
  } catch (err) {
    if ((err as { code?: string }).code === "23505")
      throw new AuthError(409, "voucher_code_taken", "this code is taken");
    throw err;
  }
  return id;
}

/** Registers the vouchers' routes: the list, a new voucher and revoking one. */
function voucherRoutes(app: FastifyInstance, c: BillingContext) {
  const { sql, auth, read, write } = c;

  const vouchers = (where: Fragment) => sql<VoucherRow[]>`
    select v.*, (select count(*) from platform_voucher_redemptions r where r.voucher_id = v.id and ${countedSql(sql)})::int as redeemed,
      a.name as learner_name, a.email as learner_email, t.name as org_name, t.slug as org_slug
    from platform_vouchers v left join accounts a on a.id = v.account_id left join tenants t on t.id = v.tenant_id
    where ${where} order by v.created_at desc limit 500`;

  app.get("/api/vouchers", read, async () => ({ vouchers: (await vouchers(sql`true`)).map(voucherView) }));

  app.post("/api/vouchers", write, async (req, reply) => {
    const body = CreateVoucher.parse(req.body);
    const { learner, org } = await voucherTargets(sql, body);
    // Points are given free, never sold: their voucher has no discount and no organisation (the portal's ADR 0437).
    const points = body.appliesTo === "points";
    if (points && !(await courseFeatureSchema(sql))) throw featuresOutdated();
    const id = await insertVoucher(sql, body, { learner, org }, points);
    await auth.audit(
      req.staff!.id,
      "platform_voucher_created",
      {
        id,
        appliesTo: body.appliesTo,
        learner: learner?.id ?? null,
        organisation: org?.id ?? null,
        ...(points ? { points: body.points, pointsDays: body.pointsDays } : {}),
      },
      req.ip,
    );
    const [row] = await vouchers(sql`v.id = ${id}`);
    return reply.status(201).send({ voucher: voucherView(row!) });
  });

  /** Revoked, it can't be redeemed any more; where it runs on a subscription already, it runs out as agreed. */
  app.post<{ Params: { id: string } }>("/api/vouchers/:id/revoke", write, async (req) => {
    const { id } = Id.parse(req.params);
    const done = await sql`update platform_vouchers set revoked_at = now() where id = ${id} and revoked_at is null`;
    if (!done.count) throw new AuthError(404, "not_found", "no such voucher");
    await auth.audit(req.staff!.id, "platform_voucher_revoked", { id }, req.ip);
    const [row] = await vouchers(sql`v.id = ${id}`);
    return { voucher: voucherView(row!) };
  });
}

// ── The organisations' plans (the portal's GET /v1/operator/organisation-plans; the PUT is in operations.ts) ──

/** Registers the list of the organisations' plans, with their learners and files this month. */
function organisationPlanRoutes(app: FastifyInstance, c: BillingContext) {
  const { sql, read } = c;

  app.get("/api/organisation-plans", read, async (req) => {
    const { q } = z.object({ q: z.string().trim().max(200).default("") }).parse(req.query);
    const like = escapeLike(q);
    const tenants = await sql<
      {
        id: string;
        name: string;
        slug: string;
        manualPlan: PlanKey | null;
        manualPacks: number | null;
        manualUntil: Date | null;
        manualNote: string | null;
        subStatus: string | null;
      }[]
    >`
      select t.id, t.name, t.slug, op.plan as manual_plan, op.extra_packs as manual_packs, op.until as manual_until, op.note as manual_note,
        (select s.status from organisation_subscriptions s where s.tenant_id = t.id and s.status <> 'expired' order by s.created_at desc limit 1) as sub_status
      from tenants t left join organisation_plans op on op.tenant_id = t.id where t.name ilike ${like} or t.slug ilike ${like} order by t.name limit 200`;
    // Plans, learners and files for all of them at once: a handful of queries, not five per organisation.
    const ids = tenants.map((t) => t.id);
    const [plans, active, media] = await Promise.all([
      effectivePlans(sql, ids),
      activeLearners(sql, ids),
      mediaBytes(sql, ids),
    ]);
    const organisations = tenants.map((t) => {
      const plan = plans.get(t.id)!;
      return {
        tenantId: t.id,
        name: t.name,
        slug: t.slug,
        plan: plan.key,
        source: plan.source,
        beta: plan.beta,
        learners: plan.learners,
        activeLearners: active.get(t.id) ?? 0,
        mediaBytes: media.get(t.id) ?? 0,
        subscriptionStatus: t.subStatus,
        manual: t.manualPlan
          ? {
              plan: t.manualPlan,
              extraPacks: t.manualPacks ?? 0,
              // zone: utc – a date column: postgres.js reads it as midnight UTC of its calendar day
              until: t.manualUntil?.toISOString().slice(0, 10) ?? null,
              note: t.manualNote ?? "",
            }
          : null,
      };
    });
    return { organisations };
  });
}

/** Registers the billing routes: vouchers, the price list, Pro's settings and the organisations' plans. */
export function billingRoutes(app: FastifyInstance, db: Db, config: Config) {
  const c = openBilling(db, config);
  voucherRoutes(app, c);
  pricingRoutes(app, c);
  premiumRoutes(app, c);
  organisationPlanRoutes(app, c);
}
