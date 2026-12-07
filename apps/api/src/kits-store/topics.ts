/** The platform's topics: create, view, change, pause, remove. */
import { AuthError } from "../auth.js";
import type { Sql } from "../db.js";
import { type KitLanguage, type KitWorkPath, type LabLanguage, UNIT_FRAMEWORK } from "../kits-catalog.js";
import { ensureImage, resolveNow, unpinned } from "../lab-bases.js";
import { envBase, type EnvSpec } from "../lab-catalog.js";
import { loadCatalog } from "../lab-catalog-db.js";
import { iso, notFound } from "./common.js";

export interface PlanSummary {
  goal?: string;
  objectives?: { objectives?: { text: string }[] };
  didactics?: { environment?: { base: string; blocks: string[]; why: string } };
}
interface TopicRow {
  id: string;
  key: string;
  title: string;
  description: string;
  language: KitLanguage;
  labLanguage: LabLanguage | null;
  runtimeVersion: string | null;
  labEnvironmentId: string | null;
  targetLanguage: string | null;
  cefr: string | null;
  plan: PlanSummary | null;
  competencies: number;
  blocks: number;
  approvedBlocks: number;
  archivedAt: Date | null;
  sourcesOnly: boolean;
  updatedAt: Date;
  tenantId: string | null;
  workPath: KitWorkPath;
}

async function topicRows(sql: Sql, id?: string): Promise<TopicRow[]> {
  return sql<TopicRow[]>`
    select t.id, t.key, t.title, t.description, t.language, t.lab_language, t.runtime_version, t.lab_environment_id, t.target_language, t.cefr, t.plan, t.archived_at, t.sources_only, t.updated_at,
           t.tenant_id, t.work_path,
           (select count(*)::int from kit_competencies c where c.topic_id = t.id) as competencies,
           (select count(*)::int from kit_blocks b where b.topic_id = t.id) as blocks,
           (select count(distinct v.block_id)::int from kit_block_versions v join kit_blocks b on b.id = v.block_id
             where b.topic_id = t.id and v.variant = 'base' and v.status = 'approved') as approved_blocks
    from kit_topics t
    where ${id ? sql`t.id = ${id}` : sql`true`} and t.tenant_id is null
    order by t.title`;
}

export const topicSummary = (t: TopicRow) => ({
  id: t.id,
  key: t.key,
  title: t.title,
  workPath: t.workPath,
  language: t.language,
  labLanguage: t.labLanguage,
  runtimeVersion: t.runtimeVersion,
  targetLanguage: t.targetLanguage,
  cefr: t.cefr,
  competencies: t.competencies,
  blocks: t.blocks,
  approvedBlocks: t.approvedBlocks,
  archivedAt: iso(t.archivedAt),
  updatedAt: t.updatedAt.toISOString(),
});

export const topicSummaries = async (sql: Sql) => (await topicRows(sql)).map(topicSummary);

export async function topicOf(sql: Sql, id: string): Promise<TopicRow> {
  const [t] = await topicRows(sql, id);
  if (!t) throw notFound("topic");
  return t;
}

export async function archiveTopic(sql: Sql, id: string, archived: boolean): Promise<void> {
  const [row] =
    await sql`update kit_topics set archived_at = case when ${archived} then coalesce(archived_at, now()) end, updated_at = now() where id = ${id} returning id`;
  if (!row) throw notFound("topic");
}

/** Deleted with its blocks, versions, projects, compositions, jobs and research; not while the factory works on it. */
export async function deleteTopic(sql: Sql, id: string): Promise<{ key: string; title: string }> {
  return sql.begin(async (tx) => {
    const [row] = await tx<
      { key: string; title: string }[]
    >`select key, title from kit_topics where id = ${id} for update`;
    if (!row) throw notFound("topic");
    const [busy] = await tx`select 1 from kit_jobs where topic_id = ${id} and status in ('queued', 'running')`;
    if (busy)
      throw new AuthError(409, "kit_topic_busy", "a job of the topic is working: cancel it or wait until it stops");
    // In this order: the blocks' and milestones' competency links don't cascade from the competencies.
    await tx`delete from kit_projects where topic_id = ${id}`;
    await tx`delete from kit_modules where topic_id = ${id}`;
    await tx`delete from kit_blocks where topic_id = ${id}`;
    await tx`delete from kit_topics where id = ${id}`;
    return row;
  }) as Promise<{ key: string; title: string }>;
}

/** A topic of the platform: always on the public work path. */
export async function createTopic(
  sql: Sql,
  body: {
    key: string;
    title: string;
    description: string;
    language: KitLanguage;
    labLanguage: LabLanguage | null;
    runtimeVersion: string | null;
    targetLanguage: string | null;
    cefr: string | null;
  },
): Promise<string> {
  const [taken] = await sql`select 1 from kit_topics where key = ${body.key} and tenant_id is null`;
  if (taken) throw new AuthError(409, "kit_key_taken", `a topic with the key ${body.key} exists already`);
  const [row] = await sql<{ id: string }[]>`
    insert into kit_topics (key, title, description, language, lab_language, runtime_version, target_language, cefr, created_by, tenant_id, work_path)
    values (${body.key}, ${body.title}, ${body.description}, ${body.language}, ${body.labLanguage}, ${body.runtimeVersion}, ${body.targetLanguage}, ${body.cefr}, null, null, 'public')
    returning id`;
  return row!.id;
}

export interface TopicChange {
  title?: string;
  description?: string;
  labLanguage?: LabLanguage | null;
  runtimeVersion?: string | null;
  labEnvironmentId?: string | null;
  targetLanguage?: string | null;
  cefr?: string | null;
  sourcesOnly?: boolean;
}

export async function updateTopic(sql: Sql, id: string, body: TopicChange): Promise<void> {
  const t = await topicOf(sql, id);
  let labLanguage = body.labLanguage === undefined ? t.labLanguage : body.labLanguage;
  let runtimeVersion = body.runtimeVersion === undefined ? t.runtimeVersion : body.runtimeVersion;
  if (body.labEnvironmentId) {
    const env = await labEnvironment(sql, body.labEnvironmentId);
    const base = envBase(env.base, await loadCatalog(sql));
    if (!base)
      throw new AuthError(
        409,
        "kit_environment_unknown_base",
        `the environment's base ${env.base} is not in the catalogue`,
      );
    // The workplace lab (the portal's ADR 0549) runs no code examples: no topic is practised in it.
    if (base.language === "workplace" || (labLanguage && labLanguage !== base.language))
      throw new AuthError(
        409,
        "kit_environment_language",
        `the environment runs ${base.language}, the topic is practised in ${labLanguage ?? "code"}`,
      );
    labLanguage ??= base.language;
    runtimeVersion ??= base.version;
  }
  await sql`
    update kit_topics set
      title = ${body.title ?? t.title},
      description = ${body.description ?? t.description},
      lab_language = ${labLanguage},
      runtime_version = ${runtimeVersion},
      lab_environment_id = ${body.labEnvironmentId === undefined ? t.labEnvironmentId : body.labEnvironmentId},
      target_language = ${body.targetLanguage === undefined ? t.targetLanguage : body.targetLanguage},
      cefr = ${body.cefr === undefined ? t.cefr : body.cefr},
      sources_only = ${body.sourcesOnly ?? t.sourcesOnly},
      updated_at = now()
    where id = ${id}`;
}

interface LabEnvironmentView {
  id: string;
  key: string;
  title: string;
  versionId: string;
  version: number;
  base: string;
  blocks: string[];
  imageStatus: "pending" | "building" | "ready" | "failed";
  /** Its image names a base no active node ran yet (the portal pins it at its next refresh, ADR 0020). */
  unpinned: boolean;
}

/** A platform lab environment with its latest version and image, for a topic. */
export async function labEnvironment(sql: Sql, id: string): Promise<LabEnvironmentView> {
  const [e] = await sql<
    {
      id: string;
      key: string;
      title: string;
      versionId: string;
      version: number;
      spec: { base: string; blocks?: string[] };
      imageStatus: LabEnvironmentView["imageStatus"] | null;
      dockerfile: string | null;
    }[]
  >`
    select e.id, e.key, e.title, v.id as version_id, v.version, v.spec, i.status as image_status, i.dockerfile
    from lab_environments e
    join lateral (select id, version, spec, hash from lab_environment_versions where environment_id = e.id order by version desc limit 1) v on true
    left join lab_environment_images i on i.hash = v.hash
    where e.id = ${id} and e.tenant_id is null`;
  if (!e) throw new AuthError(404, "not_found", "no such platform lab environment");
  return {
    id: e.id,
    key: e.key,
    title: e.title,
    versionId: e.versionId,
    version: e.version,
    base: e.spec.base,
    blocks: e.spec.blocks ?? [],
    imageStatus: e.imageStatus ?? "pending",
    unpinned: e.dockerfile !== null && unpinned(e.dockerfile),
  };
}

/** The platform environment whose latest version is exactly this choice (base and the same building blocks). */
async function matchingEnvironment(sql: Sql, choice: { base: string; blocks: string[] }): Promise<string | null> {
  const want = JSON.stringify([...new Set(choice.blocks)].sort());
  const rows = await sql<{ id: string; spec: { base: string; blocks?: string[] } }[]>`
    select e.id, v.spec from lab_environments e
    join lateral (select spec from lab_environment_versions where environment_id = e.id order by version desc limit 1) v on true
    where e.tenant_id is null order by e.template desc, e.created_at`;
  return (
    rows.find((r) => r.spec.base === choice.base && JSON.stringify([...new Set(r.spec.blocks ?? [])].sort()) === want)
      ?.id ?? null
  );
}

/**
 * The topic gets the environment its design chose: the platform's environment with exactly that
 * choice, or a new template made from it (its image waits for the lab's nodes to build it).
 */
export async function environmentFromDesign(sql: Sql, topicId: string): Promise<{ created: boolean }> {
  const topic = await topicOf(sql, topicId);
  const choice = topic.plan?.didactics?.environment;
  if (!choice)
    throw new AuthError(409, "kit_design_without_environment", "the topic's design names no lab environment");
  const base = envBase(choice.base, await loadCatalog(sql));
  if (!base)
    throw new AuthError(
      409,
      "kit_environment_unknown_base",
      `the design's base ${choice.base} is not in the catalogue`,
    );
  let id = await matchingEnvironment(sql, choice);
  const created = !id;
  if (!id) {
    const framework = UNIT_FRAMEWORK[base.key];
    const spec: EnvSpec = {
      base: base.key,
      blocks: choice.blocks,
      resources: "M",
      lifecycle: "session",
      preview: base.preview,
      tests: [
        ...base.tests,
        ...(framework && choice.blocks.includes(framework) ? (["unit-junit"] as const) : []),
        "static",
      ],
    };
    const resolution = await resolveNow(sql, spec);
    const key = `kit-${topic.key}`.slice(0, 60);
    id = (await sql.begin(async (tx) => {
      const [env] = await tx<{ id: string }[]>`
        insert into lab_environments (tenant_id, key, title, description, template, created_by)
        values (null, ${key}, ${topic.title}, ${choice.why}, true, null) on conflict do nothing returning id`;
      if (!env) throw new AuthError(409, "env_key_taken", `there is an environment ${key} already`);
      await tx`insert into lab_environment_versions (environment_id, version, spec, resolution, hash)
        values (${env.id}, 1, ${tx.json(spec as never)}, ${tx.json(resolution as never)}, ${resolution.hash})`;
      await ensureImage(tx as unknown as Sql, resolution);
      return env.id;
    })) as string;
  }
  await updateTopic(sql, topicId, { labEnvironmentId: id });
  return { created };
}
