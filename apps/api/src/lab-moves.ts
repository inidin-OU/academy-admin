import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { AuthError, type Auth, type Staff } from "./auth.js";
import type { Sql } from "./db.js";
import { guard } from "./guard.js";
import { answer, ask, wait, WAIT_MS } from "./platform-jobs.js";

/**
 * Courses keep their lab image version (ADR 0014; the portal's ADR 0517). For a security fix the operator
 * moves every running course to its environment's newest built version on purpose: first the preview (the
 * running class tasks and projects on an older version), then the move. Both are platform jobs the portal
 * runs, since it owns the courses and tells the trainers.
 */

const write = { preHandler: guard("labImages", "write") };
const Reason = z.object({ reason: z.string().trim().min(1).max(500) }).strict();

/** The guard let only a signed-in team member through. */
function staffOf(req: FastifyRequest): Staff {
  if (!req.staff) throw new AuthError(401, "unauthenticated", "sign in first");
  return req.staff;
}

export function labMoveRoutes(app: FastifyInstance, { sql, auth }: { sql: Sql; auth: Auth }) {
  // The preview: asks the portal which running courses are behind (a job, so it is written as one).
  app.post("/api/lab/courses/behind", write, async (req, reply) => {
    const out = answer(await wait(sql, await ask(sql, "lab_courses_behind", {}, staffOf(req)), WAIT_MS));
    return reply.code(out.status).send(out.body);
  });

  app.post("/api/lab/courses/move", write, async (req, reply) => {
    const staff = staffOf(req);
    const { reason } = Reason.parse(req.body);
    const id = await ask(sql, "lab_courses_move", { reason }, staff);
    await auth.audit(staff.id, "lab_courses_move", { reason, job: id }, req.ip);
    const out = answer(await wait(sql, id, WAIT_MS));
    return reply.code(out.status).send(out.body);
  });
}
