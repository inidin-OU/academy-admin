/**
 * An organisation's add-ons (the portal's ADR 0412 and 0413): those the platform's team gives with a
 * plan set by hand (organisation_plans.addons, saved with the plan in operations.ts), what the
 * organisation bought or asked for, and its packs of course factory runs, of which the team can
 * give some. The catalogue itself is edited under Finance → Pricing (billing.ts).
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import { addonCatalogue, addonSchema, ORGANISATION_ADDONS, portalOutdated, type AddonKey } from "./billing.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";
import { orgAudit } from "./org-audit.js";
import { planInForceSql } from "./time/customer.js";

/** Runs given by the platform's team: valid 12 months, like a pack bought (the portal's addRunCredit). */
export const GiveRuns = z.object({
  runs: z.int().min(1).max(10_000),
  note: z.string().trim().min(1).max(500),
});

/** Add-ons given with a plan set by hand: quantities of recurring add-ons; 0 leaves one out. */
export const GivenAddons = z.partialRecord(z.enum(ORGANISATION_ADDONS), z.int().min(0).max(1000));

/** A run that failed or was cancelled gives its pack's run back (the portal's billing/runs.ts). */
const NOT_COUNTED = ["failed", "cancelled"];

/**
 * Checks add-ons given with a plan against the catalogue (only recurring ones, at most their highest
 * quantity) and leaves out those at 0. Throws portal_outdated where the portal has no catalogue yet.
 */
export async function checkGivenAddons(
  sql: Sql,
  given: z.infer<typeof GivenAddons>,
): Promise<Partial<Record<AddonKey, number>>> {
  if (!(await addonSchema(sql)).catalogue) throw portalOutdated("0441");
  const catalogue = new Map((await addonCatalogue(sql)).map((a) => [a.key, a]));
  const out: Partial<Record<AddonKey, number>> = {};
  for (const key of ORGANISATION_ADDONS) {
    const qty = given[key];
    if (!qty) continue;
    const a = catalogue.get(key);
    if (!a || a.kind !== "recurring")
      throw new AuthError(400, "addon_not_recurring", `${key} isn't billed with a plan, so it can't be given with one`);
    if (qty > a.maxQuantity) throw new AuthError(400, "addon_quantity", `${key} goes up to ${a.maxQuantity}`);
    out[key] = qty;
  }
  return out;
}

const Id = z.object({ id: z.uuid() });

/** The organisation's add-on orders and its packs of course factory runs, with what each pack has left. */
async function ordersAndCredits(sql: Sql, id: string) {
  const rows = await sql<
    {
      id: string;
      addon: string;
      quantity: number;
      amountCents: number | null;
      currency: string;
      status: string;
      stripeLive: boolean;
      message: string;
      createdAt: Date;
      paidAt: Date | null;
    }[]
  >`
        select id, addon, quantity, amount_cents, currency, status, stripe_live, message, created_at, paid_at
        from organisation_addon_orders where tenant_id = ${id} order by created_at desc limit 20`;
  const orders = rows.map((o) => ({
    ...o,
    createdAt: o.createdAt.toISOString(),
    paidAt: o.paidAt?.toISOString() ?? null,
  }));
  // As the portal counts what a pack has left: its runs less the runs it paid for that went ahead.
  const packs = await sql<
    { id: string; runs: number; left: number; expiresAt: Date; note: string; fromOrder: boolean; createdAt: Date }[]
  >`
        select c.id, c.runs, (c.runs - (select count(*) from organisation_run_credit_uses u join kit_jobs j on j.id = u.job_id
          where u.credit_id = c.id and not (j.status = any(${NOT_COUNTED}))))::int as left, c.expires_at, c.note, c.order_id is not null as from_order, c.created_at
        from organisation_run_credits c where c.tenant_id = ${id} and c.expires_at > now() order by c.expires_at, c.created_at`;
  const runCredits = {
    left: packs.reduce((n, p) => n + Math.max(0, p.left), 0),
    packs: packs.map((p) => ({
      ...p,
      left: Math.max(0, p.left),
      expiresAt: p.expiresAt.toISOString(),
      createdAt: p.createdAt.toISOString(),
    })),
  };
  return { orders, runCredits };
}

/** What the organisation has of the add-ons; each part null while the portal doesn't keep it yet. */
async function addonsView(sql: Sql, id: string) {
  const schema = await addonSchema(sql);
  const catalogue = schema.catalogue ? await addonCatalogue(sql) : null;
  const [manual] = schema.catalogue
    ? await sql<{ plan: string; addons: Record<string, number> }[]>`
      select plan, addons from organisation_plans p where tenant_id = ${id} and ${planInForceSql(sql, "p")}`
    : [];
  const { orders, runCredits } = schema.orders ? await ordersAndCredits(sql, id) : { orders: null, runCredits: null };
  return {
    catalogue:
      catalogue?.map((a) => ({
        key: a.key,
        kind: a.kind,
        maxQuantity: a.maxQuantity,
        plans: a.plans,
        published: a.published,
      })) ?? null,
    manual: manual ? { plan: manual.plan, addons: manual.addons } : null,
    orders,
    runCredits,
  };
}

/** The console's routes for an organisation's add-ons and the course factory runs the team gives. */
export function addonRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);

  const tenant = async (id: string) => {
    const [t] = await sql`select 1 from tenants where id = ${id}`;
    if (!t) throw new AuthError(404, "not_found", "no such organisation");
  };

  const view = (id: string) => addonsView(sql, id);

  app.get<{ Params: { id: string } }>(
    "/api/organisations/:id/addons",
    { preHandler: guard("organisations.plan", "read") },
    async (req) => {
      const { id } = Id.parse(req.params);
      await tenant(id);
      return view(id);
    },
  );

  /** Course factory runs the platform's team gives (a goodwill, a contract): a pack of its own, valid 12 months. */
  app.post<{ Params: { id: string } }>(
    "/api/organisations/:id/run-credits",
    { preHandler: guard("organisations.plan", "write") },
    async (req, reply) => {
      const { id } = Id.parse(req.params);
      const body = GiveRuns.parse(req.body);
      await tenant(id);
      if (!(await addonSchema(sql)).orders) throw portalOutdated("0443");
      const [made] = await sql<
        { id: string; expiresAt: Date }[]
      >`insert into organisation_run_credits (tenant_id, runs, expires_at, note)
      values (${id}, ${body.runs}, now() + interval '12 months', ${body.note}) returning id, expires_at`;
      await orgAudit(sql, { tenantId: id, staff: req.staff! }, "run_credits_given", `run_credits:${made!.id}`, {
        runs: body.runs,
        note: body.note,
      });
      await auth.audit(
        req.staff!.id,
        "organisation_run_credits_given",
        { id, credit: made!.id, runs: body.runs, note: body.note },
        req.ip,
      );
      return reply.status(201).send(await view(id));
    },
  );
}
