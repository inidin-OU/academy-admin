// Exercises “Termly's HTML, cleaned” with in-process HTTP requests.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth } from "../src/auth.js";
import { loadConfig, type Config } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { cleanTermlyHtml, refreshLegalTexts } from "../src/legal-texts.js";
import { connect } from "./db.js";
import { sealSecret } from "../src/org-audit.js";
import { renderLegalMarkdown } from "../src/own-legal-texts.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

/*
 * The platform's Termly policies kept in the database (the portal's ADR 0275), against a stand-in
 * for Termly's public API: /v1/consumer/policies/<id> (facts) and …/content (the HTML).
 */
const PRIVACY = "86356b29-8673-421b-99d7-cef14e362cd0";
const COOKIES = "c876730c-828c-4344-87df-0bbf04bfccc6";
const GONE = "00000000-0000-4000-8000-000000000000";

const TERMLY_HTML = (body: string) => `<style>[data-custom-class='body'] * { color: #595959 !important; }</style>
<div data-custom-class="body"><div><strong><span style="font-size: 26px;"><span data-custom-class="title"><h1>PRIVACY POLICY</h1></span></span></strong></div>
<div><span data-custom-class="subtitle"><strong>Last updated November 06, 2026</strong></span></div><div><br></div>
${body}</div>`;
const policies = new Map<string, { meta: Record<string, unknown>; content: Record<string, unknown> } | "down">();
const set = (id: string, name: string, version: number, body: string, locales = ["en"]) =>
  policies.set(id, {
    meta: {
      uuid: id,
      name,
      document_version: version,
      released_date: "2026-11-08T10:23:18-05:00",
      total_published_count: version,
      expired: false,
      created_locales: locales,
    },
    content: { content: TERMLY_HTML(body), created_locales: locales, locale: "en" },
  });

let fake: Server;
let config: Config;
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
const requests: string[] = [];
const deeplRequests: { text: string[]; target_lang: string; tag_handling: string; ignore_tags: string[] }[] = [];
const CONSOLE_KEY = Buffer.alloc(32, 9);
const DEEPL_KEY = "deepl-test-key:fx";

beforeAll(async () => {
  fake = createServer((req, res) => {
    const url = new URL(req.url!, "http://local");
    requests.push(url.pathname);
    // DeepL: every text back with its target language before it, the <keep> parts untouched.
    if (url.pathname === "/v2/translate") {
      let body = "";
      req
        .on("data", (c: Buffer) => (body += c))
        .on("end", () => {
          const q = JSON.parse(body) as {
            text: string[];
            target_lang: string;
            tag_handling: string;
            ignore_tags: string[];
          };
          deeplRequests.push(q);
          if (req.headers.authorization !== `DeepL-Auth-Key ${DEEPL_KEY}`) return res.writeHead(403).end("{}");
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ translations: q.text.map((t) => ({ text: `${q.target_lang}: ${t}` })) }));
        });
      return;
    }
    const m = /^\/api\/v1\/consumer\/policies\/([0-9a-f-]+)(\/content)?$/.exec(url.pathname);
    const policy = m ? policies.get(m[1]!) : undefined;
    res.setHeader("content-type", "application/json");
    if (policy === "down") return res.writeHead(503).end("{}");
    if (!m || !policy) return res.writeHead(404).end(JSON.stringify({ error: "Policy Not Found" }));
    res.end(JSON.stringify(m[2] ? policy.content : policy.meta));
  });
  await new Promise<void>((done) => fake.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  const loaded = loadConfig();
  config = {
    ...loaded,
    logLevel: "silent" as const,
    termlyUrl: `${base}/api`,
    consoleKey: CONSOLE_KEY,
    ai: { ...loaded.ai, deeplUrl: base },
  };
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
});
afterAll(async () => {
  await sql`delete from legal_documents`;
  await sql`delete from platform_legal_texts`;
  await sql`delete from platform_deepl`;
  await sql`delete from legal_document_texts where termly_id in (${PRIVACY}, ${COOKIES}, ${GONE})`;
  await app.close();
  await end();
  await new Promise((done) => fake.close(done));
});

let n = 0;
async function operator() {
  const email = `legal${++n}-${Date.now()}@example.test`;
  const origin = config.origin;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Operator ${n}`, ["operations"]);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    post: (url: string, payload: object = {}) =>
      app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
    put: (url: string, payload: object) => app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
    del: (url: string) => app.inject({ method: "DELETE", url, headers: { cookie, origin } }),
  };
}
const texts = (id: string) => sql<
  { html: string; name: string; documentVersion: number | null; locales: string[]; fetchedAt: Date; checkedAt: Date }[]
>`
  select html, name, document_version, locales, fetched_at, checked_at from legal_document_texts where termly_id = ${id} order by id`;

describe("Termly's HTML, cleaned", () => {
  it("keeps the structure and drops styles, scripts, Termly's title and template tags", () => {
    const html = cleanTermlyHtml(
      TERMLY_HTML(`
      <div><h2 id="toc"><strong>TABLE OF CONTENTS</strong></h2></div>
      <div><span style="color:red" data-custom-class="body_text"><bdt class="block-component">We process <em>data</em>.</bdt></span> <a href="#toc" onclick="steal()">Up</a></div>
      <ul><li data-custom-class="body_text">One</li></ul>
      <table><thead><tr><th>Category</th></tr></thead><tbody><tr><td>A</td></tr></tbody></table>
      <div><a href="https://stripe.com/en/privacy" target="_self">Stripe</a> <a href="javascript:alert(1)">bad</a> <a href="mailto:privacy@example.test">mail</a></div>
      <script>alert(1)</script><img src="x" onerror="alert(1)"><iframe src="https://evil.test"></iframe>`),
    );
    expect(html).not.toMatch(
      /style|script|onclick|onerror|bdt|data-custom-class|iframe|img|javascript|PRIVACY POLICY|alert/i,
    );
    expect(html).toContain("<strong>Last updated November 06, 2026</strong>");
    expect(html).toContain('<h2 id="legal-toc"><strong>TABLE OF CONTENTS</strong></h2>');
    expect(html).toContain('We process <em>data</em>. <a href="#legal-toc">Up</a>');
    expect(html).toContain("<ul><li>One</li></ul>");
    expect(html).toContain(
      "<table><thead><tr><th>Category</th></tr></thead><tbody><tr><td>A</td></tr></tbody></table>",
    );
    expect(html).toContain(
      '<a href="https://stripe.com/en/privacy" target="_blank" rel="noopener noreferrer">Stripe</a>',
    );
    expect(html).toContain('<a href="mailto:privacy@example.test">mail</a>');
  });
});

describe("the platform's legal texts from Termly (the portal's ADR 0275)", () => {
  it("fetches a policy when it is linked, and shows what it kept", async () => {
    await sql`delete from legal_documents`;
    set(PRIVACY, "Privacy Policy", 3, "<div>We process your data lawfully and for clear purposes only.</div>");
    const ops = await operator();
    const saved = await ops.put("/api/legal", {
      documents: { privacy: `https://app.termly.io/policy-viewer/policy.html?policyUUID=${PRIVACY}` },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().outcome).toEqual([{ key: "privacy", termlyId: PRIVACY, ok: true, changed: true }]);
    const [text] = await texts(PRIVACY);
    expect(text).toMatchObject({ name: "Privacy Policy", documentVersion: 3, locales: ["en"] });
    expect(text!.html).toContain("<div>We process your data lawfully and for clear purposes only.</div>");
    expect(saved.json().status.privacy).toMatchObject({
      error: null,
      text: { name: "Privacy Policy", version: 3, releasedAt: "2026-11-08T15:23:18.000Z" },
    });
    // Saving the same id again fetches nothing: its text is there.
    requests.length = 0;
    expect((await ops.put("/api/legal", { documents: { privacy: PRIVACY } })).json().outcome).toEqual([]);
    expect(requests).toEqual([]);
  });

  it("keeps one row per text: an unchanged text is only checked, a changed one is a new row", async () => {
    const ops = await operator();
    const before = (await texts(PRIVACY))[0]!;
    expect((await ops.post("/api/legal/fetch")).json().outcome).toEqual([
      { key: "privacy", termlyId: PRIVACY, ok: true, changed: false },
    ]);
    const same = await texts(PRIVACY);
    expect(same).toHaveLength(1);
    expect(same[0]!.checkedAt.getTime()).toBeGreaterThan(before.checkedAt.getTime());
    set(
      PRIVACY,
      "Privacy Policy",
      4,
      "<div>We process your data lawfully, for clear purposes, and keep it short.</div>",
      ["de", "en"],
    );
    expect((await ops.post("/api/legal/fetch")).json().outcome[0]).toMatchObject({ ok: true, changed: true });
    const both = await texts(PRIVACY);
    expect(both.map((t) => t.documentVersion)).toEqual([3, 4]);
    expect(both[1]!.locales).toEqual(["de", "en"]);
  });

  it("keeps the last good text when Termly fails, and says why", async () => {
    const ops = await operator();
    policies.set(PRIVACY, "down");
    const res = (await ops.post("/api/legal/fetch")).json();
    expect(res.outcome[0]).toMatchObject({ ok: false, error: "Termly answered 503" });
    expect(res.status.privacy).toMatchObject({ error: "Termly answered 503", text: { version: 4 } });
    expect(await texts(PRIVACY)).toHaveLength(2);
    // An unknown id and a text with nothing left after cleaning are failures too.
    expect((await ops.put("/api/legal", { documents: { cookies: GONE } })).json().status.cookies).toEqual({
      checkedAt: expect.any(String),
      error: "Termly knows no published policy with this id",
      text: null,
    });
    set(COOKIES, "Cookie Policy", 1, "<div><style>x</style></div>");
    expect((await ops.put("/api/legal", { documents: { cookies: COOKIES } })).json().outcome[0]).toMatchObject({
      ok: false,
      error: "Termly's text came out empty after cleaning",
    });
    // Termly answers again: the error is gone.
    set(
      PRIVACY,
      "Privacy Policy",
      4,
      "<div>We process your data lawfully, for clear purposes, and keep it short.</div>",
      ["de", "en"],
    );
    expect((await ops.post("/api/legal/fetch")).json().status.privacy.error).toBeNull();
  });

  it("looks at Termly again once a day", async () => {
    set(COOKIES, "Cookie Policy", 2, "<div>We use only the cookies the platform needs to work.</div>");
    await sql`update legal_documents set checked_at = now() - interval '25 hours' where key = 'cookies'`;
    await sql`update legal_documents set checked_at = now() - interval '1 hour' where key = 'privacy'`;
    const out = await refreshLegalTexts(db.core, config.termlyUrl, "due");
    expect(out).toEqual([{ key: "cookies", termlyId: COOKIES, ok: true, changed: true }]);
  });

  it("fetches only for a signed-in team member", async () => {
    expect(
      (await app.inject({ method: "POST", url: "/api/legal/fetch", payload: {}, headers: { origin: config.origin } }))
        .statusCode,
    ).toBe(401);
  });
});

describe("sources: Termly with or without sync, or own texts (the portal's ADR 0280)", () => {
  it("keeps a Termly text as last fetched while sync is off, and fetches it on request", async () => {
    await sql`delete from legal_documents`;
    set(
      PRIVACY,
      "Privacy Policy",
      5,
      "<div>Kept text: we process your data lawfully and for clear purposes only.</div>",
    );
    const ops = await operator();
    const saved = await ops.put("/api/legal", {
      documents: { privacy: { source: "termly", termlyId: PRIVACY, sync: false } },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    // A new id is fetched once even without sync: a kept text needs a first copy.
    expect(saved.json().outcome).toEqual([{ key: "privacy", termlyId: PRIVACY, ok: true, changed: true }]);
    expect(saved.json().documents.privacy).toEqual({
      source: "termly",
      termlyId: PRIVACY,
      sync: false,
      defaultLanguage: "en",
    });
    set(
      PRIVACY,
      "Privacy Policy",
      6,
      "<div>Changed at Termly: a new text that waits until it is fetched by hand.</div>",
    );
    await sql`update legal_documents set checked_at = now() - interval '3 days' where key = 'privacy'`;
    expect(await refreshLegalTexts(db.core, config.termlyUrl, "due")).toEqual([]);
    const fetched = (await ops.post("/api/legal/fetch")).json();
    expect(fetched.outcome).toEqual([{ key: "privacy", termlyId: PRIVACY, ok: true, changed: true }]);
    expect(fetched.status.privacy.text.version).toBe(6);
  });

  it("writes own texts in Markdown per language, as HTML of the same plain structure", async () => {
    const ops = await operator();
    expect(
      (await ops.put("/api/legal", { documents: { imprint: { source: "own", defaultLanguage: "de" } } })).json()
        .documents.imprint,
    ).toEqual({ source: "own", termlyId: null, sync: true, defaultLanguage: "de" });
    const markdown =
      "*Stand: November 2026*\n\n## Anbieter\n\n{company}  \n{address}\n\n- E-Mail: {email}\n- [Kontakt](https://example.test/contact)\n\n<script>alert(1)</script>";
    const saved = await ops.put("/api/legal/texts/imprint/de", { title: "Impressum", markdown });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().texts.imprint).toEqual([
      {
        language: "de",
        title: "Impressum",
        translatedFrom: null,
        updatedAt: expect.any(String),
        length: markdown.length,
      },
    ]);
    const [row] = await sql<
      { html: string; markdown: string }[]
    >`select html, markdown from platform_legal_texts where key = 'imprint' and language = 'de'`;
    expect(row!.markdown).toBe(markdown);
    expect(row!.html).toBe(
      '<p><em>Stand: November 2026</em></p>\n<h2>Anbieter</h2>\n<p>{company}<br />{address}</p>\n<ul>\n<li>E-Mail: {email}</li>\n<li><a href="https://example.test/contact" target="_blank" rel="noopener noreferrer">Kontakt</a></li>\n</ul>',
    );
    expect((await ops.get("/api/legal/texts/imprint/de")).json()).toMatchObject({
      language: "de",
      title: "Impressum",
      markdown,
      translatedFrom: null,
    });
    expect((await ops.get("/api/legal/texts/imprint/fr")).statusCode).toBe(404);
    expect(
      (await ops.put("/api/legal/texts/imprint/de", { title: null, markdown: "<script>x</script>" })).json().error,
    ).toBe("legal_text_empty");
    expect((await ops.put("/api/legal/texts/nonsense/de", { title: null, markdown: "x" })).statusCode).toBe(400);
    expect((await ops.post("/api/legal/preview", { markdown: "# Title\n\nText" })).json()).toEqual({
      html: "<h2>Title</h2>\n<p>Text</p>",
    });
  });

  it("translates an own text and its title with DeepL, keeping placeholders, links and the Markdown", async () => {
    const ops = await operator();
    expect((await ops.post("/api/legal/texts/imprint/translate", { from: "de", to: ["en"] })).json().error).toBe(
      "deepl_not_configured",
    );
    await sql`insert into platform_deepl (id, api_key) values (true, ${sealSecret(CONSOLE_KEY, DEEPL_KEY)}) on conflict (id) do update set api_key = excluded.api_key`;
    expect((await ops.get("/api/legal")).json().deepl).toBe(true);
    await ops.put("/api/legal/texts/imprint/fr", { title: "Mentions", markdown: "Écrit à la main." });
    const res = await ops.post("/api/legal/texts/imprint/translate", { from: "de", to: ["en", "fr", "de"] });
    expect(res.statusCode, res.body).toBe(200);
    // French was written by hand: kept; German is the source.
    expect(res.json().outcome).toEqual([
      { language: "en", ok: true },
      { language: "fr", ok: false, skipped: true },
    ]);
    const last = deeplRequests.at(-1)!;
    expect(last).toMatchObject({ target_lang: "EN-GB", tag_handling: "xml", ignore_tags: ["keep"] });
    expect(last.text).toContain("<keep>{company}</keep>");
    expect(last.text).toContain("[Kontakt<keep>](https://example.test/contact)</keep>");
    const en = (await ops.get("/api/legal/texts/imprint/en")).json();
    expect(en).toMatchObject({ title: "EN-GB: Impressum", translatedFrom: "de" });
    expect(en.markdown).toContain("## EN-GB: Anbieter");
    expect(en.markdown).toContain("EN-GB: {company}  \nEN-GB: {address}");
    expect(en.markdown).toContain("- EN-GB: [Kontakt](https://example.test/contact)");
    // With overwrite the hand-written French goes too; a translated text is marked as one.
    expect(
      (await ops.post("/api/legal/texts/imprint/translate", { from: "de", to: ["fr"], overwrite: true })).json()
        .outcome,
    ).toEqual([{ language: "fr", ok: true }]);
    expect((await ops.get("/api/legal/texts/imprint/fr")).json().translatedFrom).toBe("de");
    // Writing a translated text by hand makes it hand-written again.
    await ops.put("/api/legal/texts/imprint/fr", { title: "Mentions légales", markdown: "Revu à la main." });
    expect((await ops.get("/api/legal/texts/imprint/fr")).json().translatedFrom).toBeNull();
    expect(
      (await ops.del("/api/legal/texts/imprint/fr")).json().texts.imprint.map((t: { language: string }) => t.language),
    ).toEqual(["de", "en"]);
  });

  it("renders Markdown down to the plain structure only", () => {
    expect(
      renderLegalMarkdown(
        "# H1\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n[x](javascript:alert(1)) <img src=x onerror=alert(1)>",
      ),
    ).toBe(
      "<h2>H1</h2>\n<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n<p><a>x</a> </p>",
    );
  });
});
