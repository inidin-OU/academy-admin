/** Project templates of a topic. */
import { AuthError } from "../auth.js";
import type { Sql } from "../db.js";
import { type KitAuthor, type KitProjectLesson, type KitTest, projectGaps, referenceStates } from "../kits-catalog.js";
import { invalid, iso, notFound } from "./common.js";
import { competencyIds } from "./graph.js";
import { topicOf } from "./topics.js";

interface ProjectRow {
  id: string;
  key: string;
  title: string;
  summary: string;
  spec: string;
  authors: { code?: KitAuthor; tests?: KitAuthor };
  path: unknown;
  status: "draft" | "approved";
  approvedAt: Date | null;
  updatedAt: Date;
  milestones: number;
}
export interface MilestoneRow {
  id: string;
  key: string;
  title: string;
  goal: string;
  tests: KitTest[];
  lesson: KitProjectLesson | null;
  competencies: string[];
}

/** The platform's templates of a topic; a person's own projects (account_id) are never shown. */
export const templateRows = (sql: Sql, topicId: string, key?: string) => sql<ProjectRow[]>`
  select p.id, p.key, p.title, p.summary, p.spec, p.authors, p.path, p.status, p.approved_at, p.updated_at,
         (select count(*)::int from kit_milestones m where m.project_id = p.id) as milestones
  from kit_projects p where p.topic_id = ${topicId} and p.account_id is null and ${key ? sql`p.key = ${key}` : sql`true`}
  order by p.title`;

export const milestoneRows = (sql: Sql, projectId: string) => sql<MilestoneRow[]>`
  select m.id, m.key, m.title, m.goal, m.tests, m.lesson,
         coalesce((select array_agg(c.key order by c.position) from kit_milestone_competencies mc join kit_competencies c on c.id = mc.competency_id
                    where mc.milestone_id = m.id), '{}') as competencies
  from kit_milestones m where m.project_id = ${projectId} order by m.position`;

export const projectSummary = (p: ProjectRow) => ({
  id: p.id,
  key: p.key,
  title: p.title,
  status: p.status,
  milestones: p.milestones,
  updatedAt: p.updatedAt.toISOString(),
});

export async function templateOf(sql: Sql, topicId: string, key: string): Promise<ProjectRow> {
  const [p] = await templateRows(sql, topicId, key);
  if (!p) throw notFound("project template");
  return p;
}

export async function projectView(sql: Sql, topicId: string, key: string) {
  const p = await templateOf(sql, topicId, key);
  const milestones = await milestoneRows(sql, p.id);
  const references = referenceStates(milestones.map((m) => m.lesson));
  const compositions = await sql<{ id: string; number: number; status: "current" | "superseded"; createdAt: Date }[]>`
    select id, number, status, created_at from kit_compositions where project_id = ${p.id} order by number desc`;
  return {
    ...projectSummary(p),
    summary: p.summary,
    spec: p.spec,
    authors: p.authors,
    milestoneList: milestones.map(({ key: k, title, goal, competencies, tests, lesson }, i) => ({
      key: k,
      title,
      goal,
      competencies,
      tests,
      lesson,
      reference: references[i] ?? null,
    })),
    path: p.path,
    gaps: projectGaps(milestones, p.authors),
    approvedAt: iso(p.approvedAt),
    compositions: compositions.map((c) => ({
      id: c.id,
      number: c.number,
      status: c.status,
      createdAt: c.createdAt.toISOString(),
    })),
  };
}

/** Saves a project template; a change takes back its approval. */
export async function saveProject(
  sql: Sql,
  topicId: string,
  key: string,
  body: {
    title: string;
    summary: string;
    spec: string;
    authors: { code?: KitAuthor; tests?: KitAuthor };
    path?: unknown;
    milestones: {
      key: string;
      title: string;
      goal: string;
      competencies: string[];
      tests: KitTest[];
      lesson?: KitProjectLesson;
    }[];
  },
): Promise<void> {
  await topicOf(sql, topicId);
  const keys = body.milestones.map((m) => m.key);
  if (new Set(keys).size !== keys.length) throw invalid("milestones: give each key once");
  const ids = await competencyIds(
    sql,
    topicId,
    body.milestones.flatMap((m) => m.competencies),
  );
  await sql.begin(async (tx) => {
    const [existing] = await tx<
      { id: string }[]
    >`select id from kit_projects where topic_id = ${topicId} and account_id is null and key = ${key}`;
    let projectId: string;
    if (existing) {
      projectId = existing.id;
      await tx`
        update kit_projects set title = ${body.title}, summary = ${body.summary}, spec = ${body.spec}, authors = ${tx.json(body.authors as never)},
          path = coalesce(${body.path ? tx.json(body.path as never) : null}, path),
          status = 'draft', approved_by = null, approved_at = null, updated_at = now()
        where id = ${projectId}`;
      await tx`delete from kit_milestones where project_id = ${projectId}`;
    } else {
      const [p] = await tx<{ id: string }[]>`
        insert into kit_projects (topic_id, key, title, summary, spec, authors, path)
        values (${topicId}, ${key}, ${body.title}, ${body.summary}, ${body.spec}, ${tx.json(body.authors as never)}, ${body.path ? tx.json(body.path as never) : null})
        returning id`;
      projectId = p!.id;
    }
    for (const [position, m] of body.milestones.entries()) {
      const [row] = await tx<{ id: string }[]>`
        insert into kit_milestones (project_id, key, position, title, goal, tests, lesson)
        values (${projectId}, ${m.key}, ${position}, ${m.title}, ${m.goal}, ${tx.json(m.tests as never)}, ${m.lesson ? tx.json(m.lesson as never) : null})
        returning id`;
      for (const c of new Set(m.competencies))
        await tx`insert into kit_milestone_competencies (milestone_id, competency_id) values (${row!.id}, ${ids.get(c)!})`;
    }
  });
}

export async function approveProject(sql: Sql, topicId: string, key: string): Promise<void> {
  const view = await projectView(sql, topicId, key);
  if (view.status === "approved") throw new AuthError(409, "kit_project_approved", "the template is approved already");
  if (view.gaps.length > 0)
    throw new AuthError(409, "kit_project_gaps", `not ready: ${view.gaps.join(", ")}`, { gaps: view.gaps });
  await sql`update kit_projects set status = 'approved', approved_by = null, approved_at = now() where id = ${view.id}`;
}
