import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { appointable } from "./appointable.js";
import { guard } from "./guard.js";

export const ReferenceAuthor = z.object({
  email: z
    .email()
    .max(320)
    .transform((s) => s.toLowerCase()),
});
const Id = z.object({ id: z.uuid() });

/**
 * The lab's reference authors and their projects (the portal's ADR 0192, 0450). Building a reference
 * project needs the lab's editor and sessions, which are the portal's; so the course team names the
 * platform accounts that build them (`lab_reference_authors`: the lab without Pro, sessions
 * included), sees their projects here and runs the play-throughs on them (lab.ts). The console's
 * people themselves have no portal account.
 */
export function labReferenceRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const read = { preHandler: guard("labReferences", "read") };
  const write = { preHandler: guard("labReferences", "write") };

  const authors = async () => {
    const rows = await sql<{ accountId: string; name: string; email: string; since: Date; projects: number }[]>`
      select a.id as account_id, a.name, a.email, r.granted_at as since,
        (select count(*)::int from lab_projects p where p.account_id = a.id and p.trashed_at is null) as projects
      from lab_reference_authors r join accounts a on a.id = r.account_id order by a.name, a.email`;
    return { authors: rows.map((r) => ({ ...r, since: r.since.toISOString() })) };
  };

  app.get("/api/lab/reference-authors", read, authors);

  app.post("/api/lab/reference-authors", write, async (req) => {
    const { email } = ReferenceAuthor.parse(req.body);
    const acc = await appointable(sql, email);
    await sql`insert into lab_reference_authors (account_id) values (${acc.id}) on conflict do nothing`;
    await auth.audit(req.staff!.id, "lab_reference_author_added", { id: acc.id }, req.ip);
    return authors();
  });

  /** Their projects stay theirs; without the designation they no longer build reference projects. */
  app.delete<{ Params: { id: string } }>("/api/lab/reference-authors/:id", write, async (req) => {
    const { id } = Id.parse(req.params);
    await sql`delete from lab_reference_authors where account_id = ${id}`;
    await auth.audit(req.staff!.id, "lab_reference_author_removed", { id }, req.ip);
    return authors();
  });

  /** The authors' projects: what a play-through can run on (lab.ts, POST /api/lab/playthroughs). */
  app.get("/api/lab/reference-projects", read, async () => {
    const rows = await sql<
      {
        id: string;
        title: string;
        language: string;
        author: string;
        authorEmail: string;
        milestones: number;
        environment: string | null;
        updatedAt: Date;
      }[]
    >`
      select p.id, p.title, p.language, a.name as author, a.email as author_email,
        (select count(*)::int from lab_project_milestones m where m.project_id = p.id) as milestones,
        (select e.title from lab_environment_versions v join lab_environments e on e.id = v.environment_id where v.id = p.environment_version_id) as environment,
        p.updated_at
      from lab_projects p join lab_reference_authors r on r.account_id = p.account_id join accounts a on a.id = p.account_id
      where p.trashed_at is null order by p.updated_at desc limit 200`;
    return { projects: rows.map(({ updatedAt, ...r }) => ({ ...r, updatedAt: updatedAt.toISOString() })) };
  });
}
