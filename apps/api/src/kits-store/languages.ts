/** A topic in other languages. */
import { AuthError } from "../auth.js";
import type { Sql } from "../db.js";
import {
  type ComposeItems,
  type KitBlockBody,
  type KitLanguage,
  kitLanguages,
  type KitProjectLesson,
} from "../kits-catalog.js";
import { invalid, notFound } from "./common.js";
import { composeCourse } from "./compositions.js";
import { milestoneTexts, moduleTexts, projectTexts, textHash, textKey, type TopicText } from "./topic-texts.js";

/**
 * Per million characters, in EUR: DeepL, the sense check, a language course's explanations written
 * anew. From the pricing table both repositories read (pricing_costs, Finance → Pricing; the portal's
 * kits/translate.ts does the same); these are its seeded values, for a key it lacks.
 */
const TRANSLATION_PRICES = { deepl: 0, check: 0, adapt: 0 } as const;

/** The translation prices per million characters: the pricing table's, else the seeded ones. */
export async function translationPrices(sql: Sql): Promise<{ deepl: number; check: number; adapt: number }> {
  const [row] = await sql<{ deepl: string | null; check: string | null; adapt: string | null }[]>`
    select costs->>'deeplPerMillionChars' as deepl, costs->>'translationCheckPerMillionChars' as check, costs->>'languageAdaptPerMillionChars' as adapt
    from pricing_costs limit 1`;
  const pick = (v: string | null | undefined, d: number) =>
    Number.isFinite(Number(v)) && v !== null && v !== undefined && Number(v) >= 0 ? Number(v) : d;
  return {
    deepl: pick(row?.deepl, TRANSLATION_PRICES.deepl),
    check: pick(row?.check, TRANSLATION_PRICES.check),
    adapt: pick(row?.adapt, TRANSLATION_PRICES.adapt),
  };
}
const TAUGHT_ONLY = [/^flashcards\.\d+\.front$/, /^questions\.\d+\.options\.\d+$/];
const teachesLanguage = (t: { targetLanguage: string | null }): t is { targetLanguage: string } => !!t.targetLanguage;

/** The texts of a block a learner reads; code, tests, expected output and sources stay. */
function bodyParts(b: KitBlockBody): { path: string; text: string }[] {
  const parts: { path: string; text: string }[] = [];
  const add = (path: string, s: string | undefined) => {
    if (s?.trim()) parts.push({ path, text: s });
  };
  b.objectives.forEach((s, i) => add(`objectives.${i}`, s));
  add("explanation", b.explanation);
  b.examples.forEach((e, i) => add(`examples.${i}.title`, e.title));
  b.exercises.forEach((e, i) => (add(`exercises.${i}.title`, e.title), add(`exercises.${i}.task`, e.task)));
  b.mistakes.forEach(
    (m, i) => (
      add(`mistakes.${i}.title`, m.title),
      add(`mistakes.${i}.symptom`, m.symptom),
      add(`mistakes.${i}.fix`, m.fix)
    ),
  );
  b.questions.forEach((q, i) => {
    add(`questions.${i}.prompt`, q.prompt);
    q.options.forEach((o, j) => add(`questions.${i}.options.${j}`, o));
    add(`questions.${i}.why`, q.why);
  });
  b.flashcards.forEach((f, i) => (add(`flashcards.${i}.front`, f.front), add(`flashcards.${i}.back`, f.back)));
  b.claims.forEach((c, i) => add(`claims.${i}.sentence`, c.sentence));
  if (b.script) add("script.text", b.script.text);
  return parts;
}
const partsOf = (b: KitBlockBody, taught: string | null) =>
  bodyParts(b).filter((p) => !taught || !TAUGHT_ONLY.some((r) => r.test(p.path)));

interface BaseRow {
  blockId: string;
  key: string;
  versionId: string;
  body: KitBlockBody;
}
/** Each block's newest approved base version: the original a translation comes from. */
export const bases = (sql: Sql, topicId: string) => sql<BaseRow[]>`
  select distinct on (b.id) b.id as block_id, b.key, v.id as version_id, v.body
  from kit_blocks b join kit_block_versions v on v.block_id = b.id and v.variant = 'base' and v.status = 'approved'
  where b.topic_id = ${topicId} order by b.id, v.content_version desc`;

type BlockState = "current" | "draft" | "stale" | "missing";

async function topicTexts(sql: Sql, topicId: string): Promise<TopicText[]> {
  const [topic] = await sql<
    { title: string; description: string }[]
  >`select title, description from kit_topics where id = ${topicId}`;
  if (!topic) throw notFound("topic");
  const out: TopicText[] = [];
  const add = (kind: TopicText["kind"], ref: string, field: string, s: unknown) => {
    if (typeof s === "string" && s.trim()) out.push({ kind, ref, field, text: s });
  };
  add("topic", "", "title", topic.title);
  add("topic", "", "description", topic.description);
  for (const c of await sql<
    { key: string; title: string; observable: string; evidence: string }[]
  >`select key, title, observable, evidence from kit_competencies where topic_id = ${topicId}`) {
    add("competency", c.key, "title", c.title);
    add("competency", c.key, "observable", c.observable);
    add("competency", c.key, "evidence", c.evidence);
  }
  for (const m of await sql<
    { key: string; title: string; goal: string; finalTask: { title?: string; task?: string } }[]
  >`select key, title, goal, final_task from kit_modules where topic_id = ${topicId}`)
    out.push(...moduleTexts(m));
  for (const p of await sql<
    { id: string; key: string; title: string; summary: string; spec: string }[]
  >`select id, key, title, summary, spec from kit_projects where topic_id = ${topicId} and account_id is null`) {
    out.push(...projectTexts(p));
    for (const m of await sql<
      { key: string; title: string; goal: string; lesson: Partial<KitProjectLesson> | null }[]
    >`select key, title, goal, lesson from kit_milestones where project_id = ${p.id}`) {
      out.push(...milestoneTexts(`${p.key}/${m.key}`, m));
    }
  }
  return out;
}

/** Where every other language of a topic stands, with what translating the rest would cost about. */
export async function translationsView(sql: Sql, topicId: string) {
  const [topic] = await sql<
    { language: KitLanguage; targetLanguage: string | null }[]
  >`select language, target_language from kit_topics where id = ${topicId}`;
  if (!topic) throw notFound("topic");
  const [d] = await sql<{ on: boolean }[]>`select exists (select 1 from platform_deepl) as on`;
  const taught = teachesLanguage(topic) ? topic.targetLanguage.slice(0, 2) : null;
  const base = await bases(sql, topicId);
  const texts = await topicTexts(sql, topicId);
  const rows = await sql<
    { blockId: string; language: KitLanguage; id: string; basedOn: string; status: string; reviewed: boolean }[]
  >`
    select v.block_id, v.language, v.id, v.based_on, v.status, (v.checks ? 'review') as reviewed
    from kit_block_versions v join kit_blocks b on b.id = v.block_id
    where b.topic_id = ${topicId} and v.variant = 'translation' and v.status <> 'blocked'`;
  const done = await sql<
    { language: KitLanguage; kind: TopicText["kind"]; ref: string; field: string; sourceHash: string }[]
  >`
    select language, kind, ref, field, source_hash from kit_translations where topic_id = ${topicId}`;
  const running = new Set(
    (
      await sql<{ language: string }[]>`
    select state->'translate'->>'language' as language from kit_jobs where topic_id = ${topicId} and kind = 'translate' and status in ('queued', 'running', 'waiting')`
    ).map((r) => r.language),
  );
  const prices = await translationPrices(sql);
  const perChar = ((taught ? prices.adapt : prices.deepl) + prices.check) / 1_000_000;
  const sizeOf = (b: BaseRow) => partsOf(b.body, taught).reduce((n, p) => n + p.text.length, 0);
  const languages = kitLanguages
    .filter((l) => l !== topic.language && l !== taught)
    .map((language) => {
      const state = (b: BaseRow): { state: BlockState; checked: boolean } => {
        const mine = rows.filter((r) => r.blockId === b.blockId && r.language === language);
        const onNewest = mine.find((r) => r.basedOn === b.versionId);
        return {
          state: onNewest ? (onNewest.status === "approved" ? "current" : "draft") : mine.length ? "stale" : "missing",
          checked: onNewest?.reviewed ?? false,
        };
      };
      const count = (s: BlockState) => base.filter((b) => state(b).state === s).length;
      const mine = new Map(done.filter((x) => x.language === language).map((x) => [textKey(x), x.sourceHash]));
      const stale: TopicText[] = [];
      const missing: TopicText[] = [];
      let current = 0;
      for (const e of texts) {
        const h = mine.get(textKey(e));
        if (h === undefined) missing.push(e);
        else if (h !== textHash(e.text)) stale.push(e);
        else current++;
      }
      const todo = base.filter((b) => {
        const s = state(b);
        return s.state === "missing" || s.state === "stale" || (s.state === "draft" && !s.checked);
      });
      const chars =
        todo.reduce((n, b) => n + sizeOf(b), 0) + [...stale, ...missing].reduce((n, e) => n + e.text.length, 0);
      return {
        language,
        blocks: { current: count("current"), draft: count("draft"), stale: count("stale"), missing: count("missing") },
        texts: { current, stale: stale.length, missing: missing.length },
        estimate: { chars, eur: Math.round(chars * perChar * 100) / 100 },
        running: running.has(language),
      };
    });
  return {
    language: topic.language,
    deepl: d?.on ?? false,
    via: taught ? "model" : "deepl",
    translatable: base.length,
    languages,
  };
}

/** A translation job for one language of a topic (and courses it composes at its end). */
export async function startKitTranslation(
  sql: Sql,
  topicId: string,
  body: { language: KitLanguage; costCap: number },
  then: { projectKey: string; items: ComposeItems }[] = [],
): Promise<string> {
  const [topic] = await sql<
    { language: KitLanguage; targetLanguage: string | null }[]
  >`select language, target_language from kit_topics where id = ${topicId}`;
  if (!topic) throw notFound("topic");
  if (body.language === topic.language) throw invalid("language: the topic is written in it already");
  if (teachesLanguage(topic) && topic.targetLanguage.slice(0, 2) === body.language)
    throw new AuthError(409, "kit_translation_language_taught", "a course is not explained in the language it teaches");
  const [busy] =
    await sql`select 1 from kit_jobs where topic_id = ${topicId} and kind = 'translate' and status in ('queued', 'running', 'waiting') and state->'translate'->>'language' = ${body.language}`;
  if (busy) throw new AuthError(409, "kit_job_running", `a translation into ${body.language} is running already`);
  // oxlint-disable-next-line unicorn/no-thenable -- the job's stored state names the follow-up languages `then`
  const state = { translate: { language: body.language, ...(then.length ? { then } : {}) } };
  const [job] = await sql<{ id: string }[]>`
    insert into kit_jobs (topic_id, kind, stage, state, cost_cap_eur, stepwise, created_by)
    values (${topicId}, 'translate', 'collect', ${sql.json(state as never)}, ${body.costCap}, false, null)
    returning id`;
  return job!.id;
}

/** What to compose in a language: the items, the language, and the cost cap of a translation it may need. */
export interface ComposeOrder {
  items: ComposeItems;
  language: KitLanguage;
  costCap: number;
}

/** composeInLanguage's work: composes right away, else starts the translation that composes at its end. */
export async function composeInLanguageWith(
  sql: Sql,
  topicId: string,
  projectKey: string,
  order: ComposeOrder,
): Promise<{ compositionId: string } | { jobId: string }> {
  const { items, language, costCap } = order;
  try {
    return { compositionId: await composeCourse(sql, topicId, projectKey, items, language) };
  } catch (e) {
    if (!(e instanceof AuthError) || !["kit_version_missing", "kit_translation_missing"].includes(e.code)) throw e;
    const [topic] = await sql<{ language: KitLanguage }[]>`select language from kit_topics where id = ${topicId}`;
    if (!topic || topic.language === language) throw e;
    const approved = new Set((await bases(sql, topicId)).map((b) => b.key));
    const blocks = ((e.extra?.blocks as string[] | undefined) ?? []).map((b) => b.split(" (")[0]!);
    if (blocks.some((k) => !approved.has(k))) throw e;
    return { jobId: await startKitTranslation(sql, topicId, { language, costCap }, [{ projectKey, items }]) };
  }
}
