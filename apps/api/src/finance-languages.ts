import type { Sql } from "./db.js";
import { translationPrices } from "./kits-store.js";

/*
 * What the languages cost and bring (the portal's kits/translate.ts languageFigures, its ADR 0256):
 * characters per learning hour of the topics' approved blocks, course orders per language, in how
 * many languages a topic is there and ordered, and what translations cost in fact. Read from the
 * kits and their jobs only; counted exactly as the portal counts them.
 */

/** In a language course, the parts that are only the language taught (the portal's TAUGHT_ONLY). */
const TAUGHT_ONLY = [/^flashcards\.\d+\.front$/, /^questions\.\d+\.options\.\d+$/];

type Obj = Record<string, any>;
type Part = { path: string; text: string };
const list = (v: unknown): Obj[] => (Array.isArray(v) ? (v as Obj[]) : []);

/** The texts of a block a learner reads (the portal's bodyParts); code, tests, expected output and sources stay out. */
export function bodyParts(b: Obj): Part[] {
  const parts: Part[] = [];
  const add = (path: string, text: unknown) => {
    if (typeof text === "string" && text.trim()) parts.push({ path, text });
  };
  (Array.isArray(b.objectives) ? (b.objectives as unknown[]) : []).forEach((t, i) => add(`objectives.${i}`, t));
  add("explanation", b.explanation);
  list(b.examples).forEach((e, i) => add(`examples.${i}.title`, e.title));
  list(b.exercises).forEach((e, i) => (add(`exercises.${i}.title`, e.title), add(`exercises.${i}.task`, e.task)));
  list(b.mistakes).forEach(
    (m, i) => (
      add(`mistakes.${i}.title`, m.title),
      add(`mistakes.${i}.symptom`, m.symptom),
      add(`mistakes.${i}.fix`, m.fix)
    ),
  );
  list(b.questions).forEach((q, i) => {
    add(`questions.${i}.prompt`, q.prompt);
    (Array.isArray(q.options) ? (q.options as unknown[]) : []).forEach((o, j) => add(`questions.${i}.options.${j}`, o));
    add(`questions.${i}.why`, q.why);
  });
  list(b.flashcards).forEach((f, i) => (add(`flashcards.${i}.front`, f.front), add(`flashcards.${i}.back`, f.back)));
  list(b.claims).forEach((c, i) => add(`claims.${i}.sentence`, c.sentence));
  if (b.script && typeof b.script === "object") add("script.text", (b.script as Obj).text);
  return parts;
}
const partsOf = (b: Obj, taught: string | null) =>
  bodyParts(b).filter((p) => !taught || !TAUGHT_ONLY.some((r) => r.test(p.path)));

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return Math.round(s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2);
};

export async function languageFigures(sql: Sql) {
  const topics = await sql<
    { id: string; language: string; targetLanguage: string | null }[]
  >`select id, language, target_language from kit_topics where archived_at is null`;
  const perHour: number[] = [];
  for (const t of topics) {
    // Each block's newest approved base version.
    const base = await sql<{ blockId: string; body: Obj }[]>`
      select distinct on (b.id) b.id as block_id, v.body
      from kit_blocks b join kit_block_versions v on v.block_id = b.id and v.variant = 'base' and v.status = 'approved'
      where b.topic_id = ${t.id}
      order by b.id, v.content_version desc`;
    if (!base.length) continue;
    const taught = t.targetLanguage ? t.targetLanguage.slice(0, 2) : null;
    const [m] = await sql<
      { minutes: number }[]
    >`select coalesce(sum(minutes), 0)::int as minutes from kit_blocks where id = any(${base.map((b) => b.blockId)}::uuid[])`;
    const chars = base.reduce((n, b) => n + partsOf(b.body ?? {}, taught).reduce((k, p) => k + p.text.length, 0), 0);
    if (m!.minutes > 0) perHour.push(chars / (m!.minutes / 60));
  }

  const orders = await sql<{ language: string; count: number; last30Days: number; done: number }[]>`
    select state->'order'->>'language' as language, count(*)::int as count,
           count(*) filter (where created_at > now() - interval '30 days')::int as last30_days,
           count(*) filter (where status = 'done')::int as done
    from kit_jobs where kind = 'order' and state->'order'->>'language' is not null
    group by 1 order by 2 desc, 1`;

  const counts = await sql<{ available: number; ordered: number }[]>`
    select (select count(distinct l) from (select t.language as l union select v.language from kit_block_versions v join kit_blocks b on b.id = v.block_id
              where b.topic_id = t.id and v.variant = 'translation' and v.status = 'approved') x)::int as available,
           (select count(distinct j.state->'order'->>'language') from kit_jobs j where j.topic_id = t.id and j.kind = 'order')::int as ordered
    from kit_topics t where t.archived_at is null`;
  const bucket = (n: number) => Math.min(4, n) as 1 | 2 | 3 | 4;
  const spread = ([1, 2, 3, 4] as const).map((languages) => ({
    languages,
    available: counts.filter((c) => bucket(Math.max(1, c.available)) === languages).length,
    ordered: counts.filter((c) => c.ordered > 0 && bucket(c.ordered) === languages).length,
  }));

  const translations = await sql<
    { language: string; jobs: number; chars: number; costEur: string; viaModel: number }[]
  >`
    select state->'translate'->>'language' as language, count(*)::int as jobs,
           coalesce(sum((state->'translate'->>'chars')::bigint), 0)::bigint::int as chars,
           coalesce(sum(cost_eur), 0) as cost_eur,
           count(*) filter (where state->'translate'->>'via' = 'model')::int as via_model
    from kit_jobs where kind = 'translate' and status in ('done', 'waiting', 'failed', 'cancelled') and state->'translate'->>'language' is not null
    group by 1 order by 2 desc, 1`;
  const chars = translations.reduce((n, t) => n + t.chars, 0);
  const cost = translations.reduce((n, t) => n + Number(t.costEur), 0);
  return {
    charsPerHour: {
      topics: perHour.length,
      median: median(perHour),
      low: perHour.length ? Math.round(Math.min(...perHour)) : null,
      high: perHour.length ? Math.round(Math.max(...perHour)) : null,
    },
    orders,
    spread,
    translations: translations.map((t) => ({ ...t, costEur: Math.round(Number(t.costEur) * 100) / 100 })),
    // From the pricing table, as the course factory takes it.
    deeplPerMillionEur: (await translationPrices(sql)).deepl,
    actualPerMillionEur: chars > 0 ? Math.round((cost / chars) * 1_000_000 * 100) / 100 : null,
  };
}
