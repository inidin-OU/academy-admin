/** A topic's competency graph. */
import { AuthError } from "../auth.js";
import type { Sql } from "../db.js";
import { graphProblem, type KitCompetencyInput, type KitLevel } from "../kits-catalog.js";
import { topicOf } from "./topics.js";

interface CompetencyRow {
  id: string;
  key: string;
  title: string;
  observable: string;
  level: KitLevel;
  mandatory: boolean;
  evidence: string;
  requires: string[];
}

export const competencyRows = (sql: Sql, topicId: string) => sql<CompetencyRow[]>`
  select c.id, c.key, c.title, c.observable, c.level, c.mandatory, c.evidence,
         coalesce((select array_agg(r.key order by r.position) from kit_competency_requires q join kit_competencies r on r.id = q.requires_id
                    where q.competency_id = c.id), '{}') as requires
  from kit_competencies c where c.topic_id = ${topicId} order by c.position`;

/** Replaces the topic's graph. Keys stay stable; one left out goes, unless a block or milestone still uses it. */
export async function saveCompetencies(sql: Sql, topicId: string, competencies: KitCompetencyInput[]): Promise<void> {
  await topicOf(sql, topicId);
  const problem = graphProblem(competencies);
  if (problem) throw new AuthError(400, "kit_graph_invalid", problem);
  const keys = competencies.map((c) => c.key);
  const inUse = await sql<{ key: string }[]>`
    select distinct c.key from kit_competencies c
    where c.topic_id = ${topicId} and not (c.key = any(${keys}::text[]))
      and (exists (select 1 from kit_block_competencies b where b.competency_id = c.id)
           or exists (select 1 from kit_milestone_competencies m where m.competency_id = c.id))
    order by c.key`;
  if (inUse.length > 0)
    throw new AuthError(
      409,
      "kit_competency_in_use",
      `still used by a block or milestone: ${inUse.map((r) => r.key).join(", ")}`,
      { keys: inUse.map((r) => r.key) },
    );
  await sql.begin(async (tx) => {
    await tx`delete from kit_competencies where topic_id = ${topicId} and not (key = any(${keys}::text[]))`;
    for (const [position, c] of competencies.entries()) {
      await tx`
        insert into kit_competencies (topic_id, key, title, observable, level, mandatory, evidence, position)
        values (${topicId}, ${c.key}, ${c.title}, ${c.observable}, ${c.level}, ${c.mandatory}, ${c.evidence}, ${position})
        on conflict (topic_id, key) do update set title = excluded.title, observable = excluded.observable, level = excluded.level,
          mandatory = excluded.mandatory, evidence = excluded.evidence, position = excluded.position`;
    }
    await tx`delete from kit_competency_requires where competency_id in (select id from kit_competencies where topic_id = ${topicId})`;
    for (const c of competencies) {
      if (c.requires.length === 0) continue;
      await tx`
        insert into kit_competency_requires (competency_id, requires_id)
        select c.id, r.id from kit_competencies c join kit_competencies r on r.topic_id = c.topic_id and r.key = any(${c.requires}::text[])
        where c.topic_id = ${topicId} and c.key = ${c.key}`;
    }
    await tx`update kit_topics set updated_at = now() where id = ${topicId}`;
  });
}

/** Ids of the topic's competencies by key; unknown keys are refused. */
export async function competencyIds(sql: Sql, topicId: string, keys: readonly string[]): Promise<Map<string, string>> {
  const rows = await sql<
    { id: string; key: string }[]
  >`select id, key from kit_competencies where topic_id = ${topicId} and key = any(${[...keys]}::text[])`;
  const ids = new Map(rows.map((r) => [r.key, r.id]));
  const unknown = [...new Set(keys)].filter((k) => !ids.has(k));
  if (unknown.length > 0)
    throw new AuthError(400, "kit_competency_unknown", `not in the topic's graph: ${unknown.join(", ")}`, {
      keys: unknown,
    });
  return ids;
}
