/**
 * What AI → Website assistant → Knowledge shows: the site's own sources, own websites, links and memories with
 * their uses, read under the site's editor role. The knowledge routes (site-assistant-knowledge.ts) answer with it.
 */
import type { Config } from "../config.js";
import type { Db, Sql } from "../db.js";
import { platformDeepl } from "../legal.js";
import { sourceUses } from "../site-assistant-spend.js";
import { BUILTIN, EDITOR, LIMITS, missing, readTranslations, USE_DAYS } from "./forms.js";

/** What the view reads with: the databases, the configuration and the site's tables under one of its roles. */
export interface ViewDeps {
  db: Db;
  config: Config;
  sql: Sql;
  as: <T>(role: string, fn: (tx: Sql) => Promise<T>) => Promise<T>;
}

/** What the Knowledge tab shows: the sources, own websites, links and memories with their uses; or not available. */
export async function knowledgeView(k: ViewDeps) {
  const { as, sql, db, config } = k;
  try {
    const [builtin, domains, links, memory] = await as(EDITOR, (tx) =>
      Promise.all([
        tx<
          { key: string; enabled: boolean; updatedAt: Date; updatedBy: string | null }[]
        >`select key, enabled, updated_at, updated_by from site.assistant_builtin_sources`,
        tx<
          { host: string; note: string | null; updatedAt: Date; updatedBy: string | null }[]
        >`select host, note, updated_at, updated_by from site.assistant_link_domains order by host`,
        tx<Record<string, unknown>[]>`
          select l.id, l.url, l.title, l.subpages, l.max_pages, l.enabled, l.updated_at, l.updated_by,
            s.link_version, s.read_at, s.pages, s.parts, s.skipped, s.error
          from site.assistant_links l left join site.assistant_link_state s on s.link_id = l.id order by l.url`,
        tx<Record<string, unknown>[]>`
          select id, language, question, answer, link, pinned, enabled, translations, translated_at, updated_at, updated_by
          from site.assistant_memory order by pinned desc, updated_at desc, id`,
      ]),
    );
    const used = await sourceUses(sql, USE_DAYS);
    const count = (source: string) => (used ? (used.get(source) ?? 0) : null);
    const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : null);
    return {
      available: true,
      deepl: !!(await platformDeepl(db.core, config)),
      useDays: USE_DAYS,
      limits: LIMITS,
      builtin: BUILTIN.map((key) => {
        const row = builtin.find((b) => b.key === key);
        return {
          key,
          enabled: row?.enabled ?? true,
          updatedAt: iso(row?.updatedAt),
          updatedBy: row?.updatedBy ?? null,
          uses: count(key),
        };
      }),
      domains: domains.map((d) => ({
        host: d.host,
        note: d.note,
        updatedAt: d.updatedAt.toISOString(),
        updatedBy: d.updatedBy,
      })),
      links: links.map((l) => ({
        id: String(l.id),
        url: String(l.url),
        title: (l.title as string | null) ?? null,
        subpages: l.subpages === true,
        maxPages: Number(l.maxPages),
        enabled: l.enabled === true,
        updatedAt: iso(l.updatedAt),
        updatedBy: (l.updatedBy as string | null) ?? null,
        uses: count(`link:${String(l.id)}`),
        state: l.readAt
          ? {
              current: iso(l.linkVersion) === iso(l.updatedAt),
              readAt: iso(l.readAt),
              pages: Number(l.pages),
              parts: Number(l.parts),
              skipped: Number(l.skipped),
              error: (l.error as string | null) ?? null,
            }
          : null,
      })),
      memory: memory.map((m) => ({
        id: String(m.id),
        language: String(m.language),
        question: String(m.question),
        answer: String(m.answer),
        link: (m.link as string | null) ?? null,
        pinned: m.pinned === true,
        enabled: m.enabled === true,
        translations: readTranslations(m.translations),
        translatedAt: iso(m.translatedAt),
        updatedAt: iso(m.updatedAt),
        updatedBy: (m.updatedBy as string | null) ?? null,
        uses: count(`memory:${String(m.id)}`),
      })),
    };
  } catch (err) {
    if (missing(err)) return { available: false };
    throw err;
  }
}
