/*
 * AI → Website assistant → Knowledge and Test: what the marketing site's assistant answers from, in
 * the site's tables of its migration 0012 (its docs/assistant.md, "Knowledge"). The site's own
 * sources switched on or off, the own websites links may be on, the links, the assistant's memory
 * (translated here with the platform's DeepL key) and test questions the site answers within a few
 * seconds. Written as academy_site_assistant_editor, the counts per source read as
 * academy_site_assistant_reader: the console never calls the site, and nothing on the site's
 * tables runs with the console's own rights. Every change goes to the console's log.
 *
 * The forms, limits, refusals and JSON readers are in site-assistant-knowledge/forms.ts, the view in its view.ts.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guards } from "./guard.js";
import { platformDeepl } from "./legal.js";
import { DeeplError, translatePlainTexts } from "./own-legal-texts.js";
import { LOCALES } from "./site-assistant.js";
import {
  bad,
  BUILTIN,
  by,
  EDITOR,
  host,
  Id,
  INFORMAL,
  issues,
  limit,
  LIMITS,
  LinkBody,
  MemoryBody,
  notYet,
  readFound,
  readTranslations,
  TrialBody,
  type Translations,
} from "./site-assistant-knowledge/forms.js";
import { knowledgeView, type ViewDeps } from "./site-assistant-knowledge/view.js";

export { BUILTIN, LIMITS } from "./site-assistant-knowledge/forms.js";

/** The request a link or a memory is saved from: its body, the team member and the address it came from. */
type SaveRequest = { body: unknown; staff?: { id: string; name: string } | null; ip: string };

/** What siteAssistantKnowledgeRoutes builds once and hands to each part of its routes, helpers bound to it. */
interface KnowledgeContext extends ViewDeps {
  assistant: ReturnType<typeof guards>;
  auth: Auth;
  asEditor: <T>(fn: (tx: Sql) => Promise<T>) => Promise<T>;
  translate: (body: {
    language: string;
    question: string;
    answer: string;
  }) => Promise<{ translations: Translations; failed: string[] }>;
  view: () => ReturnType<typeof knowledgeView>;
  saveLink: (req: SaveRequest, id: string | null) => ReturnType<typeof saveLinkOf>;
  saveMemory: (req: SaveRequest, id: string | null, force?: boolean) => ReturnType<typeof saveMemoryOf>;
  trials: () => ReturnType<typeof trialList>;
}

/** The routes of AI → Website assistant → Knowledge and Test, on the site's tables under the site's roles. */
export function siteAssistantKnowledgeRoutes(app: FastifyInstance, db: Db, config: Config) {
  const k = knowledgeContext(db, config);
  registerSources(app, k);
  registerLinksAndMemory(app, k);
  registerTrials(app, k);
}

/** The context of the knowledge routes: the guards, the log and the helpers on the site's tables. */
function knowledgeContext(db: Db, config: Config): KnowledgeContext {
  const assistant = guards("siteAssistant");
  const sql = db.admin;
  const auth = new Auth(db.admin, config);

  /** The site's tables under one of the site's roles only (see site-assistant.ts asSite). */
  const as = <T>(role: string, fn: (tx: Sql) => Promise<T>) =>
    sql.begin(async (tx) => {
      await tx.unsafe(`set local role ${role}`);
      return fn(tx as unknown as Sql);
    }) as Promise<T>;
  const asEditor = <T>(fn: (tx: Sql) => Promise<T>) => as(EDITOR, fn).catch(notYet);
  const k: KnowledgeContext = {
    db,
    config,
    assistant,
    sql,
    auth,
    as,
    asEditor,
    translate: (body) => translateMemory(k, body),
    view: () => knowledgeView(k),
    saveLink: (req, id) => saveLinkOf(k, req, id),
    saveMemory: (req, id, force) => saveMemoryOf(k, req, id, force),
    trials: () => trialList(k),
  };
  return k;
}

/** The other languages by DeepL; what fails is named, the rest kept. */
async function translateMemory(
  k: KnowledgeContext,
  body: {
    language: string;
    question: string;
    answer: string;
  },
): Promise<{ translations: Translations; failed: string[] }> {
  const { db, config } = k;
  const account = await platformDeepl(db.core, config);
  if (!account) return { translations: {}, failed: ["deepl_not_configured"] };
  const translations: Translations = {};
  const failed: string[] = [];
  for (const locale of LOCALES) {
    if (locale === body.language) continue;
    try {
      const [question, answer] = await translatePlainTexts(
        account,
        [body.question, body.answer],
        body.language,
        locale,
        INFORMAL,
      );
      if (question && answer)
        translations[locale] = { question: question.trim().slice(0, 1000), answer: answer.trim().slice(0, 8000) };
      else failed.push(locale);
    } catch (err) {
      if (!(err instanceof DeeplError)) throw err;
      failed.push(locale);
    }
  }
  return { translations, failed };
}

/** The view and the site's own sources, and the own websites links may be on. */
function registerSources(app: FastifyInstance, k: KnowledgeContext) {
  const { assistant, auth, asEditor, view } = k;
  app.get("/api/site-assistant/knowledge", assistant.read, view);

  /** The site's own sources: pages, handbooks, company, prices. */
  app.put("/api/site-assistant/knowledge/builtin/:key", assistant.write, async (req) => {
    const { key } = z.object({ key: z.enum(BUILTIN) }).parse(req.params);
    const body = z.object({ enabled: z.boolean() }).safeParse(req.body);
    if (!body.success) throw bad(issues(body.error));
    await asEditor(
      (tx) => tx`
      insert into site.assistant_builtin_sources (key, enabled, updated_at, updated_by) values (${key}, ${body.data.enabled}, now(), ${by(req.staff!.name)})
      on conflict (key) do update set enabled = excluded.enabled, updated_at = now(), updated_by = excluded.updated_by`,
    );
    await auth.audit(
      req.staff!.id,
      "site_assistant.source_switched",
      { target: `site_assistant_source:${key}`, enabled: body.data.enabled },
      req.ip,
    );
    return view();
  });

  /** An own website links may be on (besides the site's and the docs site's). */
  app.put("/api/site-assistant/knowledge/domains/:host", assistant.write, async (req) => {
    const name = host.safeParse((req.params as { host?: string }).host);
    if (!name.success) throw bad(issues(name.error));
    const body = z.object({ note: z.string().trim().max(200).optional() }).safeParse(req.body ?? {});
    if (!body.success) throw bad(issues(body.error));
    await asEditor(async (tx) => {
      const n = (
        await tx<{ n: number }[]>`select count(*)::int as n from site.assistant_link_domains where host <> ${name.data}`
      )[0]!.n;
      if (n >= LIMITS.domains) throw limit(`at most ${LIMITS.domains} own websites`);
      await tx`
        insert into site.assistant_link_domains (host, note, updated_at, updated_by) values (${name.data}, ${body.data.note || null}, now(), ${by(req.staff!.name)})
        on conflict (host) do update set note = excluded.note, updated_at = now(), updated_by = excluded.updated_by`;
    });
    await auth.audit(
      req.staff!.id,
      "site_assistant.domain_saved",
      { target: `site_assistant_domain:${name.data}` },
      req.ip,
    );
    return view();
  });

  app.delete("/api/site-assistant/knowledge/domains/:host", assistant.write, async (req) => {
    const name = host.safeParse((req.params as { host?: string }).host);
    if (!name.success) throw bad(issues(name.error));
    const gone = await asEditor((tx) => tx`delete from site.assistant_link_domains where host = ${name.data}`);
    if (!gone.count) throw new AuthError(404, "not_found", "no such website");
    await auth.audit(
      req.staff!.id,
      "site_assistant.domain_removed",
      { target: `site_assistant_domain:${name.data}` },
      req.ip,
    );
    return view();
  });
}

/** A link the site reads as a source (it checks the host and reads it within a minute). */
async function saveLinkOf(k: KnowledgeContext, req: SaveRequest, id: string | null) {
  const { asEditor, auth, view } = k;
  const parsed = LinkBody.safeParse(req.body);
  if (!parsed.success) throw bad(issues(parsed.error));
  const b = parsed.data;
  const saved = await asEditor(async (tx) => {
    if (!id) {
      const n = (await tx<{ n: number }[]>`select count(*)::int as n from site.assistant_links`)[0]!.n;
      if (n >= LIMITS.links) throw limit(`at most ${LIMITS.links} links`);
    }
    const [dup] = await tx<
      { id: string }[]
    >`select id from site.assistant_links where url = ${b.url} and id is distinct from ${id}::uuid`;
    if (dup) throw new AuthError(409, "site_assistant_link_exists", "this address is already a link");
    const [row] = id
      ? await tx<
          { id: string }[]
        >`update site.assistant_links set url = ${b.url}, title = ${b.title}, subpages = ${b.subpages}, max_pages = ${b.maxPages},
            enabled = ${b.enabled}, updated_at = now(), updated_by = ${by(req.staff!.name)} where id = ${id} returning id`
      : await tx<
          { id: string }[]
        >`insert into site.assistant_links (url, title, subpages, max_pages, enabled, updated_by)
            values (${b.url}, ${b.title}, ${b.subpages}, ${b.maxPages}, ${b.enabled}, ${by(req.staff!.name)}) returning id`;
    if (!row) throw new AuthError(404, "not_found", "no such link");
    return row.id;
  });
  await auth.audit(
    req.staff!.id,
    id ? "site_assistant.link_changed" : "site_assistant.link_added",
    {
      target: `site_assistant_link:${saved}`,
      url: b.url,
      subpages: b.subpages,
      maxPages: b.maxPages,
      enabled: b.enabled,
    },
    req.ip,
  );
  return view();
}

/**
 * A memory: a question and the answer the assistant gives, translated into the site's other
 * languages when the question, the answer or their language changed. A failed translation leaves
 * that language out (the assistant then reads it as written) and says so.
 */
async function saveMemoryOf(k: KnowledgeContext, req: SaveRequest, id: string | null, force = false) {
  const { asEditor, translate, auth, view } = k;
  const parsed = MemoryBody.safeParse(req.body);
  if (!parsed.success) throw bad(issues(parsed.error));
  const b = parsed.data;
  const before = id
    ? (
        await asEditor(
          (tx) => tx<{ language: string; question: string; answer: string; translations: unknown }[]>`
      select language, question, answer, translations from site.assistant_memory where id = ${id}`,
        )
      )[0]
    : null;
  if (id && !before) throw new AuthError(404, "not_found", "no such memory");
  const same = before && before.language === b.language && before.question === b.question && before.answer === b.answer;
  const { translations, failed } =
    same && !force
      ? { translations: readTranslations(before.translations), failed: [] as string[] }
      : await translate(b);
  const translated = !(same && !force) && Object.keys(translations).length > 0;
  const saved = await asEditor(async (tx) => {
    const { n, pinned } = (
      await tx<{ n: number; pinned: number }[]>`
        select count(*)::int as n, count(*) filter (where pinned)::int as pinned from site.assistant_memory where id is distinct from ${id}::uuid`
    )[0]!;
    if (!id && n >= LIMITS.memory) throw limit(`at most ${LIMITS.memory} memories`);
    if (b.pinned && pinned >= LIMITS.pinned)
      throw limit(`at most ${LIMITS.pinned} pinned memories: they go with every question`);
    const [row] = id
      ? await tx<
          { id: string }[]
        >`update site.assistant_memory set language = ${b.language}, question = ${b.question}, answer = ${b.answer}, link = ${b.link},
            pinned = ${b.pinned}, enabled = ${b.enabled}, translations = ${tx.json(translations as never)},
            translated_at = case when ${translated} then now() else translated_at end, updated_at = now(), updated_by = ${by(req.staff!.name)}
            where id = ${id} returning id`
      : await tx<
          { id: string }[]
        >`insert into site.assistant_memory (language, question, answer, link, pinned, enabled, translations, translated_at, updated_by)
            values (${b.language}, ${b.question}, ${b.answer}, ${b.link}, ${b.pinned}, ${b.enabled}, ${tx.json(translations as never)},
              ${translated ? new Date() : null}, ${by(req.staff!.name)}) returning id`;
    return row!.id;
  });
  await auth.audit(
    req.staff!.id,
    id ? "site_assistant.memory_changed" : "site_assistant.memory_added",
    {
      target: `site_assistant_memory:${saved}`,
      language: b.language,
      question: b.question,
      pinned: b.pinned,
      enabled: b.enabled,
      translated: Object.keys(translations),
    },
    req.ip,
  );
  return { ...(await view()), saved, untranslated: failed };
}

/** The links and the memories: adding, changing, translating again and removing them. */
function registerLinksAndMemory(app: FastifyInstance, k: KnowledgeContext) {
  const { assistant, auth, asEditor, view, saveLink, saveMemory } = k;
  app.post("/api/site-assistant/knowledge/links", assistant.write, (req) => saveLink(req, null));
  app.put("/api/site-assistant/knowledge/links/:id", assistant.write, (req) => saveLink(req, Id.parse(req.params).id));
  app.delete("/api/site-assistant/knowledge/links/:id", assistant.write, async (req) => {
    const { id } = Id.parse(req.params);
    const [gone] = await asEditor(
      (tx) => tx<{ url: string }[]>`delete from site.assistant_links where id = ${id} returning url`,
    );
    if (!gone) throw new AuthError(404, "not_found", "no such link");
    await auth.audit(
      req.staff!.id,
      "site_assistant.link_removed",
      { target: `site_assistant_link:${id}`, url: gone.url },
      req.ip,
    );
    return view();
  });
  app.post("/api/site-assistant/knowledge/memory", assistant.write, (req) => saveMemory(req, null));
  app.put("/api/site-assistant/knowledge/memory/:id", assistant.write, (req) =>
    saveMemory(req, Id.parse(req.params).id),
  );
  /** Translates a memory again (e.g. after DeepL was set up). */
  app.post("/api/site-assistant/knowledge/memory/:id/translate", assistant.write, async (req) => {
    const { id } = Id.parse(req.params);
    const [row] = await asEditor(
      (tx) =>
        tx<
          Record<string, unknown>[]
        >`select language, question, answer, link, pinned, enabled from site.assistant_memory where id = ${id}`,
    );
    if (!row) throw new AuthError(404, "not_found", "no such memory");
    return saveMemory({ body: { ...row, link: row.link ?? "" }, staff: req.staff, ip: req.ip }, id, true);
  });
  app.delete("/api/site-assistant/knowledge/memory/:id", assistant.write, async (req) => {
    const { id } = Id.parse(req.params);
    const [gone] = await asEditor(
      (tx) => tx<{ question: string }[]>`delete from site.assistant_memory where id = ${id} returning question`,
    );
    if (!gone) throw new AuthError(404, "not_found", "no such memory");
    await auth.audit(
      req.staff!.id,
      "site_assistant.memory_removed",
      { target: `site_assistant_memory:${id}`, question: gone.question },
      req.ip,
    );
    return view();
  });
}

// ── Test questions ──

/** The newest test questions with their state and answers. */
function trialList(k: KnowledgeContext) {
  const { asEditor } = k;
  return asEditor(
    (tx) => tx<Record<string, unknown>[]>`
    select id, question, locale, with_answer, requested_by, requested_at, state, started_at, done_at, found, topic, answer, model, error
    from site.assistant_trials order by requested_at desc limit 20`,
  ).then((rows) =>
    rows.map((r) => ({
      id: String(r.id),
      question: String(r.question),
      locale: String(r.locale),
      withAnswer: r.withAnswer === true,
      requestedBy: (r.requestedBy as string | null) ?? null,
      requestedAt: (r.requestedAt as Date).toISOString(),
      state: String(r.state),
      doneAt: r.doneAt instanceof Date ? r.doneAt.toISOString() : null,
      found: readFound(r.found),
      topic: (r.topic as string | null) ?? null,
      answer: (r.answer as string | null) ?? null,
      model: (r.model as string | null) ?? null,
      error: (r.error as string | null) ?? null,
    })),
  );
}

/** The test questions: the list, asking one and removing one. */
function registerTrials(app: FastifyInstance, k: KnowledgeContext) {
  const { assistant, auth, asEditor, trials } = k;
  app.get("/api/site-assistant/trials", assistant.read, async () => ({ trials: await trials() }));

  /** A test question: the site answers it within a few seconds, at a visitor's answer's cost. */
  app.post("/api/site-assistant/trials", assistant.write, async (req) => {
    const parsed = TrialBody.safeParse(req.body);
    if (!parsed.success) throw bad(issues(parsed.error));
    const b = parsed.data;
    await asEditor(async (tx) => {
      // Counting and adding one after the other, also for two at once.
      await tx`select pg_advisory_xact_lock(hashtext('site_assistant_trials'))`;
      const n = (
        await tx<
          { n: number }[]
        >`select count(*)::int as n from site.assistant_trials where requested_at > now() - interval '1 hour'`
      )[0]!.n;
      if (n >= LIMITS.trialsPerHour) throw limit(`at most ${LIMITS.trialsPerHour} test questions an hour`);
      await tx`insert into site.assistant_trials (question, locale, with_answer, requested_by) values (${b.question}, ${b.locale}, ${b.withAnswer}, ${by(req.staff!.name)})`;
    });
    await auth.audit(
      req.staff!.id,
      "site_assistant.trial_asked",
      { target: "site_assistant", locale: b.locale, withAnswer: b.withAnswer },
      req.ip,
    );
    return { trials: await trials() };
  });

  app.delete("/api/site-assistant/trials/:id", assistant.write, async (req) => {
    const { id } = Id.parse(req.params);
    const gone = await asEditor((tx) => tx`delete from site.assistant_trials where id = ${id} returning id`);
    if (!gone.length) throw new AuthError(404, "not_found", "no such test question");
    await auth.audit(req.staff!.id, "site_assistant.trial_removed", { target: "site_assistant", id }, req.ip);
    return { trials: await trials() };
  });
}
