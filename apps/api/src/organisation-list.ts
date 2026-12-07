import type { Role } from "./auth.js";
import { may, type Fn } from "./permissions.js";

/**
 * The organisations' list for each role, only as far as its functions go (the owner, 29.11.2026: a role
 * that comes to another area's page sees only what it needs there). Everyone who may read the list sees
 * an organisation's name, plan and how many people it has; the other fields belong to a function each.
 */
const FIELDS: [Fn, string[]][] = [
  [
    "organisations",
    [
      "knowledgeSources",
      "knowledgeAllowed",
      "labImagesAllowed",
      "labNodes",
      "knowledgeLimits",
      "knowledgeUsage",
      "companySignIns",
    ],
  ],
  ["organisations.owner", ["owner"]],
  ["organisations.aiQuota", ["aiDailyTokenBudget", "aiDailyBudgetEur", "aiTokensToday", "aiTokens30d"]],
  ["organisations.plan", ["revenue"]],
];

/** The fields someone's roles don't open, taken out of each row. */
export function listFor<T extends Record<string, unknown>>(roles: readonly Role[], rows: T[]): Partial<T>[] {
  const hidden = FIELDS.filter(([fn]) => !may(roles, fn)).flatMap(([, keys]) => keys);
  if (!hidden.length) return rows;
  return rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !hidden.includes(k))) as Partial<T>);
}

/**
 * GET /api/organisations' answer for someone's roles: the list as far as they may see it, the platform's
 * default AI quota for those who see quotas, and whether they may create the organisation of a single instance.
 */
export async function listAnswer<T extends Record<string, unknown>>(
  roles: readonly Role[],
  rows: T[],
  mode: "saas" | "single",
  defaultTokens: () => Promise<number>,
  organisations: () => Promise<number>,
) {
  return {
    organisations: listFor(roles, rows),
    defaultAiDailyTokenBudget: may(roles, "organisations.aiQuota") ? await defaultTokens() : null,
    operationMode: mode,
    canCreate: may(roles, "organisations", "write") && mode === "single" && (await organisations()) === 0,
  };
}
