/** A topic's own texts in another language. */
import { createHash } from "node:crypto";
import type { Sql } from "../db.js";
import type { KitLanguage, KitProjectLesson } from "../kits-catalog.js";

export interface TopicText {
  kind: "topic" | "competency" | "module" | "project" | "milestone";
  ref: string;
  field: string;
  text: string;
}
export const textHash = (s: string) => createHash("sha256").update(s).digest("hex");
export const textKey = (e: Pick<TopicText, "kind" | "ref" | "field">) => `${e.kind}:${e.ref}:${e.field}`;
const textsOf = (kind: TopicText["kind"], ref: string, fields: [string, unknown][]): TopicText[] =>
  fields
    .filter((f): f is [string, string] => typeof f[1] === "string" && f[1].trim() !== "")
    .map(([field, s]) => ({ kind, ref, field, text: s }));
export const moduleTexts = (m: {
  key: string;
  title: string;
  goal: string;
  finalTask: { title?: string; task?: string } | null;
}) =>
  textsOf("module", m.key, [
    ["title", m.title],
    ["goal", m.goal],
    ["finalTask.title", m.finalTask?.title],
    ["finalTask.task", m.finalTask?.task],
  ]);
export const projectTexts = (p: { key: string; title: string; summary: string; spec: string }) =>
  textsOf("project", p.key, [
    ["title", p.title],
    ["summary", p.summary],
    ["spec", p.spec],
  ]);
export function milestoneTexts(
  ref: string,
  m: { title: string; goal: string; lesson: Partial<KitProjectLesson> | null },
): TopicText[] {
  const l = m.lesson;
  const fields: [string, unknown][] = [
    ["title", m.title],
    ["goal", m.goal],
  ];
  if (l) {
    fields.push(["lesson.why", l.why], ["lesson.task", l.task]);
    l.hints?.forEach((h, i) => fields.push([`lesson.hints.${i}`, h]));
    l.steps?.forEach((s, i) => fields.push([`lesson.steps.${i}.title`, s.title], [`lesson.steps.${i}.text`, s.text]));
    l.concepts?.forEach((c, i) => fields.push([`lesson.concepts.${i}.note`, c.note]));
  }
  return textsOf("milestone", ref, fields);
}
export function withTexts<T>(value: T, texts: readonly (readonly [string, string])[]): T {
  const out = structuredClone(value) as Record<string, unknown>;
  for (const [field, s] of texts) {
    const path = field.split(".");
    let at: Record<string, unknown> | undefined = out;
    for (const step of path.slice(0, -1)) at = at?.[step] as Record<string, unknown> | undefined;
    if (at && typeof at === "object") at[path.at(-1)!] = s;
  }
  return out as T;
}
export async function translationsOf(sql: Sql, topicId: string, language: KitLanguage) {
  const rows = await sql<{ kind: TopicText["kind"]; ref: string; field: string; text: string; sourceHash: string }[]>`
    select kind, ref, field, text, source_hash from kit_translations where topic_id = ${topicId} and language = ${language}`;
  return new Map(rows.map((r) => [textKey(r), { text: r.text, sourceHash: r.sourceHash }]));
}
