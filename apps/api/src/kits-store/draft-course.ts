/** A draft course in the platform's academy. */
import { randomBytes, randomUUID } from "node:crypto";
import { AuthError } from "../auth.js";
import type { Sql } from "../db.js";
import type { KitBlockBody } from "../kits-catalog.js";
import { invalid, notFound } from "./common.js";
import type { PlanSummary } from "./topics.js";

type Words = {
  objectives: string;
  examples: string;
  output: string;
  mistakes: string;
  exercise: string;
  start: string;
  solution: string;
  quiz: string;
};
const WORDS: Record<string, Words> = {
  en: {
    objectives: "You will be able to",
    examples: "Examples",
    output: "Output",
    mistakes: "Common mistakes",
    exercise: "Exercise",
    start: "Starting point",
    solution: "Model solution",
    quiz: "Quiz",
  },
  de: {
    objectives: "Sie können danach",
    examples: "Beispiele",
    output: "Ausgabe",
    mistakes: "Häufige Fehler",
    exercise: "Übung",
    start: "Ausgangspunkt",
    solution: "Musterlösung",
    quiz: "Quiz",
  },
  fr: {
    objectives: "Vous saurez ensuite",
    examples: "Exemples",
    output: "Sortie",
    mistakes: "Erreurs fréquentes",
    exercise: "Exercice",
    start: "Point de départ",
    solution: "Solution type",
    quiz: "Quiz",
  },
  es: {
    objectives: "Después podrá",
    examples: "Ejemplos",
    output: "Salida",
    mistakes: "Errores frecuentes",
    exercise: "Ejercicio",
    start: "Punto de partida",
    solution: "Solución modelo",
    quiz: "Cuestionario",
  },
  it: {
    objectives: "Dopo saprà",
    examples: "Esempi",
    output: "Output",
    mistakes: "Errori frequenti",
    exercise: "Esercizio",
    start: "Punto di partenza",
    solution: "Soluzione modello",
    quiz: "Quiz",
  },
  et: {
    objectives: "Pärast oskate",
    examples: "Näited",
    output: "Väljund",
    mistakes: "Sagedased vead",
    exercise: "Harjutus",
    start: "Lähtepunkt",
    solution: "Näidislahendus",
    quiz: "Test",
  },
};

/** Code in a fence longer than any run of backticks in it. */
const fenced = (code: string, lang = "") => {
  const ticks = "`".repeat(Math.max(3, ...[...code.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${ticks}${lang}\n${code.replace(/\n$/, "")}\n${ticks}`;
};
const fence = (name: string, code: string) =>
  `**${name}**\n\n${fenced(code, name.includes(".") ? (name.split(".").pop() ?? "") : "")}`;

function lessonBody(body: KitBlockBody, w: Words): string {
  const parts = [`**${w.objectives}:**\n\n${body.objectives.map((o) => `- ${o}`).join("\n")}`, body.explanation.trim()];
  if (body.examples.length) {
    parts.push(
      `## ${w.examples}\n\n${body.examples
        .map((e) =>
          [
            `### ${e.title}`,
            ...Object.entries(e.files).map(([n, c]) => fence(n, c)),
            ...(e.expected ? [`${w.output}:\n\n${fenced(e.expected)}`] : []),
          ].join("\n\n"),
        )
        .join("\n\n")}`,
    );
  }
  if (body.mistakes.length)
    parts.push(
      `## ${w.mistakes}\n\n${body.mistakes.map((m) => `**${m.title}**\n\n${m.symptom}\n\n${m.fix}`).join("\n\n")}`,
    );
  return parts.join("\n\n");
}

function exerciseBody(x: KitBlockBody["exercises"][number], w: Words): string {
  const start = Object.entries(x.starter);
  return [
    x.task.trim(),
    ...(start.length ? [`## ${w.start}\n\n${start.map(([n, c]) => fence(n, c)).join("\n\n")}`] : []),
    `## ${w.solution}\n\n${Object.entries(x.solution)
      .map(([n, c]) => fence(n, c))
      .join("\n\n")}`,
  ].join("\n\n");
}

/** The questions of a module's blocks as a quiz's, as the portal's QuizContent keeps them. */
function quizContent(questions: KitBlockBody["questions"]) {
  const list = questions.slice(0, 50).map((q, i) => ({
    id: `q${i + 1}`,
    prompt: q.prompt.slice(0, 1000),
    options: q.options.map((s, o) => ({ id: `o${o + 1}`, text: s.slice(0, 500) })),
    correctOptionIds: q.correct.filter((c) => c < q.options.length).map((c) => `o${c + 1}`),
    explanation: q.why.slice(0, 2000),
  }));
  if (list.some((q) => q.correctOptionIds.length < 1)) throw invalid("a question names no right option");
  return { questions: list, passThreshold: 0.7 };
}

function slugify(title: string): string {
  const s = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return s || "course";
}

/**
 * The platform's own academy, as the portal keeps it per cell (personal_academies). The portal makes
 * it the first time it needs one (an organisation of its own, with the course factory's author);
 * the console doesn't make organisations, so it only finds it.
 */
export async function platformAcademy(sql: Sql, cellId: string): Promise<{ tenantId: string; authorId: string }> {
  const [kept] = await sql<
    { tenantId: string; authorId: string }[]
  >`select tenant_id, author_id from personal_academies where cell_id = ${cellId}`;
  if (!kept)
    throw new AuthError(
      409,
      "kit_academy_missing",
      "the portal hasn't made the platform's academy yet: it does when it first needs it",
    );
  return kept;
}

/**
 * A draft course in the platform's academy from the topic's approved blocks, in the order of its
 * module templates: a lesson per block, its exercises with model solutions, a quiz per module, and
 * the portal's course.created event in its outbox. Blocks without an approved version are named.
 */
export async function courseFromKit(
  sql: Sql,
  topicId: string,
  owner: { tenantId: string; authorId: string },
): Promise<{ courseId: string; lessons: number; skipped: string[] }> {
  const [topic] = await sql<
    { title: string; description: string; language: string; plan: PlanSummary | null }[]
  >`select title, description, language, plan from kit_topics where id = ${topicId}`;
  if (!topic) throw notFound("topic");
  const rows = await sql<
    { moduleTitle: string; blockKey: string; blockTitle: string; minutes: number; body: KitBlockBody | null }[]
  >`
    select m.title as module_title, b.key as block_key, b.title as block_title, b.minutes,
      (select v.body from kit_block_versions v where v.block_id = b.id and v.variant = 'base' and v.status = 'approved' order by v.content_version desc limit 1) as body
    from kit_modules m join kit_module_blocks mb on mb.module_id = m.id join kit_blocks b on b.id = mb.block_id
    where m.topic_id = ${topicId} order by m.position, m.key, mb.position`;
  const usable = rows.filter((r) => r.body);
  if (!usable.length)
    throw new AuthError(409, "kit_nothing_approved", "no block of the topic's modules has an approved version yet");
  const w = WORDS[topic.language] ?? WORDS.en!;
  const skipped = [...new Set(rows.filter((r) => !r.body).map((r) => r.blockKey))];
  const modules = new Map<string, typeof usable>();
  for (const r of usable) modules.set(r.moduleTitle, [...(modules.get(r.moduleTitle) ?? []), r]);
  let lessons = 0;
  const courseId = (await sql.begin(async (tx) => {
    const goal = topic.plan?.goal ?? topic.description;
    const objectives = topic.plan?.objectives?.objectives?.map((o) => o.text) ?? [];
    const summary = [goal, ...(objectives.length ? ["", ...objectives.map((o) => `- ${o}`)] : [])]
      .join("\n")
      .trim()
      .slice(0, 2000);
    const title = topic.title.slice(0, 200);
    let course: { id: string } | undefined;
    for (let attempt = 0; !course && attempt < 5; attempt++) {
      const slug = attempt === 0 ? slugify(title) : `${slugify(title)}-${randomBytes(3).toString("hex")}`;
      [course] = await tx<{ id: string }[]>`
        insert into courses (tenant_id, slug, title, summary, created_by, kind, ai_generated) values (${owner.tenantId}, ${slug}, ${title}, ${summary}, ${owner.authorId}, 'course', true)
        on conflict (tenant_id, slug) do nothing returning id`;
    }
    if (!course) throw new Error("could not allocate a unique course slug");
    // The portal's event, as its outbox keeps it: its relay passes it on.
    const event = {
      specversion: "1.0",
      id: randomUUID(),
      type: "course.created",
      source: "academy/api",
      subject: `courses/${course.id}`,
      time: new Date().toISOString(),
      datacontenttype: "application/json",
      tenantid: owner.tenantId,
      data: { courseId: course.id, title, createdBy: owner.authorId },
    };
    await tx`insert into outbox (id, tenant_id, type, topic, payload) values (${event.id}, ${owner.tenantId}, 'course.created', 'content.v1', ${tx.json(event)})`;
    let modulePosition = 0;
    for (const [moduleTitle, blocks] of modules) {
      const [module] = await tx<{ id: string }[]>`
        insert into course_modules (tenant_id, course_id, title, position) values (${owner.tenantId}, ${course.id}, ${moduleTitle.slice(0, 200)}, ${++modulePosition}) returning id`;
      let position = 0;
      // A reading holds at most 100,000 characters (the portal's ReadingContent).
      const reading = (s: string) => {
        if (s.length > 100_000) throw invalid("a lesson is longer than 100,000 characters");
        return { body: s };
      };
      const add = (type: "reading" | "quiz", itemTitle: string, seconds: number, content: object) => tx`
        insert into learning_objects (tenant_id, module_id, type, title, position, duration_seconds, skill_tags, content)
        values (${owner.tenantId}, ${module!.id}, ${type}, ${itemTitle.slice(0, 200)}, ${++position}, ${seconds}, '{}'::text[], ${tx.json(content as never)})`;
      for (const b of blocks) {
        const body = b.body!;
        await add("reading", b.blockTitle, Math.max(60, b.minutes * 60), reading(lessonBody(body, w)));
        lessons += 1;
        for (const x of body.exercises)
          await add("reading", `${w.exercise}: ${x.title}`, 900, reading(exerciseBody(x, w)));
      }
      const questions = blocks.flatMap((b) => b.body!.questions);
      if (questions.length) {
        const quiz = quizContent(questions);
        await add("quiz", `${w.quiz}: ${moduleTitle}`, 60 * quiz.questions.length, quiz);
      }
    }
    await tx`update courses set updated_at = now() where id = ${course.id}`;
    return course.id;
  })) as string;
  return { courseId, lessons, skipped };
}
