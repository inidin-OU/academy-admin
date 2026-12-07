/** The catalogue of add-ons for organisations: whether the portal keeps it yet, reading and saving it. */
import type { z } from "zod";
import { AuthError } from "../auth.js";
import type { Sql } from "../db.js";
import {
  type AddonKey,
  type AddonKind,
  ORGANISATION_ADDONS,
  orderable,
  type OrganisationAddonInput,
  type PlanKey,
  PRICING_PLANS,
} from "./schemas.js";

// ── Add-ons (the portal's billing/addons.ts and billing/runs.ts) ───────────

/**
 * Which of the portal's add-on tables its database has yet: the catalogue and the add-ons given with a
 * plan (its migration 0441), and orders and packs of factory runs (0443). The console may be deployed
 * before the portal: without them, pages hide the parts and writes answer 409 portal_outdated.
 */
export async function addonSchema(sql: Sql): Promise<{ catalogue: boolean; orders: boolean }> {
  const [r] = await sql<{ catalogue: boolean; orders: boolean }[]>`select
    to_regclass('public.organisation_addons') is not null and exists (select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'organisation_plans' and column_name = 'addons') as catalogue,
    to_regclass('public.organisation_addon_orders') is not null and to_regclass('public.organisation_run_credits') is not null
      and to_regclass('public.organisation_run_credit_uses') is not null as orders`;
  return { catalogue: !!r?.catalogue, orders: !!r?.orders };
}
/** The answer to a write the portal can't keep yet: 409 portal_outdated, naming its migration. */
export const portalOutdated = (migration: string) =>
  new AuthError(
    409,
    "portal_outdated",
    `the portal doesn't keep add-ons for organisations yet (its migration ${migration})`,
  );

type AddonRow = {
  key: AddonKey;
  kind: AddonKind;
  monthlyCents: number | null;
  yearlyCents: number | null;
  onceCents: number | null;
  currency: string;
  effect: Record<string, number>;
  plans: string[];
  maxQuantity: number;
  costCents: number;
  published: boolean;
  updatedAt: Date;
};
/** An add-on as the console shows it: its plans in the price list's order, and whether it can be ordered. */
export type Addon = Omit<AddonRow, "updatedAt" | "plans"> & { plans: PlanKey[]; orderable: boolean; updatedAt: string };

/** The catalogue in the portal's order; keys the console doesn't know (a newer portal's) are left out. */
export async function addonCatalogue(sql: Sql): Promise<Addon[]> {
  const rows = await sql<
    AddonRow[]
  >`select key, kind, monthly_cents, yearly_cents, once_cents, currency, effect, plans, max_quantity, cost_cents, published, updated_at
    from organisation_addons order by position, key`;
  return rows
    .filter((r) => (ORGANISATION_ADDONS as readonly string[]).includes(r.key))
    .map((r) => ({
      ...r,
      plans: PRICING_PLANS.filter((p) => r.plans.includes(p)),
      orderable: orderable(r.key, r.kind),
      updatedAt: r.updatedAt.toISOString(),
    }));
}

/**
 * Saves add-ons of the catalogue. Prices that don't apply to the kind are cleared: a recurring add-on
 * has no price once, the others none per month or year; a recurring one needs its monthly price and
 * one paid once its price (the portal's checks).
 */
export async function saveAddons(
  tx: Sql,
  addons: Partial<Record<AddonKey, z.infer<typeof OrganisationAddonInput>>>,
): Promise<void> {
  const keys = ORGANISATION_ADDONS.filter((k) => addons[k]);
  if (!keys.length) return;
  const kinds = new Map(
    (
      await tx<
        { key: AddonKey; kind: AddonKind }[]
      >`select key, kind from organisation_addons where key = any(${keys}::text[]) for update`
    ).map((r) => [r.key, r.kind]),
  );
  for (const key of keys) {
    const a = addons[key]!,
      kind = kinds.get(key);
    if (!kind) throw new AuthError(404, "not_found", `the portal has no add-on ${key}`);
    const recurring = kind === "recurring";
    if (recurring && a.monthlyCents === null)
      throw new AuthError(400, "addon_price_missing", `${key} is billed with the plan and needs its price per month`);
    if (kind === "one_time" && a.onceCents === null)
      throw new AuthError(400, "addon_price_missing", `${key} is paid once and needs its price`);
    if (a.published && !orderable(key, kind))
      throw new AuthError(
        409,
        "addon_not_orderable",
        `${key} can't be ordered in the portal yet: it can only be given by hand with a plan`,
      );
    await tx`update organisation_addons set monthly_cents = ${recurring ? a.monthlyCents : null}, yearly_cents = ${recurring ? a.yearlyCents : null},
      once_cents = ${recurring ? null : a.onceCents}, effect = ${tx.json(a.effect)}, plans = ${PRICING_PLANS.filter((p) => a.plans.includes(p))}::text[],
      max_quantity = ${a.maxQuantity}, cost_cents = ${a.costCents}, published = ${a.published}, updated_by = null, updated_at = now() where key = ${key}`;
  }
}
