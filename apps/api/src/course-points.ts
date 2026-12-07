/**
 * Course features and the course points of the platform's learners (the portal's ADR 0437): the
 * catalogue of features a course on request can have (read aloud, an audio version, a conversation
 * of two voices), each with points and a list price per course size, edited under Finance → Pricing
 * (billing.ts saves it with the rest of the prices); and an account's points: its lots, what it
 * bought, and points the platform's team gives as goodwill. Points can't be bought: they come with
 * Pro, from free vouchers of points and from the team. Organisations have no points.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";

// ── The portal's contracts (course-features.ts) ─────────────────────────────

/** The features a course on request can have. */
export const COURSE_FEATURES = ["read_aloud", "audio_narrated", "audio_dialog"] as const;
/** One feature of a course on request. */
export type CourseFeatureKey = (typeof COURSE_FEATURES)[number];
/** Who may buy a feature: Pro, or the platform's learners without Pro. */
export const FEATURE_AUDIENCES = ["pro", "free"] as const;
const FeaturePrice = z.object({ points: z.int().min(0).max(1000), cents: z.int().min(0).max(100_000) });
/** A feature's points and list price for each course size. */
export const CourseFeaturePrices = z.object({ short: FeaturePrice, medium: FeaturePrice, long: FeaturePrice });
/** A feature's prices, who may buy it (Pro, the platform's learners without Pro) and whether it is offered. */
export const SaveCourseFeature = z.object({
  prices: CourseFeaturePrices,
  audience: z.array(z.enum(FEATURE_AUDIENCES)).max(FEATURE_AUDIENCES.length),
  published: z.boolean(),
});
/** Points the platform's team gives an account (goodwill), with the reason. */
export const GiveCoursePoints = z.object({
  points: z.int().min(1).max(200),
  days: z.int().min(1).max(365),
  reason: z.string().trim().min(3).max(500),
});

/**
 * Whether the portal keeps course features yet (its migration 0470: the catalogue, the purchases and
 * the lots' reason). The console may be deployed before the portal: without them, pages hide the
 * parts and writes answer 409 portal_outdated.
 */
export async function courseFeatureSchema(sql: Sql): Promise<boolean> {
  const [r] = await sql<{ ok: boolean }[]>`select to_regclass('course_features') is not null
    and to_regclass('public.course_feature_orders') is not null and to_regclass('public.course_feature_grants') is not null
    and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'course_point_lots' and column_name = 'reason') as ok`;
  return !!r?.ok;
}
/** The answer to a write while the portal lacks course features. */
export const featuresOutdated = () =>
  new AuthError(
    409,
    "portal_outdated",
    "the portal doesn't keep course features and their points yet (its migration 0470)",
  );

/** One feature of the catalogue as the console shows it. */
export interface CourseFeature {
  key: CourseFeatureKey;
  prices: z.infer<typeof CourseFeaturePrices>;
  audience: (typeof FEATURE_AUDIENCES)[number][];
  published: boolean;
  updatedAt: string;
}

/** The catalogue in the portal's order; keys the console doesn't know (a newer portal's) are left out. */
export async function featureCatalogue(sql: Sql): Promise<CourseFeature[]> {
  const rows = await sql<{ key: string; prices: unknown; audience: string[]; published: boolean; updatedAt: Date }[]>`
    select key, prices, audience, published, updated_at from course_features order by position, key`;
  return rows.flatMap((r) => {
    if (!(COURSE_FEATURES as readonly string[]).includes(r.key)) return [];
    const prices = CourseFeaturePrices.safeParse(r.prices);
    if (!prices.success) return [];
    return [
      {
        key: r.key as CourseFeatureKey,
        prices: prices.data,
        audience: FEATURE_AUDIENCES.filter((a) => r.audience.includes(a)),
        published: r.published,
        updatedAt: r.updatedAt.toISOString(),
      },
    ];
  });
}

/** Saves features of the catalogue (inside the pricing's transaction). */
export async function saveCourseFeatures(
  tx: Sql,
  features: Partial<Record<CourseFeatureKey, z.infer<typeof SaveCourseFeature>>>,
): Promise<void> {
  for (const key of COURSE_FEATURES) {
    const f = features[key];
    if (!f) continue;
    const done =
      await tx`update course_features set prices = ${tx.json(f.prices)}, audience = ${FEATURE_AUDIENCES.filter((a) => f.audience.includes(a))}::text[],
      published = ${f.published}, updated_at = now() where key = ${key}`;
    if (!done.count) throw new AuthError(404, "not_found", `the portal has no course feature ${key}`);
  }
}

// ── An account's points ─────────────────────────────────────────────────────

const Id = z.object({ id: z.uuid() });
const iso = (d: Date | null) => d?.toISOString() ?? null;

type LotRow = {
  id: string;
  source: string;
  period: Date | null;
  pointsTotal: number;
  pointsLeft: number;
  expiresAt: Date;
  createdAt: Date;
  reason: string | null;
  createdBy: string | null;
};
type FeatureRow = { orderId: string; feature: string; status: string };

type LaterRow = {
  id: string;
  courseId: string;
  courseTitle: string | null;
  pay: "points" | "money";
  points: number | null;
  amountCents: number | null;
  currency: string | null;
  status: string;
  createdAt: Date;
  paidAt: Date | null;
};
type WithCourseRow = {
  id: string;
  courseId: string | null;
  courseTitle: string | null;
  pay: string;
  points: number | null;
  cents: number | null;
  currency: string | null;
  status: string;
  createdAt: Date;
  paidAt: Date | null;
};

/** Both kinds of purchase in one list, newest first, each with the features it bought. */
function purchaseList(later: LaterRow[], withCourse: WithCourseRow[], grants: FeatureRow[]) {
  const featuresOf = (orderId: string) =>
    grants.filter((g) => g.orderId === orderId).map((g) => ({ key: g.feature, status: g.status }));
  return [
    ...later.map((o) => ({
      id: o.id,
      with: "later" as const,
      course: { id: o.courseId, title: o.courseTitle ?? "" },
      pay: o.pay,
      points: o.points,
      amountCents: o.amountCents,
      currency: o.currency,
      status: o.status,
      createdAt: o.createdAt.toISOString(),
      paidAt: iso(o.paidAt),
      features: featuresOf(o.id),
    })),
    ...withCourse.map((o) => ({
      id: o.id,
      with: "course" as const,
      course: o.courseId ? { id: o.courseId, title: o.courseTitle ?? "" } : null,
      pay: o.pay,
      points: o.pay === "points" ? o.points : null,
      amountCents: o.pay === "money" ? o.cents : null,
      currency: o.currency,
      status: o.status,
      createdAt: o.createdAt.toISOString(),
      paidAt: iso(o.paidAt),
      features: featuresOf(o.id),
    })),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** The features an account bought: later for a course it owns, and with a course on request. */
async function featurePurchases(sql: Sql, id: string) {
  // Bought later for a course the person owns, and bought with a course on request.
  const later = await sql<LaterRow[]>`
      select o.id, o.course_id, c.title as course_title, o.pay, o.points, o.amount_cents, o.currency, o.status, o.created_at, o.paid_at
      from course_feature_orders o left join courses c on c.id = o.course_id where o.account_id = ${id} order by o.created_at desc limit 100`;
  const withCourse = await sql<WithCourseRow[]>`
      select co.id, co.course_id, c.title as course_title, co.pay,
        sum(g.points)::int as points, sum(g.cents)::int as cents, co.currency, co.status, co.created_at, co.paid_at
      from course_feature_grants g join console_course_orders() co on co.id = g.course_order_id left join courses c on c.id = co.course_id
      where g.account_id = ${id} group by co.id, co.course_id, co.pay, co.currency, co.status, co.created_at, co.paid_at, c.title order by co.created_at desc limit 100`;
  const ids = [...later.map((o) => o.id), ...withCourse.map((o) => o.id)];
  const grants = ids.length
    ? await sql<FeatureRow[]>`
      select coalesce(feature_order_id, course_order_id) as order_id, feature, status from course_feature_grants
      where account_id = ${id} and coalesce(feature_order_id, course_order_id) = any(${ids}::uuid[]) order by created_at`
    : [];
  return purchaseList(later, withCourse, grants);
}

/** An account's points: its balance, its lots (with who gave goodwill ones) and its purchases. */
async function pointsView(sql: Sql, auth: Auth, id: string) {
  const lots = await sql<
    LotRow[]
  >`select id, source, period, points_total, points_left, expires_at, created_at, reason, created_by
      from course_point_lots where account_id = ${id} order by expires_at > now() desc, expires_at, created_at desc limit 200`;
  const balance = lots.filter((l) => l.expiresAt.getTime() > Date.now()).reduce((sum, l) => sum + l.pointsLeft, 0);
  const purchases = await featurePurchases(sql, id);
  // Who in the team gave goodwill points, by the console's log.
  const givers = await auth.actors(
    ["course_points_given"],
    "lot",
    lots.filter((l) => l.source === "goodwill").map((l) => l.id),
  );
  return {
    balance,
    lots: lots.map((l) => ({
      id: l.id,
      source: l.source,
      // zone: utc – a date column: postgres.js reads it as midnight UTC of its calendar day
      period: l.period ? l.period.toISOString().slice(0, 10) : null,
      pointsTotal: l.pointsTotal,
      pointsLeft: l.pointsLeft,
      expiresAt: l.expiresAt.toISOString(),
      createdAt: l.createdAt.toISOString(),
      reason: l.reason,
      expired: l.expiresAt.getTime() <= Date.now(),
      givenBy: givers.get(l.id) ?? null,
    })),
    purchases,
  };
}

/** The routes of an account's course points: what it has and bought, and goodwill points from the team. */
export function coursePointRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);

  /** A platform account (no organisation): organisations' staff have no points. */
  const account = async (id: string) => {
    const [a] = await sql<{ id: string }[]>`select id from accounts where id = ${id} and tenant_id is null`;
    if (!a) throw new AuthError(404, "not_found", "no such platform account");
  };

  const view = (id: string) => pointsView(sql, auth, id);

  /** The account's course points: balance, lots, and the features it bought (for points or money). */
  app.get<{ Params: { id: string } }>(
    "/api/learners/:id/points",
    { preHandler: guard("learners", "read") },
    async (req) => {
      const { id } = Id.parse(req.params);
      await account(id);
      if (!(await courseFeatureSchema(sql))) return { points: null };
      return { points: await view(id) };
    },
  );

  /**
   * Goodwill points: a lot of their own that lasts its days, with the reason. Who gave them is the
   * team member (created_by, the console's staff id, and the console's log).
   */
  app.post<{ Params: { id: string } }>(
    "/api/learners/:id/points",
    { preHandler: guard("learners", "write") },
    async (req, reply) => {
      const { id } = Id.parse(req.params);
      const body = GiveCoursePoints.parse(req.body);
      await account(id);
      if (!(await courseFeatureSchema(sql))) throw featuresOutdated();
      const [lot] = await sql<{ id: string; expiresAt: Date }[]>`
      insert into course_point_lots (account_id, source, points_total, points_left, expires_at, reason, created_by)
      values (${id}, 'goodwill', ${body.points}, ${body.points}, now() + make_interval(days => ${body.days}), ${body.reason}, ${req.staff!.id})
      returning id, expires_at`;
      await auth.audit(
        req.staff!.id,
        "course_points_given",
        {
          id,
          lot: lot!.id,
          points: body.points,
          days: body.days,
          reason: body.reason,
          expiresAt: lot!.expiresAt.toISOString(),
        },
        req.ip,
      );
      return reply.status(201).send({ points: await view(id) });
    },
  );
}
