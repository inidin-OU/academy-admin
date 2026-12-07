/** Compositions: courses put together from a topic's modules. */
import { AuthError } from "../auth.js";
import type { Sql } from "../db.js";
import type { ComposeItems, KitLanguage, KitPart, KitVariant, KitVersionStatus } from "../kits-catalog.js";
import { blockRows } from "./blocks.js";
import { notFound } from "./common.js";
import { competencyRows } from "./graph.js";
import { moduleRows } from "./module-templates.js";
import { type MilestoneRow, milestoneRows, templateOf } from "./project-templates.js";
import {
  milestoneTexts,
  moduleTexts,
  projectTexts,
  textHash,
  textKey,
  type TopicText,
  translationsOf,
  withTexts,
} from "./topic-texts.js";
import { topicOf } from "./topics.js";

/** A block version or a milestone pinned into a composition. */
type Pin = {
  part: KitPart;
  moduleKey: string | null;
  versionId: string | null;
  milestone: Omit<MilestoneRow, "id"> | null;
};

/** The composition stored as the project's current one, numbered after the last, with its pins in order. */
function storeComposition(
  sql: Sql,
  c0: {
    project: Awaited<ReturnType<typeof templateOf>>;
    topic: Awaited<ReturnType<typeof topicOf>>;
    lang: KitLanguage;
    pins: Pin[];
  },
): Promise<string> {
  const { project, topic, lang, pins } = c0;
  return sql.begin(async (tx) => {
    await tx`select id from kit_projects where id = ${project.id} for update`;
    const [last] = await tx<
      { max: number | null }[]
    >`select max(number)::int as max from kit_compositions where project_id = ${project.id}`;
    await tx`update kit_compositions set status = 'superseded' where project_id = ${project.id} and status = 'current'`;
    const [env] = topic.labEnvironmentId
      ? await tx<
          { id: string }[]
        >`select id from lab_environment_versions where environment_id = ${topic.labEnvironmentId} order by version desc limit 1`
      : [];
    const [c] = await tx<{ id: string }[]>`
      insert into kit_compositions (project_id, number, language, runtime_version, lab_environment_version_id, created_by)
      values (${project.id}, ${(last?.max ?? 0) + 1}, ${lang}, ${topic.runtimeVersion}, ${env?.id ?? null}, null)
      returning id`;
    for (const [position, p] of pins.entries()) {
      await tx`
        insert into kit_composition_items (composition_id, position, part, module_key, block_version_id, milestone)
        values (${c!.id}, ${position}, ${p.part}, ${p.moduleKey}, ${p.versionId}, ${p.milestone ? tx.json(p.milestone as never) : null})`;
    }
    return c!.id;
  }) as Promise<string>;
}

/**
 * Pins a course's composition for a project: each block (or each block of a module) as its newest
 * approved version in the asked variant and language, and the milestones as they are now. In
 * another language than the topic's, refused while a text the learner reads isn't translated.
 */
export async function composeCourse(
  sql: Sql,
  topicId: string,
  projectKey: string,
  items: ComposeItems,
  language?: KitLanguage,
): Promise<string> {
  const topic = await topicOf(sql, topicId);
  const project = await templateOf(sql, topicId, projectKey);
  const milestones = new Map((await milestoneRows(sql, project.id)).map((m) => [m.key, m]));
  const modules = new Map((await moduleRows(sql, topicId)).map((m) => [m.key, m]));
  const blocks = new Map((await blockRows(sql, topicId)).map((b) => [b.key, b]));
  const lang = language ?? topic.language;
  const translated = lang !== topic.language;
  const texts = translated
    ? await translationsOf(sql, topicId, lang)
    : new Map<string, { text: string; sourceHash: string }>();
  const missingTexts: string[] = [];
  const inLanguage = (e: TopicText): string => {
    if (!translated) return e.text;
    const tr = texts.get(textKey(e));
    if (tr && tr.sourceHash === textHash(e.text)) return tr.text;
    missingTexts.push(textKey(e));
    return e.text;
  };
  const pins: Pin[] = [];
  const missing: string[] = [];
  const pinBlock = async (
    part: KitPart,
    key: string,
    moduleKey: string | null,
    variant: KitVariant,
    l: KitLanguage,
  ) => {
    const b = blocks.get(key);
    if (!b) throw new AuthError(400, "kit_block_unknown", `no such block: ${key}`, { keys: [key] });
    const [v] = await sql<{ id: string }[]>`
      select id from kit_block_versions where block_id = ${b.id} and status = 'approved' and variant = ${variant} and language = ${l}
      order by content_version desc limit 1`;
    if (!v) missing.push(`${key} (${variant}, ${l})`);
    else pins.push({ part, moduleKey, versionId: v.id, milestone: null });
  };
  for (const item of items) {
    if ("milestone" in item) {
      const m = milestones.get(item.milestone);
      if (!m) throw new AuthError(400, "kit_milestone_unknown", `the project has no milestone ${item.milestone}`);
      const { id: _id, ...snapshot } = m;
      pins.push({
        part: "project",
        moduleKey: null,
        versionId: null,
        milestone: withTexts(
          snapshot,
          milestoneTexts(`${project.key}/${m.key}`, m).map((e) => [e.field, inLanguage(e)] as const),
        ),
      });
      continue;
    }
    const l = item.language ?? lang;
    const variant = item.variant ?? (l === topic.language ? "base" : "translation");
    if ("module" in item) {
      const m = modules.get(item.module);
      if (!m) throw new AuthError(400, "kit_module_unknown", `no such module: ${item.module}`);
      for (const b of m.blocks) await pinBlock(item.part, b, m.key, variant, l);
    } else await pinBlock(item.part, item.block, null, variant, l);
  }
  if (missing.length > 0)
    throw new AuthError(409, "kit_version_missing", `no approved version of ${missing.join(", ")}`, {
      blocks: missing,
    });
  if (translated) {
    for (const e of projectTexts(project)) inLanguage(e);
    for (const key of new Set(pins.map((p) => p.moduleKey).filter((k): k is string => k !== null)))
      for (const e of moduleTexts(modules.get(key)!)) inLanguage(e);
    if (missingTexts.length > 0) {
      throw new AuthError(
        409,
        "kit_translation_missing",
        `not translated into ${lang} from the text as it is now: ${missingTexts.slice(0, 10).join(", ")}`,
        { language: lang, texts: missingTexts },
      );
    }
  }
  return storeComposition(sql, { project, topic, lang, pins });
}

export async function compositionView(sql: Sql, id: string) {
  const [c] = await sql<
    {
      id: string;
      projectId: string;
      topicId: string;
      number: number;
      status: "current" | "superseded";
      language: KitLanguage;
      runtimeVersion: string | null;
      envVersionId: string | null;
      envKey: string | null;
      envVersion: number | null;
      createdAt: Date;
    }[]
  >`
    select c.id, c.project_id, p.topic_id, c.number, c.status, c.language, c.runtime_version, c.created_at,
           c.lab_environment_version_id as env_version_id, e.key as env_key, v.version as env_version
    from kit_compositions c join kit_projects p on p.id = c.project_id
    left join lab_environment_versions v on v.id = c.lab_environment_version_id
    left join lab_environments e on e.id = v.environment_id
    where c.id = ${id} and p.account_id is null`;
  if (!c) throw notFound("composition");
  const items = await sql<
    {
      position: number;
      part: KitPart;
      moduleKey: string | null;
      milestone: MilestoneRow | null;
      versionId: string | null;
      blockKey: string | null;
      contentVersion: number | null;
      language: KitLanguage | null;
      variant: KitVariant | null;
      status: KitVersionStatus | null;
      teaches: string[];
    }[]
  >`
    select i.position, i.part, i.module_key, i.milestone, v.id as version_id, b.key as block_key, v.content_version, v.language, v.variant, v.status,
           coalesce((select array_agg(k.key order by k.key) from kit_block_competencies bc join kit_competencies k on k.id = bc.competency_id
                      where bc.block_id = b.id and bc.role = 'teaches'), '{}') as teaches
    from kit_composition_items i
    left join kit_block_versions v on v.id = i.block_version_id
    left join kit_blocks b on b.id = v.block_id
    where i.composition_id = ${id} order by i.position`;
  const covered = new Set<string>([
    ...items.flatMap((i) => i.teaches),
    ...items.flatMap((i) => i.milestone?.competencies ?? []),
  ]);
  const mandatory = (await competencyRows(sql, c.topicId)).filter((k) => k.mandatory).map((k) => k.key);
  const used = new Set(items.map((i) => i.moduleKey).filter((k): k is string => k !== null));
  const texts = await translationsOf(sql, c.topicId, c.language);
  const local = (ref: string, field: string, s: string) =>
    texts.get(textKey({ kind: "module", ref, field }))?.text ?? s;
  const modules = (await moduleRows(sql, c.topicId))
    .filter((m) => used.has(m.key))
    .map((m) => ({ key: m.key, title: local(m.key, "title", m.title), goal: local(m.key, "goal", m.goal) }));
  return {
    id: c.id,
    projectId: c.projectId,
    number: c.number,
    status: c.status,
    language: c.language,
    modules,
    runtimeVersion: c.runtimeVersion,
    labEnvironment: c.envVersionId ? { versionId: c.envVersionId, key: c.envKey!, version: c.envVersion! } : null,
    items: items.map((i) => ({
      position: i.position,
      part: i.part,
      module: i.moduleKey,
      block: i.versionId
        ? {
            key: i.blockKey!,
            versionId: i.versionId,
            contentVersion: i.contentVersion!,
            language: i.language!,
            variant: i.variant!,
            status: i.status!,
          }
        : null,
      milestone: i.milestone
        ? {
            key: i.milestone.key,
            title: i.milestone.title,
            goal: i.milestone.goal,
            competencies: i.milestone.competencies,
            tests: i.milestone.tests,
            lesson: i.milestone.lesson ?? null,
          }
        : null,
    })),
    uncovered: mandatory.filter((k) => !covered.has(k)),
    blocked: [...new Set(items.filter((i) => i.status === "blocked").map((i) => i.versionId!))],
    createdAt: c.createdAt.toISOString(),
  };
}
