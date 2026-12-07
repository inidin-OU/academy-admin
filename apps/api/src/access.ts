import type { Role } from "./auth.js";

/** The console's areas, as in the portal's platform area (ADR 0151 there). */
export const AREAS = ["overview", "operations", "support", "courses", "ai", "finance", "team"] as const;
export type Area = (typeof AREAS)[number];

/** Who reads and who acts in each area. Roles add up; everyone sees the overview. */
export const access: Record<Area, { write: readonly Role[]; read: readonly Role[] }> = {
  overview: {
    write: ["admin"],
    read: ["admin", "operations", "ai", "support", "content", "accounting", "auditor", "reviewer"],
  },
  operations: { write: ["admin", "operations"], read: ["admin", "operations", "auditor"] },
  support: { write: ["admin", "support"], read: ["admin", "support", "operations", "auditor"] },
  courses: { write: ["admin", "content"], read: ["admin", "content", "auditor"] },
  // Its own role since migration 0006; operations reads along, as it did when it managed AI.
  ai: { write: ["admin", "ai"], read: ["admin", "ai", "operations", "auditor"] },
  finance: { write: ["admin", "accounting"], read: ["admin", "accounting", "auditor"] },
  team: { write: ["admin"], read: ["admin", "auditor"] },
};

/** What the whole team watches besides its own area: attention, the server's state and the log. */
export const watchers: readonly Role[] = ["admin", "operations", "support", "auditor"];
export const watches = (roles: readonly Role[] | null | undefined) => !!roles?.some((r) => watchers.includes(r));

export const can = (roles: readonly Role[] | null | undefined, area: Area, mode: "read" | "write" = "read"): boolean =>
  !!roles?.some((r) => access[area][mode].includes(r));

/** The areas someone may open, for the menu. */
export const areasOf = (roles: readonly Role[]): Area[] => AREAS.filter((a) => can(roles, a));
