/** Module templates of a topic. */
import { AuthError } from "../auth.js";
import type { Sql } from "../db.js";
import type { KitTest } from "../kits-catalog.js";
import { invalid, notFound } from "./common.js";
import { topicOf } from "./topics.js";

interface ModuleRow {
  id: string;
  key: string;
  title: string;
  goal: string;
  finalTask: { title: string; task: string; tests: KitTest[] };
  position: number;
  blocks: string[];
}

export async function saveModule(
  sql: Sql,
  topicId: string,
  key: string,
  body: {
    title: string;
    goal: string;
    blocks: string[];
    finalTask: { title: string; task: string; tests: KitTest[] };
    position: number;
  },
): Promise<void> {
  await topicOf(sql, topicId);
  if (new Set(body.blocks).size !== body.blocks.length) throw invalid("blocks: give each block once");
  const rows = await sql<
    { id: string; key: string }[]
  >`select id, key from kit_blocks where topic_id = ${topicId} and key = any(${body.blocks}::text[])`;
  const ids = new Map(rows.map((r) => [r.key, r.id]));
  const unknown = body.blocks.filter((b) => !ids.has(b));
  if (unknown.length > 0)
    throw new AuthError(400, "kit_block_unknown", `no such block: ${unknown.join(", ")}`, { keys: unknown });
  await sql.begin(async (tx) => {
    const [m] = await tx<{ id: string }[]>`
      insert into kit_modules (topic_id, key, title, goal, final_task, position)
      values (${topicId}, ${key}, ${body.title}, ${body.goal}, ${tx.json(body.finalTask as never)}, ${body.position})
      on conflict (topic_id, key) do update set title = excluded.title, goal = excluded.goal, final_task = excluded.final_task,
        position = excluded.position, updated_at = now()
      returning id`;
    await tx`delete from kit_module_blocks where module_id = ${m!.id}`;
    for (const [position, b] of body.blocks.entries())
      await tx`insert into kit_module_blocks (module_id, block_id, position) values (${m!.id}, ${ids.get(b)!}, ${position})`;
    await tx`update kit_topics set updated_at = now() where id = ${topicId}`;
  });
}

export async function deleteModule(sql: Sql, topicId: string, key: string): Promise<void> {
  const [m] = await sql`delete from kit_modules where topic_id = ${topicId} and key = ${key} returning id`;
  if (!m) throw notFound("module");
}

export const moduleRows = (sql: Sql, topicId: string) => sql<ModuleRow[]>`
  select m.id, m.key, m.title, m.goal, m.final_task, m.position,
         coalesce((select array_agg(b.key order by mb.position) from kit_module_blocks mb join kit_blocks b on b.id = mb.block_id where mb.module_id = m.id), '{}') as blocks
  from kit_modules m where m.topic_id = ${topicId} order by m.position, m.key`;
