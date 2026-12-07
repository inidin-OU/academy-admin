/**
 * The platform's legal documents (the portal's ADR 0275, ADR 0280). Each comes from Termly (synced
 * once a day, or kept as last fetched) or is the operator's own text, written here in Markdown per
 * language and translated by DeepL on request. The portal and the marketing site show them.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";
import { legalTextStatus, refreshLegalTexts } from "./legal-texts.js";
import { openSecret } from "./org-audit.js";
import { DeeplError, renderLegalMarkdown, translateLegalText } from "./own-legal-texts.js";

/** The platform's legal documents, by their keys. */
export const LEGAL = [
  "imprint",
  "terms",
  "sales",
  "privacy",
  "withdrawal",
  "cookies",
  "acceptableUse",
  "disclaimer",
] as const;
const Language = z.string().regex(/^[a-z]{2}$/, "two letters, e.g. de");

/**
 * Per document: a Termly id or address (Termly, synced: the old form, kept for MCP clients), null
 * (not published), or the source with its settings.
 */
const DocumentSetting = z.union([
  z.string().trim().max(4000),
  z.null(),
  z.object({
    source: z.literal("termly"),
    termlyId: z.string().trim().min(1).max(4000),
    sync: z.boolean().default(true),
  }),
  z.object({ source: z.literal("own"), defaultLanguage: Language }),
]);
/** What the legal page saves: each document's source and settings. */
export const Legal = z.object({ documents: z.partialRecord(z.enum(LEGAL), DocumentSetting) });
/** An own text in one language: its title and its Markdown. */
export const OwnText = z.object({
  title: z
    .string()
    .trim()
    .max(200)
    .nullable()
    .transform((s) => s || null),
  markdown: z
    .string()
    .max(500_000)
    .refine((s) => s.trim().length > 0, "the text is empty"),
});
/** A translation by DeepL: from one language into others. */
export const Translate = z.object({
  from: Language,
  to: z.array(Language).min(1).max(30),
  /** Also replace texts written by hand in those languages; translated ones are always replaced. */
  overwrite: z.boolean().default(false),
});
/** Markdown to show as the portal will render it. */
export const Preview = z.object({ markdown: z.string().max(500_000) });

/** The platform's DeepL key (AI → DeepL), opened, and where to send it; null without one. */
export async function platformDeepl(sql: Sql, config: Config): Promise<{ key: string; base: string } | null> {
  const [r] = await sql<{ apiKey: Buffer }[]>`select api_key from platform_deepl`.catch((err: { code?: string }) => {
    if (err.code === "42P01") return [];
    throw err;
  });
  if (!r || !config.consoleKey) return null;
  try {
    const key = openSecret(config.consoleKey, r.apiKey);
    return {
      key,
      base: config.ai.deeplUrl ?? (key.trim().endsWith(":fx") ? "https://api-free.deepl.com" : "https://api.deepl.com"),
    };
  } catch {
    return null;
  }
}

const TERMLY_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** What the legal routes share: the platform's connection, the audit, the guards and the page's view. */
interface LegalCtx {
  sql: Sql;
  auth: Auth;
  config: Config;
  read: { preHandler: ReturnType<typeof guard> };
  write: { preHandler: ReturnType<typeof guard> };
  docKey: (key: string) => (typeof LEGAL)[number];
  deeplAccount: () => ReturnType<typeof platformDeepl>;
  view: () => Promise<LegalView>;
}

/** The legal page's view, the answer of every route that changes something. */
interface LegalView {
  documents: Record<
    string,
    { source: "termly" | "own"; termlyId: string | null; sync: boolean; defaultLanguage: string }
  >;
  status: Awaited<ReturnType<typeof legalTextStatus>>;
  texts: Record<string, unknown[]>;
  deepl: boolean;
}

/** Legal: the documents' sources, fetching from Termly, and the own texts with their translations. */
export function legalRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const read = { preHandler: guard("legal", "read") };
  const write = { preHandler: guard("legal", "write") };
  const docKey = (key: string) => z.enum(LEGAL).parse(key);

  const deeplAccount = () => platformDeepl(sql, config);

  async function view(): Promise<LegalView> {
    const docs = await sql<
      { key: string; source: "termly" | "own"; termlyId: string | null; sync: boolean; defaultLanguage: string }[]
    >`
      select key, source, termly_id, sync, default_language from legal_documents`;
    const texts = await sql<
      {
        key: string;
        language: string;
        title: string | null;
        translatedFrom: string | null;
        updatedAt: Date;
        length: number;
      }[]
    >`
      select key, language, title, translated_from, updated_at, length(markdown) as length from platform_legal_texts
      where markdown is not null order by key, language`;
    // The platform's DeepL key is still the portal's table: none yet on a console installed alone (ADR 0449).
    const [deepl] = await sql<{ n: number }[]>`select count(*)::int as n from platform_deepl`.catch(
      (err: { code?: string }) => {
        if (err.code === "42P01") return [{ n: 0 }];
        throw err;
      },
    );
    return {
      documents: Object.fromEntries(
        docs.map((d) => [
          d.key,
          { source: d.source, termlyId: d.termlyId, sync: d.sync, defaultLanguage: d.defaultLanguage },
        ]),
      ),
      status: await legalTextStatus(sql),
      texts: texts.reduce<Record<string, unknown[]>>((all, t) => {
        (all[t.key] ??= []).push({
          language: t.language,
          title: t.title,
          translatedFrom: t.translatedFrom,
          updatedAt: t.updatedAt.toISOString(),
          length: t.length,
        });
        return all;
      }, {}),
      deepl: (deepl?.n ?? 0) > 0 && !!config.consoleKey,
    };
  }

  const ctx: LegalCtx = { sql, auth, config, read, write, docKey, deeplAccount, view };
  registerDocuments(app, ctx);
  registerOwnTexts(app, ctx);
}

/** The documents' sources (Termly or own) and fetching from Termly now. */
function registerDocuments(app: FastifyInstance, ctx: LegalCtx) {
  const { sql, auth, config, read, write, view } = ctx;
  app.get("/api/legal", read, view);

  app.put("/api/legal", write, async (req) => {
    const { documents } = Legal.parse(req.body);
    type Setting =
      { source: "termly"; termlyId: string; sync: boolean } | { source: "own"; defaultLanguage: string } | null;
    const settings = new Map<string, Setting>();
    for (const key of LEGAL) {
      if (!(key in documents)) continue;
      const value = documents[key];
      if (value === null || value === undefined || value === "") {
        settings.set(key, null);
        continue;
      }
      if (typeof value === "object" && value.source === "own") {
        settings.set(key, value);
        continue;
      }
      const pasted = typeof value === "string" ? value : value.termlyId;
      const id = TERMLY_ID.exec(pasted)?.[0]?.toLowerCase();
      if (!id) throw new AuthError(400, "termly_id_invalid", `no Termly id in ${key}`);
      settings.set(key, { source: "termly", termlyId: id, sync: typeof value === "string" ? true : value.sync });
    }
    // All or nothing: every value is checked before anything is written. A new Termly id starts with
    // no last look, so its text is fetched right below (synced or not: a kept text needs a first copy).
    const fresh: string[] = [];
    await sql.begin(async (tx) => {
      for (const [key, s] of settings) {
        if (s === null) {
          await tx`delete from legal_documents where key = ${key}`;
          continue;
        }
        if (s.source === "own") {
          await tx`insert into legal_documents (key, source, default_language, updated_by) values (${key}, 'own', ${s.defaultLanguage}, null)
            on conflict (key) do update set source = 'own', default_language = excluded.default_language, updated_by = null, updated_at = now()`;
          continue;
        }
        const [row] = await tx<{ fresh: boolean }[]>`
          insert into legal_documents (key, source, termly_id, sync, updated_by) values (${key}, 'termly', ${s.termlyId}, ${s.sync}, null)
          on conflict (key) do update set source = 'termly', termly_id = excluded.termly_id, sync = excluded.sync, updated_by = null, updated_at = now(),
            checked_at = case when legal_documents.termly_id = excluded.termly_id then legal_documents.checked_at end,
            check_error = case when legal_documents.termly_id = excluded.termly_id then legal_documents.check_error end
          returning checked_at is null as fresh`;
        if (row?.fresh) fresh.push(key);
      }
    });
    const outcome = fresh.length ? await refreshLegalTexts(sql, config.termlyUrl, { keys: fresh }) : [];
    const v = await view();
    await auth.audit(req.staff!.id, "legal_documents_saved", { documents: v.documents }, req.ip);
    return { ...v, outcome };
  });

  // Fetch from Termly now: every document set to Termly, or the given ones; kept (unsynced) ones too.
  app.post("/api/legal/fetch", write, async (req) => {
    const { keys } = z.object({ keys: z.array(z.enum(LEGAL)).max(LEGAL.length).optional() }).parse(req.body ?? {});
    const outcome = await refreshLegalTexts(sql, config.termlyUrl, keys ? { keys } : "all");
    await auth.audit(req.staff!.id, "legal_texts_fetched", { outcome }, req.ip);
    return { ...(await view()), outcome };
  });
}

/** The own texts: preview, read, write, remove, and translate by DeepL. */
function registerOwnTexts(app: FastifyInstance, ctx: LegalCtx) {
  const { sql, auth, read, write, docKey, deeplAccount, view } = ctx;
  // ── Own texts ───────────────────────────────────────────────────────────
  app.post("/api/legal/preview", read, async (req) => ({
    html: renderLegalMarkdown(Preview.parse(req.body).markdown),
  }));

  app.get<{ Params: { key: string; language: string } }>("/api/legal/texts/:key/:language", read, async (req) => {
    const [r] = await sql<
      { language: string; title: string | null; markdown: string; translatedFrom: string | null; updatedAt: Date }[]
    >`
      select language, title, markdown, translated_from, updated_at from platform_legal_texts
      where key = ${docKey(req.params.key)} and language = ${Language.parse(req.params.language)} and markdown is not null`;
    if (!r) throw new AuthError(404, "not_found", "no text in this language");
    return { ...r, updatedAt: r.updatedAt.toISOString() };
  });

  app.put<{ Params: { key: string; language: string } }>(
    "/api/legal/texts/:key/:language",
    { ...write, bodyLimit: 1_200_000 },
    async (req) => {
      const key = docKey(req.params.key);
      const language = Language.parse(req.params.language);
      const body = OwnText.parse(req.body);
      const html = renderLegalMarkdown(body.markdown);
      if (!html.replace(/<[^>]+>/g, "").trim())
        throw new AuthError(400, "legal_text_empty", "the text has nothing to show");
      await sql`insert into platform_legal_texts (key, language, title, stand, blocks, markdown, html, translated_from, updated_by, updated_at)
      values (${key}, ${language}, ${body.title}, null, null, ${body.markdown}, ${html}, null, null, now())
      on conflict (key, language) do update set title = excluded.title, stand = null, blocks = null, markdown = excluded.markdown,
        html = excluded.html, translated_from = null, updated_by = null, updated_at = now()`;
      await auth.audit(req.staff!.id, "legal_text_saved", { key, language }, req.ip);
      return view();
    },
  );

  app.delete<{ Params: { key: string; language: string } }>("/api/legal/texts/:key/:language", write, async (req) => {
    const key = docKey(req.params.key);
    const language = Language.parse(req.params.language);
    await sql`delete from platform_legal_texts where key = ${key} and language = ${language}`;
    await auth.audit(req.staff!.id, "legal_text_removed", { key, language }, req.ip);
    return view();
  });

  // A text and its title into other languages by DeepL; hand-written texts stay unless `overwrite`.
  app.post<{ Params: { key: string } }>("/api/legal/texts/:key/translate", write, async (req) => {
    const key = docKey(req.params.key);
    const { from, to, overwrite } = Translate.parse(req.body);
    const account = await deeplAccount();
    if (!account) throw new AuthError(409, "deepl_not_configured", "the platform has no DeepL key (AI → DeepL)");
    const [source] = await sql<{ title: string | null; markdown: string }[]>`
      select title, markdown from platform_legal_texts where key = ${key} and language = ${from} and markdown is not null`;
    if (!source) throw new AuthError(404, "not_found", "no text in the language to translate from");
    const existing = new Map(
      (
        await sql<{ language: string; translatedFrom: string | null }[]>`
      select language, translated_from from platform_legal_texts where key = ${key} and markdown is not null`
      ).map((r) => [r.language, r.translatedFrom]),
    );
    const outcome: { language: string; ok: boolean; skipped?: boolean; error?: string }[] = [];
    for (const language of [...new Set(to)].filter((l) => l !== from)) {
      if (existing.has(language) && existing.get(language) === null && !overwrite) {
        outcome.push({ language, ok: false, skipped: true });
        continue;
      }
      try {
        const done = await translateLegalText(account.base, account.key, source, from, language);
        const html = renderLegalMarkdown(done.markdown);
        await sql`insert into platform_legal_texts (key, language, title, markdown, html, translated_from, updated_by, updated_at)
          values (${key}, ${language}, ${done.title}, ${done.markdown}, ${html}, ${from}, null, now())
          on conflict (key, language) do update set title = excluded.title, stand = null, blocks = null, markdown = excluded.markdown,
            html = excluded.html, translated_from = excluded.translated_from, updated_by = null, updated_at = now()`;
        outcome.push({ language, ok: true });
      } catch (err) {
        if (!(err instanceof DeeplError)) throw err;
        outcome.push({ language, ok: false, error: err.message });
      }
    }
    await auth.audit(req.staff!.id, "legal_text_translated", { key, from, outcome }, req.ip);
    return { ...(await view()), outcome };
  });
}
