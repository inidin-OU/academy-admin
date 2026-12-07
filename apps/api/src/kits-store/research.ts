/** The research agent's findings. */
import type { Sql } from "../db.js";

export async function topicResearch(sql: Sql, topicId: string) {
  const rows = await sql<
    {
      id: string;
      stage: string;
      question: string;
      why: string;
      answer: string | null;
      sources: { url: string }[];
      prunedAt: Date | null;
      createdAt: Date;
    }[]
  >`
    select id, stage, question, why, answer, sources, pruned_at, created_at from kit_research where topic_id = ${topicId} order by created_at desc limit 200`;
  const urls = [...new Set(rows.flatMap((r) => r.sources.map((s) => s.url)))];
  const status = new Map(
    urls.length
      ? (
          await sql<
            { url: string; status: string }[]
          >`select url, status from kit_sources where url = any(${urls}::text[]) and tenant_id is null`
        ).map((s) => [s.url, s.status])
      : [],
  );
  return rows.map(({ prunedAt, ...r }) => ({
    ...r,
    sources: r.sources.map((s) => ({ ...s, register: status.get(s.url) ?? null })),
    pruned: prunedAt !== null,
    createdAt: r.createdAt.toISOString(),
  }));
}
