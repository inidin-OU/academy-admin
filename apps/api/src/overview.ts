import type { FastifyInstance } from "fastify";
import type { Db } from "./db.js";
import { guard } from "./guard.js";

/**
 * The platform at a glance, read from the portal's tables (the console's role reads every organisation's rows
 * through its policies: it counts across organisations). Learning figures come from the portal's
 * functions (console_learning_*, portal ADR 0442): the console reads no one's progress. The same figures
 * the portal's platform overview shows.
 */
export function overviewRoutes(app: FastifyInstance, db: Db) {
  const sql = db.core;
  app.get("/api/overview", { preHandler: guard("overview", "read") }, async () => {
    const [totals] = await sql<Record<string, number>[]>`
      select
        (select count(*) from tenants)::int as organisations,
        (select count(*) from users where erased_at is null)::int as people,
        (select count(*) from users where erased_at is null and last_sign_in_at > now() - interval '30 days')::int as active30d,
        (select count(*) from users where erased_at is null and last_sign_in_at is null)::int as invited,
        (select count(*) from users where erased_at is null and not (roles_can(roles, 'teach') or roles_can(roles, 'manageOrg')))::int as learners,
        (select count(*) from users where erased_at is null and (roles_can(roles, 'teach') or roles_can(roles, 'manageOrg')))::int as staff,
        (select count(*) from courses where status = 'published')::int as courses_published,
        (select count(*) from courses where status = 'draft')::int as courses_draft,
        (select enrollments from console_learning_totals()) as enrollments,
        (select lessons_completed from console_learning_totals()) as lessons_completed,
        (select count(*) from console_live_sessions() where started_at is not null)::int as live_sessions,
        (select count(*) from orders where status = 'pending')::int as orders_pending`;
    // The learning weeks are the platform's figures (the portal's ADR 0535, stage 1): console_learning_weeks() cuts
    // them in the session's zone, which the console sets to the platform zone at connect and checks at its start.
    const weeks = await sql<{ week: string; newPeople: number; activeLearners: number; lessonsCompleted: number }[]>`
      select to_char(w.week_start, 'YYYY-MM-DD') as week,
        (select count(*) from users u where u.created_at >= w.week_start and u.created_at < w.week_start + interval '1 week')::int as new_people,
        w.active_learners, w.lessons_completed
      from console_learning_weeks() w order by w.week_start`;
    return { totals, weeks };
  });
}
