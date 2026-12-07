/** Scope: the platform's own topics only (tenant_id null); an organisation's are never reached. */
import type { Sql } from "../db.js";
import { notFound } from "./common.js";

/** What a route names by its id. */
export type KitThing = "topic" | "version" | "job" | "composition" | "source";

/** Refuses what isn't the platform's as if it weren't there: an organisation's topic and its parts. */
export async function inScope(sql: Sql, kind: KitThing, id: string): Promise<void> {
  const rows =
    kind === "topic"
      ? await sql<{ tenantId: string | null }[]>`select tenant_id from kit_topics where id = ${id}`
      : kind === "version"
        ? await sql<{ tenantId: string | null }[]>`
            select t.tenant_id from kit_block_versions v join kit_blocks b on b.id = v.block_id join kit_topics t on t.id = b.topic_id where v.id = ${id}`
        : kind === "job"
          ? await sql<
              { tenantId: string | null }[]
            >`select t.tenant_id from kit_jobs j join kit_topics t on t.id = j.topic_id where j.id = ${id}`
          : kind === "composition"
            ? await sql<{ tenantId: string | null }[]>`
                select t.tenant_id from kit_compositions c join kit_projects p on p.id = c.project_id join kit_topics t on t.id = p.topic_id where c.id = ${id}`
            : await sql<{ tenantId: string | null }[]>`select tenant_id from kit_sources where id = ${id}`;
  if (!rows[0] || rows[0].tenantId !== null) throw notFound(kind);
}
