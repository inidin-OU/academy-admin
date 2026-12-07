// The console's commons: the web search accounts (Mojeek, Brave), the knowledge sources by API, the knowledge
// providers, the trusted sites, the glossary and the overview. The set-up (fake search server, both apps, staff
// helper) is in commons-setup.ts; this file holds the cases.
import { describe, expect, it } from "vitest";
import { openSecret } from "../src/org-audit.js";
import { BRAVE_KEY, consoleKey, member, MOJEEK_KEY, queries, sql, useCommonsApp } from "./commons-setup.js";

/** While true, the fake Mojeek and Brave refuse every key, as after the key was revoked (switched by the cases). */
let refuse = false;
useCommonsApp(() => refuse);

describe("the web search accounts", () => {
  it("checks a key with one query, seals it, never shows it, and keeps the order", async () => {
    const content = await member(["content"]);
    const auditor = await member(["auditor"]);
    const ops = await member(["operations"]);
    expect((await ops.get("/api/commons")).statusCode).toBe(403);
    expect((await auditor.post("/api/search/connections", { vendor: "mojeek", apiKey: MOJEEK_KEY })).statusCode).toBe(
      403,
    );
    expect(
      (await content.keyless.post("/api/search/connections", { vendor: "mojeek", apiKey: MOJEEK_KEY })).json().error,
    ).toBe("no_console_key");
    expect((await content.post("/api/search/connections", { vendor: "bing", apiKey: MOJEEK_KEY })).statusCode).toBe(
      400,
    );
    expect((await content.post("/api/search/try", { q: "GDPR" })).json().error).toBe("search_not_configured");

    const refused = await content.post("/api/search/connections", { vendor: "mojeek", apiKey: "not-the-right-key" });
    expect([refused.statusCode, refused.json().error]).toEqual([400, "integration_key_invalid"]);
    const added = await content.post("/api/search/connections", {
      vendor: "mojeek",
      apiKey: MOJEEK_KEY,
      monthlyBudget: 5,
    });
    expect(added.statusCode).toBe(201);
    expect(added.body).not.toContain(MOJEEK_KEY);
    const mojeek = added.json().id as string;
    expect(added.json().search[0]).toMatchObject({
      id: mojeek,
      name: "Mojeek",
      vendor: "mojeek",
      keyHint: "mojeek…6789",
      position: 0,
      pricePer1000: 2.3,
      monthlyBudget: 5,
      checkError: null,
    });
    const brave = (
      await content.post("/api/search/connections", {
        vendor: "brave",
        apiKey: BRAVE_KEY,
        name: "Brave fallback",
        pricePer1000: null,
      })
    ).json().id as string;

    // As the portal's searchConnections() reads them: the key as base64 of the sealed bytes, in their order.
    const rows = await sql<
      {
        id: string;
        vendor: string;
        apiKey: string;
        position: number;
        pricePer1000: string | null;
        updatedBy: string | null;
        checkedAt: Date | null;
      }[]
    >`
      select id, name, vendor, api_key, key_hint, position, price_per_1000, monthly_budget_eur, checked_at, check_error, updated_by
      from search_connections where tenant_id is null order by position, created_at`;
    expect(rows.map((r) => [r.id, r.position, r.pricePer1000])).toEqual([
      [mojeek, 0, "2.3000"],
      [brave, 1, null],
    ]);
    expect(rows.map((r) => openSecret(consoleKey, Buffer.from(r.apiKey, "base64")))).toEqual([MOJEEK_KEY, BRAVE_KEY]);
    expect(rows.every((r) => r.updatedBy === null && r.checkedAt)).toBe(true);

    expect((await content.put("/api/search/order", { ids: [brave] })).json().error).toBe("validation_failed");
    const ordered = (await content.put("/api/search/order", { ids: [brave, mojeek] })).json().search;
    expect(ordered.map((s: { id: string; position: number }) => [s.id, s.position])).toEqual([
      [brave, 0],
      [mojeek, 1],
    ]);

    // A new key is checked before it replaces the old one; without one the sealed key stays.
    expect(
      (await content.patch(`/api/search/connections/${mojeek}`, { apiKey: "another-wrong-key" })).json().error,
    ).toBe("integration_key_invalid");
    const [before] = await sql<{ apiKey: string }[]>`select api_key from search_connections where id = ${mojeek}`;
    expect(
      (await content.patch(`/api/search/connections/${mojeek}`, { name: "Mojeek main", pricePer1000: null }))
        .statusCode,
    ).toBe(200);
    const [after] = await sql<
      { apiKey: string; name: string; pricePer1000: string | null }[]
    >`select api_key, name, price_per_1000 from search_connections where id = ${mojeek}`;
    expect([after!.apiKey, after!.name, after!.pricePer1000]).toEqual([before!.apiKey, "Mojeek main", null]);

    // The check keeps its result; a revoked key shows as the provider's refusal.
    refuse = true;
    const checked = (await content.post(`/api/search/connections/${brave}/check`)).json().search;
    expect(checked.find((s: { id: string }) => s.id === brave).checkError).toBe(
      "Brave Search did not accept this key: bad token",
    );
    refuse = false;
    expect((await content.post(`/api/search/connections/${brave}/check`)).json().search[0].checkError).toBeNull();
    expect((await content.keyless.post(`/api/search/connections/${brave}/check`)).json().error).toBe("no_console_key");
    expect((await content.post("/api/search/connections/00000000-0000-4000-8000-000000000000/check")).statusCode).toBe(
      404,
    );

    // A try asks the accounts in their order and counts the query where the portal counts it.
    expect((await content.post("/api/search/try", { q: "x" })).statusCode).toBe(400);
    const tried = (await content.post("/api/search/try", { q: "data protection" })).json();
    expect(tried).toMatchObject({
      vendor: "brave",
      hits: [{ url: "https://example.org/a", title: "A", snippet: "first", date: null }],
    });
    expect(queries.at(-1)).toBe("data protection");
    const overview = (await auditor.get("/api/commons")).json().overview;
    expect(overview.search.find((s: { id: string }) => s.id === brave).queriesThisMonth).toBe(1);
    expect(JSON.stringify(overview)).not.toContain(BRAVE_KEY);

    expect((await content.del(`/api/search/connections/${brave}`)).statusCode).toBe(200);
    expect((await content.del(`/api/search/connections/${brave}`)).statusCode).toBe(404);
    const [usage] = await sql<
      { connectionId: string | null }[]
    >`select connection_id from search_usage order by id desc limit 1`;
    expect(usage!.connectionId).toBeNull();
    await content.del(`/api/search/connections/${mojeek}`);
    const log = await sql<
      { action: string; detail: object }[]
    >`select action, detail from admin.audit where action like 'search_%'`;
    expect(log.map((e) => e.action)).toEqual(
      expect.arrayContaining([
        "search_connection_added",
        "search_order_changed",
        "search_connection_changed",
        "search_connection_removed",
      ]),
    );
    expect(JSON.stringify(log)).not.toContain("key-0123");
  }, 60_000);
});

describe("the knowledge sources by API", () => {
  it("switches on only connected sources, seals their keys and keeps them unless replaced", async () => {
    const content = await member(["content"]);
    const auditor = await member(["auditor"]);
    const list = (await auditor.get("/api/commons/apis")).json().apis as {
      kind: string;
      status: string;
      enabled: boolean;
      hasKey: boolean;
      languages: string[];
      perMinute: number;
    }[];
    expect(list.length).toBe(34);
    expect(list.find((a) => a.kind === "wikipedia")).toMatchObject({
      status: "available",
      enabled: false,
      hasKey: false,
      perMinute: 60,
    });
    expect((await auditor.put("/api/commons/apis/wikipedia", { enabled: true })).statusCode).toBe(403);
    expect((await content.put("/api/commons/apis/nope", { enabled: true })).statusCode).toBe(400);
    expect((await content.put("/api/commons/apis/wikidata", { enabled: true })).json().error).toBe(
      "source_not_available",
    );
    expect((await content.put("/api/commons/apis/core", { enabled: true })).json().error).toBe("source_not_available");
    expect((await content.put("/api/commons/apis/google_devknowledge", { enabled: true })).json().error).toBe(
      "validation_failed",
    );
    expect(
      (
        await content.keyless.put("/api/commons/apis/google_devknowledge", {
          enabled: true,
          apiKey: "AIza-secret-key-1234",
        })
      ).json().error,
    ).toBe("no_console_key");

    const saved = await content.put("/api/commons/apis/google_devknowledge", {
      enabled: true,
      apiKey: "AIza-secret-key-1234",
      perMinute: 30,
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.body).not.toContain("AIza");
    expect(saved.json().apis.find((a: { kind: string }) => a.kind === "google_devknowledge")).toMatchObject({
      enabled: true,
      hasKey: true,
      perMinute: 30,
    });
    await content.put("/api/commons/apis/wikipedia", {
      enabled: true,
      contact: "mailto:team@example.test",
      languages: ["de", "en"],
      fields: ["law", "tech"],
      trust: "expert",
    });

    // As the portal's KnowledgeApis reads them: the key as sealed bytes, the settings as JSON.
    const read = async () => sql<
      {
        kind: string;
        enabled: boolean;
        apiKey: Buffer | null;
        contact: string | null;
        settings: Record<string, unknown>;
        updatedBy: string | null;
      }[]
    >`
      select kind, enabled, api_key, contact, settings, updated_at, updated_by from commons_api_sources order by kind`;
    const [google, wiki] = await read();
    expect(openSecret(consoleKey, google!.apiKey!)).toBe("AIza-secret-key-1234");
    expect(google!.settings).toEqual({ perMinute: 30 });
    expect(wiki).toMatchObject({
      kind: "wikipedia",
      enabled: true,
      apiKey: null,
      contact: "mailto:team@example.test",
      settings: { languages: ["de", "en"], fields: ["law", "tech"], trust: "expert" },
      updatedBy: null,
    });

    // Saved without a key, the stored one stays; an empty one removes it.
    await content.put("/api/commons/apis/google_devknowledge", { enabled: false });
    expect((await read())[0]!.apiKey!.equals(google!.apiKey!)).toBe(true);
    await content.put("/api/commons/apis/google_devknowledge", { enabled: false, apiKey: "" });
    expect((await read())[0]!.apiKey).toBeNull();
    const log = await sql<
      { detail: { key: string } }[]
    >`select detail from admin.audit where action = 'commons_api_saved' and detail->>'kind' = 'google_devknowledge' order by at`;
    expect(log.map((e) => e.detail.key)).toEqual(["set", "kept", "removed"]);
  }, 60_000);
});

describe("the knowledge providers", () => {
  it("keeps the platform's providers with their contract, the key sealed and never shown", async () => {
    const content = await member(["content"]);
    const auditor = await member(["auditor"]);
    const body = {
      name: "Statista",
      protocol: "rest",
      endpoint: "https://api.example.test/search",
      authHeader: "X-API-Key",
      secret: "provider-secret-0123",
      rest: { method: "GET", queryParam: "q", resultsPath: "data.items" },
      rights: "Read for the course at hand",
      duties: ["Name the source"],
      languages: ["de", "en"],
      enabled: true,
      costPerCall: 0.05,
      monthlyEur: 20,
    };
    expect((await auditor.post("/api/commons/providers", body)).statusCode).toBe(403);
    expect((await content.post("/api/commons/providers", { ...body, protocol: "mcp" })).statusCode).toBe(400);
    expect(
      (await content.post("/api/commons/providers", { ...body, endpoint: "http://api.example.test" })).statusCode,
    ).toBe(400);
    expect((await content.keyless.post("/api/commons/providers", body)).json().error).toBe("no_console_key");

    const added = await content.post("/api/commons/providers", body);
    expect(added.statusCode).toBe(201);
    expect(added.body).not.toContain("provider-secret");
    const p = added.json().provider;
    expect(p).toMatchObject({
      name: "Statista",
      hasSecret: true,
      mcp: null,
      rest: {
        method: "GET",
        queryParam: "q",
        params: {},
        resultsPath: "data.items",
        titlePath: "title",
        urlPath: "url",
        textPath: "text",
      },
      costPerCall: 0.05,
      monthlyEur: 20,
      calls: 0,
      spentEur: 0,
      trust: "expert",
    });

    // As the portal's KnowledgeProviders reads them in the platform's scope.
    const row = async () =>
      (
        await sql<
          {
            tenantId: string | null;
            secret: string | null;
            config: Record<string, unknown>;
            duties: string[];
            createdBy: string | null;
          }[]
        >`
      select p.*, coalesce(c.calls, 0)::int as calls from platform.knowledge_providers p
      left join lateral (select count(*) as calls from platform.knowledge_provider_calls k where k.provider_id = p.id) c on true where p.id = ${p.id}`
      )[0]!;
    const first = await row();
    expect([first.tenantId, first.createdBy, first.duties, first.config.resultsPath]).toEqual([
      null,
      null,
      ["Name the source"],
      "data.items",
    ]);
    expect(openSecret(consoleKey, Buffer.from(first.secret!, "base64"))).toBe("provider-secret-0123");

    const { secret: _, ...withoutSecret } = body;
    expect(
      (await content.put(`/api/commons/providers/${p.id}`, { ...withoutSecret, name: "Statista DE" })).json().provider,
    ).toMatchObject({ name: "Statista DE", hasSecret: true });
    expect((await row()).secret).toBe(first.secret);
    expect(
      (await content.put(`/api/commons/providers/${p.id}`, { ...withoutSecret, secret: null })).json().provider
        .hasSecret,
    ).toBe(false);
    expect((await auditor.get("/api/commons/providers")).json().providers.map((x: { id: string }) => x.id)).toContain(
      p.id,
    );
    expect(
      (await content.put("/api/commons/providers/00000000-0000-4000-8000-000000000000", withoutSecret)).statusCode,
    ).toBe(404);
    expect((await content.del(`/api/commons/providers/${p.id}`)).statusCode).toBe(200);
    expect((await content.del(`/api/commons/providers/${p.id}`)).statusCode).toBe(404);
  }, 60_000);
});

describe("the trusted sites", () => {
  it("puts own entries before the built-in list and ranks the register's sources again", async () => {
    const content = await member(["content"]);
    const auditor = await member(["auditor"]);
    const [a] = await sql<
      { id: string }[]
    >`insert into kit_sources (url, host, trust, status) values ('https://docs.example.org/guide', 'docs.example.org', 'general', 'ok') returning id`;
    const [b] = await sql<
      { id: string }[]
    >`insert into kit_sources (url, host, trust, status) values ('https://example.com/x', 'example.com', 'general', 'ok') returning id`;
    const [w] = await sql<
      { id: string }[]
    >`insert into kit_sources (url, host, trust, status) values ('https://de.wikipedia.org/wiki/DSGVO', 'de.wikipedia.org', 'unknown', 'ok') returning id`;
    const trustOf = async (id: string) =>
      (await sql<{ trust: string }[]>`select trust from kit_sources where id = ${id}`)[0]!.trust;

    const builtIn = (await auditor.get("/api/commons/trust")).json().sites as {
      host: string;
      builtIn: boolean;
      kind: string;
    }[];
    expect(builtIn.every((s) => s.builtIn)).toBe(true);
    expect(builtIn.find((s) => s.host === "eur-lex.europa.eu")!.kind).toBe("law");
    expect((await auditor.post("/api/commons/trust", { host: "example.org", trust: "official" })).statusCode).toBe(403);
    expect((await content.post("/api/commons/trust", { host: "not a host", trust: "official" })).statusCode).toBe(400);

    const saved = (
      await content.post("/api/commons/trust", {
        host: "Example.org",
        trust: "official",
        license: "cc_by",
        fields: ["standards"],
        note: "A standards body",
      })
    ).json().sites;
    expect(saved[0]).toEqual({
      host: "example.org",
      trust: "official",
      license: "cc_by",
      group: null,
      note: "A standards body",
      fields: ["standards"],
      builtIn: false,
      kind: "standard",
      refreshDays: null,
    });
    expect([await trustOf(a!.id), await trustOf(b!.id)]).toEqual(["official", "general"]);
    // A built-in host saved again comes once, as the own entry; its sources are ranked by it.
    const wiki = (
      await content.post("/api/commons/trust", {
        host: ".wikipedia.org",
        trust: "low",
        kind: "reference",
        refreshDays: 14,
      })
    ).json().sites;
    expect(wiki.filter((s: { host: string }) => s.host === ".wikipedia.org")).toEqual([
      expect.objectContaining({ builtIn: false, trust: "low", refreshDays: 14 }),
    ]);
    expect(await trustOf(w!.id)).toBe("low");
    const [row] = await sql<
      { fields: string[] | null; createdBy: string | null }[]
    >`select fields, created_by from commons_trust_list where host = 'example.org'`;
    expect(row).toEqual({ fields: ["standards"], createdBy: null });

    // Removed, the built-in list (or nothing) ranks them again.
    expect((await content.del("/api/commons/trust?host=.wikipedia.org")).statusCode).toBe(200);
    expect(await trustOf(w!.id)).toBe("general");
    expect(
      (await content.del("/api/commons/trust?host=example.org"))
        .json()
        .sites.some((s: { host: string }) => s.host === "example.org"),
    ).toBe(false);
    expect(await trustOf(a!.id)).toBe("general");
    expect((await content.del("/api/commons/trust?host=example.org")).statusCode).toBe(404);
  }, 60_000);
});

describe("the glossary and the overview", () => {
  it("fixes a term as the team sets it and counts the register", async () => {
    const content = await member(["content"]);
    const auditor = await member(["auditor"]);
    const [term] = await sql<
      { id: string }[]
    >`insert into commons_terms (domain, language, term, rendering, kind) values ('law', 'de', 'data controller', 'Verantwortlicher', 'official') returning id`;
    await sql`insert into commons_terms (domain, language, term, rendering, kind) values ('tech', 'fr', 'firewall', 'pare-feu', 'introduced')`;
    const terms = (await auditor.get("/api/commons/terms?domain=law&language=de")).json().terms;
    expect(terms).toEqual([
      expect.objectContaining({
        id: term!.id,
        term: "data controller",
        rendering: "Verantwortlicher",
        kind: "official",
        fixed: false,
      }),
    ]);
    expect((await auditor.put(`/api/commons/terms/${term!.id}`, { rendering: "x", kind: "original" })).statusCode).toBe(
      403,
    );
    expect((await content.put(`/api/commons/terms/${term!.id}`, { rendering: "x", kind: "slang" })).statusCode).toBe(
      400,
    );
    expect(
      (
        await content.put(`/api/commons/terms/${term!.id}`, { rendering: "Verantwortliche Stelle", kind: "official" })
      ).json(),
    ).toEqual({ saved: true });
    const [fixed] = await sql<
      { rendering: string; fixed: boolean }[]
    >`select rendering, fixed from commons_terms where id = ${term!.id}`;
    expect(fixed).toEqual({ rendering: "Verantwortliche Stelle", fixed: true });
    expect((await content.del(`/api/commons/terms/${term!.id}`)).json()).toEqual({ removed: true });
    expect((await content.del(`/api/commons/terms/${term!.id}`)).statusCode).toBe(404);

    const overview = (await auditor.get("/api/commons")).json().overview;
    const [count] = await sql<
      { n: number }[]
    >`select count(*)::int as n from kit_sources where tenant_id is null and status in ('ok', 'changed')`;
    expect(overview).toMatchObject({ sources: count!.n, courses: 0, statements: 0, review: 0, search: [] });
    const log = await sql<{ action: string }[]>`select action from admin.audit where action like 'commons_%'`;
    expect(log.map((e) => e.action)).toEqual(
      expect.arrayContaining([
        "commons_term_saved",
        "commons_term_removed",
        "commons_trust_saved",
        "commons_trust_removed",
        "commons_provider_added",
        "commons_provider_changed",
        "commons_provider_removed",
        "commons_api_saved",
      ]),
    );
  }, 60_000);
});
