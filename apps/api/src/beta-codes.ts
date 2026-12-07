/**
 * The closed beta (the portal's ADR 0401, its migration 0431): while the setting `betaMode` is on
 * (Settings → Sign-up), students and organisations sign up on the portal only with an unused beta
 * code. The team makes codes here, copies them out to the people who asked, and deletes unused ones;
 * the portal spends a code with the signup it opened (once) and never makes one. Operations writes,
 * its readers read; every change goes to the console's log (counts and ids, never the note). A used
 * code names the organisation it opened, never the person: who signed up is for the People page.
 *
 * Each code carries a plan (the portal's ADR 0408, its migration 0437), Enterprise unless chosen
 * otherwise, with an optional end: the organisation it opens gets it as a beta plan. When the beta
 * ends, finance sets one end date for all beta plans at once; from then on the organisations may
 * book a plan of their own (a smaller one too), and after it they are on Free without one.
 */
import { randomInt } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import { can } from "./access.js";
import { PRICING_PLANS } from "./billing.js";
import { orgAudit } from "./org-audit.js";
import { planInForceSql } from "./time/customer.js";
import { operationDay } from "./time/operation.js";

/** The codes' alphabet, as the table checks it: no 0/O, 1/I/L or U. */
export const ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
/** Twelve characters: about 59 bits, from the system's random source. */
export const newCode = () => Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
/** How a code is shown and handed out. */
export const shownCode = (code: string) => `BETA-${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`;
/**
 * An open code as those who only read the list see it: an open code opens an organisation with the code's
 * plan, so only those who hand codes out (operations, writing) see it whole.
 */
export const maskedCode = (code: string) => `BETA-••••-••••-${code.slice(8)}`;

const HTML = /<[a-zA-Z!/?]/;
// A code's last day and a plan's end are calendar days; "from today on" is the platform's today (stage 1): who will
// hold the code is not known yet.
const today = () => operationDay();
const day = z.iso.date().refine((d) => d >= today(), "a date from today on");
/** A request for new beta codes. */
export const NewCodes = z
  .object({
    count: z.number().int().min(1).max(100).default(1),
    plan: z.enum(PRICING_PLANS).default("enterprise"),
    planUntil: z.preprocess((v) => (v === "" ? null : v), day.nullable().optional()).transform((v) => v ?? null),
    note: z
      .preprocess(
        (v) => (typeof v === "string" && v.trim() === "" ? null : v),
        z
          .string()
          .transform((v) => v.replace(/\s+/g, " ").trim())
          .pipe(z.string().max(200))
          .refine((v) => !HTML.test(v), "text only, no HTML")
          .nullable()
          .optional(),
      )
      .transform((v) => v ?? null),
  })
  .strict();
const Id = z.object({ id: z.uuid() });
/** A request to end the beta plans on a day, or never. */
export const EndBetaPlans = z.object({ until: day.nullable() }).strict();
const Filter = z.object({ show: z.enum(["open", "used", "all"]).default("open") });

interface Row {
  id: string;
  code: string;
  note: string | null;
  plan: string;
  planUntil: string | null;
  createdAt: Date;
  validUntil: Date;
  usedAt: Date | null;
  usedFor: "student" | "organisation" | null;
  accountId: string | null;
  tenantId: string | null;
  organisation: string | null;
}

/** The portal not yet at its migration 0431 (it is deployed before the console, not always at once). */
const notYet = (err: unknown): never => {
  if ((err as { code?: string }).code === "42P01")
    throw new AuthError(
      409,
      "portal_outdated",
      "update the portal first: it keeps the beta codes (its migration 0431)",
    );
  if ((err as { code?: string }).code === "42703")
    throw new AuthError(409, "portal_outdated", "update the portal first: its codes carry a plan (its migration 0437)");
  throw err;
};

/** The routes of the closed beta's codes and plans. */
export function betaCodeRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const read = { preHandler: guard("betaCodes", "read") };
  const write = { preHandler: guard("betaCodes", "write") };

  async function view(show: "open" | "used" | "all", whole: boolean) {
    // On a console installed before the portal (its ADR 0449) the codes are there, the organisations not yet.
    const [p] = await sql<
      { there: boolean }[]
    >`select to_regclass('public.tenants') is not null and to_regclass('public.organisation_plans') is not null as there`;
    const portal = p?.there === true;
    const rows = await sql<Row[]>`
      select b.id, b.code, b.note, b.plan, b.plan_until::text as plan_until, b.created_at, b.valid_until, b.used_at, b.used_for, b.account_id, b.tenant_id,
        ${portal ? sql`t.name` : sql`null::text`} as organisation
      from beta_codes b
      ${portal ? sql`left join tenants t on t.id = b.tenant_id` : sql``}
      where ${show === "open" ? sql`b.used_at is null` : show === "used" ? sql`b.used_at is not null` : sql`true`}
      order by coalesce(b.used_at, b.created_at) desc
      limit 500`.catch(notYet);
    // An unused code runs out at valid_until (the portal's migration 0481: 30 days after it was made).
    const [counts] = await sql<{ open: number; used: number; expired: number }[]>`
      select count(*) filter (where used_at is null and valid_until > now())::int as open, count(*) filter (where used_at is not null)::int as used,
        count(*) filter (where used_at is null and valid_until <= now())::int as expired from beta_codes`.catch(notYet);
    const [mode] = await sql<{ value: unknown }[]>`select value from platform_settings where key = 'betaMode'`;
    const plans = await betaPlans(portal);
    return {
      betaMode: mode?.value === true,
      counts: counts!,
      betaPlans: plans,
      codes: rows.map((r) => ({
        id: r.id,
        code: whole || r.usedAt ? shownCode(r.code) : maskedCode(r.code),
        note: r.note,
        plan: r.plan,
        planUntil: r.planUntil,
        createdAt: r.createdAt.toISOString(),
        validUntil: r.validUntil.toISOString(),
        usedAt: r.usedAt?.toISOString() ?? null,
        usedFor: r.usedFor,
        accountId: r.accountId,
        tenantId: r.tenantId,
        organisation: r.organisation,
      })),
    };
  }

  /** The organisations on a beta plan now, and the ends set for them. */
  async function betaPlans(portal: boolean): Promise<{ organisations: number; open: number; ends: string[] }> {
    if (!portal) return { organisations: 0, open: 0, ends: [] };
    const [plans] = await sql<{ organisations: number; open: number; ends: string[] }[]>`
      select count(*)::int as organisations, count(*) filter (where until is null)::int as open,
        coalesce(array_agg(distinct until::text order by until::text) filter (where until is not null), '{}') as ends
      from organisation_plans p where beta and ${planInForceSql(sql, "p")}`.catch(notYet);
    return plans ?? { organisations: 0, open: 0, ends: [] };
  }

  /** The beta plans alone, for accounting, who sets their end and sees no codes. */
  app.get("/api/beta-codes/plans", { preHandler: guard("betaCodes.planEnd") }, async () => {
    const [p] = await sql<{ there: boolean }[]>`select to_regclass('public.organisation_plans') is not null as there`;
    return { betaPlans: await betaPlans(p?.there === true) };
  });

  app.get("/api/beta-codes", read, async (req) =>
    view(Filter.parse(req.query).show, can(req.staff!.roles, "operations", "write")),
  );

  /** Makes `count` new codes at once, all with the same note; answers with the new ones to copy out. */
  app.post("/api/beta-codes", write, async (req, reply) => {
    const body = NewCodes.parse(req.body);
    const made: { id: string; code: string }[] = [];
    while (made.length < body.count) {
      // A clash with an existing code (one in 10^17 or so) is simply skipped and drawn again.
      const [row] = await sql<{ id: string; code: string }[]>`
        insert into beta_codes (code, note, plan, plan_until) values (${newCode()}, ${body.note}, ${body.plan}, ${body.planUntil})
        on conflict (code) do nothing returning id, code`.catch(notYet);
      if (row) made.push(row);
    }
    await auth.audit(
      req.staff!.id,
      "beta_codes_created",
      { count: made.length, ids: made.map((m) => m.id), plan: body.plan, planUntil: body.planUntil },
      req.ip,
    );
    return reply.status(201).send({ created: made.map((m) => ({ id: m.id, code: shownCode(m.code) })) });
  });

  /**
   * When the beta ends: one end date for every running beta plan (null takes it back). Switch the
   * platform's Stripe to live keys first, so nobody books in the sandbox. Each organisation's own
   * audit trail gets the entry.
   */
  app.post("/api/beta-codes/end-plans", { preHandler: guard("betaCodes.planEnd", "write") }, async (req) => {
    const { until } = EndBetaPlans.parse(req.body);
    const changed = await sql<{ tenantId: string }[]>`
      update organisation_plans p set until = ${until}, set_at = now()
      where beta and ${planInForceSql(sql, "p")}
      returning tenant_id`.catch(notYet);
    for (const c of changed)
      await orgAudit(sql, { tenantId: c.tenantId, staff: req.staff! }, "beta_plan_end_set", `tenant:${c.tenantId}`, {
        until,
      });
    await auth.audit(req.staff!.id, "beta_plans_end_set", { until, organisations: changed.length }, req.ip);
    return { organisations: changed.length };
  });

  /** Only an unused code can be deleted: a used one is the record of the registration it opened. */
  app.delete("/api/beta-codes/:id", write, async (req) => {
    const { id } = Id.parse(req.params);
    const [gone] = await sql<
      { id: string }[]
    >`delete from beta_codes where id = ${id} and used_at is null returning id`.catch(notYet);
    if (!gone) throw new AuthError(404, "not_found", "no unused beta code with this id");
    await auth.audit(req.staff!.id, "beta_code_deleted", { id }, req.ip);
    return { ok: true };
  });
}
