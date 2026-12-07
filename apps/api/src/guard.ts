import type { FastifyReply, FastifyRequest } from "fastify";
import type { Role } from "./auth.js";
import { may, type Fn, type Mode, type RouteAccess } from "./permissions.js";

type Guard = ((req: FastifyRequest, reply: FastifyReply) => Promise<FastifyReply | undefined>) & {
  access: RouteAccess;
};

/**
 * A route for team members whose roles may read (or change) a function (permissions.ts); others get
 * 401 or 403. The guard carries its function, so the MCP endpoint lists exactly the tools whose routes
 * would let the token's team member in, and test/route-access.json holds who may call each route.
 */
export const guard = (fn: Fn, mode: Mode = "read", message = "your roles don't include this"): Guard =>
  Object.assign(
    async (req: FastifyRequest, reply: FastifyReply) => {
      if (!req.staff) return reply.code(401).send({ error: "unauthenticated", message: "sign in first" });
      if (!may(req.staff.roles, fn, mode)) return reply.code(403).send({ error: "forbidden", message });
    },
    { access: { fn, mode } },
  );

/** A function's two guards, to read and to change, as route options. */
export const guards = (fn: Fn) => ({
  read: { preHandler: guard(fn, "read") },
  write: { preHandler: guard(fn, "write") },
});

/** What the whole watching team reads: attention, the server's state, the log. */
export const watch: Guard = guard("watch");

/**
 * The course factory's own lists (the portal's guards.roles([...]) on its kit and commons routes):
 * reviewers read what they approve, auditors read along; reviewers approve and block, but don't
 * change kits (that is the courses area's writers). As permissions.ts's kits.review.
 */
export const reviewReaders = ["admin", "content", "auditor", "reviewer"] as const satisfies readonly Role[];
export const reviewers = ["admin", "content", "reviewer"] as const satisfies readonly Role[];
export const reviewRead = (): Guard => guard("kits.review");
export const review = (): Guard => guard("kits.review", "write", "only the platform's reviewers decide this");

/** The access a route's guard carries, or null for a route without one of these guards. */
export function accessOf(preHandler: unknown): RouteAccess | null {
  for (const h of Array.isArray(preHandler) ? preHandler : [preHandler]) {
    const a = (h as Partial<Guard> | undefined)?.access;
    if (a) return a;
  }
  return null;
}
