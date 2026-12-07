// Exercises “what the website assistant answers from” with in-process HTTP requests.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { sealSecret } from "../src/org-audit.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";

/**
 * AI → Website assistant → Knowledge and Test (the site's migration 0012, copied in
 * test/site-assistant-schema.sql): the site's own sources, own websites, links, the memory with its
 * DeepL translations, test questions and the counts per source. The AI area's writers change it,
 * its readers look; the console works on the site's tables only through the site's two roles.
 */
const DEEPL_KEY = "deepl-key-0123456789:fx";
const CONSOLE_KEY = Buffer.alloc(32, 7);
let fake: Server;
let deepl: { target_lang: string; text: string[]; formality?: string }[] = [];
let config: ReturnType<typeof loadConfig>;
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
let n = 0;

beforeAll(async () => {
  // DeepL: each text back with its target before it; Estonian fails.
  fake = createServer((req, res) => {
    let body = "";
    req
      .on("data", (c: Buffer) => (body += c))
      .on("end", () => {
        if (req.url !== "/v2/translate" || req.headers.authorization !== `DeepL-Auth-Key ${DEEPL_KEY}`)
          return res.writeHead(403).end("{}");
        const q = JSON.parse(body) as (typeof deepl)[number];
        deepl.push(q);
        if (q.target_lang === "ET") return res.writeHead(503).end("{}");
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ translations: q.text.map((t) => ({ text: `${q.target_lang}: ${t}` })) }));
      });
  });
  await new Promise<void>((done) => fake.listen(0, "127.0.0.1", done));
  const loaded = loadConfig();
  config = {
    ...loaded,
    logLevel: "silent" as const,
    consoleKey: CONSOLE_KEY,
    ai: { ...loaded.ai, deeplUrl: `http://127.0.0.1:${(fake.address() as AddressInfo).port}` },
  };
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
});
afterAll(async () => {
  await clear();
  await app.close();
  await end();
  await new Promise((done) => fake.close(done));
});
beforeEach(async () => {
  await clear();
  deepl = [];
});

async function clear() {
  for (const t of [
    "assistant_trials",
    "assistant_source_uses",
    "assistant_memory",
    "assistant_link_state",
    "assistant_links",
    "assistant_link_domains",
    "assistant_builtin_sources",
  ])
    await sql.unsafe(`delete from site.${t}`);
  await sql`delete from platform_deepl`;
}
const withDeepl = () =>
  sql`insert into platform_deepl (id, api_key) values (true, ${sealSecret(CONSOLE_KEY, DEEPL_KEY)}) on conflict (id) do update set api_key = excluded.api_key`;

async function member(roles: Role[]) {
  const email = `sak${++n}-${Date.now()}@example.test`;
  const name = `Member ${n}`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, name, roles);
  const origin = config.origin;
  const post0 = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post0("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post0("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post0("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  const [staff] = await db.admin<{ id: string }[]>`select id from admin.staff where email = ${email}`;
  return {
    id: staff!.id,
    name,
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    post: (url: string, payload: object = {}) =>
      app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
    put: (url: string, payload: object) => app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
    del: (url: string) => app.inject({ method: "DELETE", url, headers: { cookie, origin } }),
  };
}
const audit = (staffId: string) => db.admin<{ action: string; detail: Record<string, unknown> }[]>`
  select action, detail from admin.audit where staff_id = ${staffId} and action like 'site_assistant.%' order by at, id`;

describe("what the website assistant answers from", () => {
  it("is read by the AI area's readers and changed by its writers only", async () => {
    const auditor = await member(["auditor"]);
    const writer = await member(["admin"]);
    const start = (await auditor.get("/api/site-assistant/knowledge")).json();
    expect(start).toMatchObject({ available: true, deepl: false, useDays: 30, domains: [], links: [], memory: [] });
    expect(start.builtin.map((b: { key: string; enabled: boolean }) => [b.key, b.enabled])).toEqual([
      ["pages", true],
      ["handbooks", true],
      ["company", true],
      ["prices", true],
    ]);
    expect((await auditor.put("/api/site-assistant/knowledge/builtin/handbooks", { enabled: false })).statusCode).toBe(
      403,
    );
    expect((await auditor.post("/api/site-assistant/trials", { question: "Hi", locale: "en" })).statusCode).toBe(403);
    const off = await writer.put("/api/site-assistant/knowledge/builtin/handbooks", { enabled: false });
    expect(off.statusCode).toBe(200);
    expect(off.json().builtin.find((b: { key: string }) => b.key === "handbooks")).toMatchObject({
      enabled: false,
      updatedBy: writer.name,
    });
    expect((await writer.put("/api/site-assistant/knowledge/builtin/nope", { enabled: false })).statusCode).toBe(400);
    expect((await audit(writer.id)).map((a) => a.action)).toEqual(["site_assistant.source_switched"]);
  });

  it("keeps links to own websites, checks the address, and shows what the site found", async () => {
    const writer = await member(["admin"]);
    expect(
      (await writer.put("/api/site-assistant/knowledge/domains/Example.com", { note: "Company site" })).json().domains,
    ).toEqual([expect.objectContaining({ host: "example.com", note: "Company site" })]);
    expect((await writer.put("/api/site-assistant/knowledge/domains/https:%2F%2Fx.example", {})).statusCode).toBe(400);
    for (const url of [
      "http://docs.example.test/manage",
      "https://10.0.0.1/",
      "https://user:pw@docs.example.test/",
      "https://docs.example.test:8443/",
      "not a url",
    ]) {
      expect((await writer.post("/api/site-assistant/knowledge/links", { url })).statusCode, url).toBe(400);
    }
    const added = await writer.post("/api/site-assistant/knowledge/links", {
      url: "https://docs.example.test/manage#top",
      subpages: true,
      maxPages: 30,
    });
    expect(added.statusCode).toBe(200);
    const [link] = added.json().links;
    expect(link).toMatchObject({
      url: "https://docs.example.test/manage",
      subpages: true,
      maxPages: 30,
      enabled: true,
      state: null,
      uses: 0,
    });
    expect(
      (await writer.post("/api/site-assistant/knowledge/links", { url: "https://docs.example.test/manage" })).json()
        .error,
    ).toBe("site_assistant_link_exists");
    // The site read it; then the link changed, so what it found is from before.
    await sql`insert into site.assistant_link_state (link_id, link_version, pages, parts, skipped, error)
      select id, updated_at, 3, 7, 1, null from site.assistant_links where id = ${link.id}`;
    // fixed clock: today and 40 days back by the database's clock, which the code counts with too
    await sql`insert into site.assistant_source_uses (day, source, uses) values (current_date, ${`link:${link.id}`}, 4), (current_date - 40, ${`link:${link.id}`}, 9), (current_date, 'pages', 2)`;
    const seen = (await writer.get("/api/site-assistant/knowledge")).json();
    expect(seen.links[0]).toMatchObject({
      uses: 4,
      state: { current: true, pages: 3, parts: 7, skipped: 1, error: null },
    });
    expect(seen.builtin.find((b: { key: string }) => b.key === "pages").uses).toBe(2);
    const changed = (
      await writer.put(`/api/site-assistant/knowledge/links/${link.id}`, {
        url: "https://docs.example.test/manage",
        subpages: false,
        maxPages: 5,
      })
    ).json();
    expect(changed.links[0]).toMatchObject({ subpages: false, maxPages: 5, state: { current: false } });
    expect((await writer.del(`/api/site-assistant/knowledge/links/${link.id}`)).json().links).toEqual([]);
    expect((await writer.del("/api/site-assistant/knowledge/domains/example.com")).json().domains).toEqual([]);
    expect((await audit(writer.id)).map((a) => a.action)).toEqual([
      "site_assistant.domain_saved",
      "site_assistant.link_added",
      "site_assistant.link_changed",
      "site_assistant.link_removed",
      "site_assistant.domain_removed",
    ]);
  });

  it("translates a memory into the site's other languages, informally, and again only when its text changed", async () => {
    const writer = await member(["admin"]);
    const none = (
      await writer.post("/api/site-assistant/knowledge/memory", {
        language: "de",
        question: "Gibt es eine App?",
        answer: "Ja, für Android.",
        link: "/learning-app",
      })
    ).json();
    expect(none.untranslated).toEqual(["deepl_not_configured"]);
    expect(none.memory[0]).toMatchObject({
      language: "de",
      translations: {},
      translatedAt: null,
      link: "/learning-app",
    });
    await withDeepl();
    const id = none.memory[0].id;
    const again = (await writer.post(`/api/site-assistant/knowledge/memory/${id}/translate`)).json();
    expect(again.untranslated).toEqual(["et"]);
    expect(Object.keys(again.memory[0].translations).sort()).toEqual(["en", "es", "fr", "it"]);
    expect(again.memory[0].translations.en).toEqual({
      question: "EN-GB: Gibt es eine App?",
      answer: "EN-GB: Ja, für Android.",
    });
    expect(deepl.every((q) => q.formality === "prefer_less")).toBe(true);
    // Only the switch changed: no new translation.
    deepl = [];
    const pinned = (
      await writer.put(`/api/site-assistant/knowledge/memory/${id}`, {
        language: "de",
        question: "Gibt es eine App?",
        answer: "Ja, für Android.",
        link: "/learning-app",
        pinned: true,
      })
    ).json();
    expect(deepl).toEqual([]);
    expect(pinned.memory[0]).toMatchObject({
      pinned: true,
      translations: { en: { question: "EN-GB: Gibt es eine App?" } },
    });
    const reworded = (
      await writer.put(`/api/site-assistant/knowledge/memory/${id}`, {
        language: "de",
        question: "Gibt es eine App?",
        answer: "Ja, für Android und Linux.",
        pinned: true,
      })
    ).json();
    expect(deepl.length).toBeGreaterThan(0);
    expect(reworded.memory[0]).toMatchObject({
      link: null,
      translations: { fr: { answer: "FR: Ja, für Android und Linux." } },
    });
    expect(
      (await writer.post("/api/site-assistant/knowledge/memory", { language: "xx", question: "Hm?", answer: "x" }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await writer.post("/api/site-assistant/knowledge/memory", {
          language: "en",
          question: "Is it?",
          answer: "Yes",
          link: "javascript:alert(1)",
        })
      ).statusCode,
    ).toBe(400);
    expect((await writer.del(`/api/site-assistant/knowledge/memory/${id}`)).json().memory).toEqual([]);
  });

  it("pins at most ten memories, since they go with every question", async () => {
    const writer = await member(["admin"]);
    await sql`insert into site.assistant_memory (language, question, answer, pinned) select 'en', 'Question ' || i, 'Answer', true from generate_series(1, 10) i`;
    const res = await writer.post("/api/site-assistant/knowledge/memory", {
      language: "en",
      question: "One more?",
      answer: "No",
      pinned: true,
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("site_assistant_limit");
    expect(
      (
        await writer.post("/api/site-assistant/knowledge/memory", {
          language: "en",
          question: "One more?",
          answer: "Yes, unpinned",
        })
      ).statusCode,
    ).toBe(200);
  });

  it("asks test questions the site answers, at most thirty an hour", async () => {
    const auditor = await member(["auditor"]);
    const writer = await member(["admin"]);
    const asked = (
      await writer.post("/api/site-assistant/trials", { question: "Is there an app?", locale: "de", withAnswer: false })
    ).json();
    expect(asked.trials).toEqual([
      expect.objectContaining({
        question: "Is there an app?",
        locale: "de",
        withAnswer: false,
        state: "waiting",
        requestedBy: writer.name,
        found: [],
        answer: null,
      }),
    ]);
    // The site answers.
    await sql`update site.assistant_trials set state = 'done', done_at = now(), topic = 'learners', answer = 'Ja.', model = 'openai/gpt-6-luna',
      found = ${sql.json([{ source: "memory:x", title: "App", url: "", used: true, memory: true }, { source: "pages", title: "Home", url: "/", used: false }, { nope: 1 }] as never)}`;
    const [trial] = (await auditor.get("/api/site-assistant/trials")).json().trials;
    expect(trial).toMatchObject({ state: "done", topic: "learners", answer: "Ja.", model: "openai/gpt-6-luna" });
    expect(trial.found).toEqual([
      { source: "memory:x", title: "App", url: "", used: true, memory: true },
      { source: "pages", title: "Home", url: "/", used: false },
    ]);
    await sql`insert into site.assistant_trials (question, locale) select 'Q' || i, 'en' from generate_series(1, 29) i`;
    const limited = await writer.post("/api/site-assistant/trials", { question: "One more", locale: "en" });
    expect(limited.statusCode).toBe(409);
    // The page shows the last twenty.
    expect((await writer.del(`/api/site-assistant/trials/${trial.id}`)).json().trials).toHaveLength(20);
    // An unknown one is said; a removal is in the log.
    expect((await writer.del(`/api/site-assistant/trials/${trial.id}`)).statusCode).toBe(404);
    expect(
      (
        await sql<
          { n: number }[]
        >`select count(*)::int as n from admin.audit where action = 'site_assistant.trial_removed' and detail->>'id' = ${String(trial.id)}`
      )[0]!.n,
    ).toBe(1);
    expect((await sql`select count(*)::int as n from site.assistant_trials`)[0]!.n).toBe(29);
  });

  it("reaches the site's tables only through the site's roles", async () => {
    // The console's own role has no rights on them; it takes the editor's or the reader's for a transaction.
    await expect(db.admin`select * from site.assistant_memory`).rejects.toMatchObject({ code: "42501" });
    const [reader] = await sql<
      { ok: boolean }[]
    >`select has_table_privilege('academy_site_assistant_reader', 'site.assistant_memory', 'select') as ok`;
    expect(reader!.ok).toBe(false);
  });
});
