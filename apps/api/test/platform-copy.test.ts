// Covers the copy of the platform's AI and knowledge providers into the schema platform, including the case “starts with the console's tables empty and the platform's rows only in the portal's”.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSql, migrate, platformGrants, type Sql } from "../src/db.js";

/*
 * Wave 3 (the portal's ADR 0467): the platform's rows of nine tables the portal keeps next to the organisations'
 * are COPIED into the console's tables of the same names in `platform` by deploy/db/platform-move.sql, with the
 * same ids and every value as it was (the sealed keys byte for byte), rows counted before and after in one
 * transaction. Right after, the same file removes the portal's old platform rows (the contract step of wave 3, which the
 * portal's migration 0508 can't do on a server: there it runs before this copy); the organisations' rows stay as
 * they are. Seeded rows of both kinds.
 */
const superuser = new URL(process.env.TEST_SUPERUSER_URL!);
const name = `${superuser.pathname.slice(1)}_copy`;
const at = (url: string) => {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.href;
};
/** Parents first, as the copy runs them. */
const NINE = [
  "ai_connections",
  "ai_models",
  "ai_scope_settings",
  "ai_task_routes",
  "ai_task_efforts",
  "ai_cost_estimates",
  "knowledge_providers",
  "knowledge_provider_calls",
  "live_provider_approvals",
];

let su: Sql;
let coreRole: string;
let moveSql: string;
let core: Sql;
let owner: Sql;
const notices: string[] = [];
let tenant: string;

/** The platform's rows (tenant_id null) and an organisation's, in every table; sealed values as the console and the portal keep them. */
const fixture = (t: string) => `
  insert into ai_connections (id, tenant_id, name, vendor, api_key, key_hint, endpoint, account_name, monthly_budget_eur, checked_at, check_error, updated_by) values
    ('00000000-0000-4000-8000-0000000000a1', null, 'OpenAI', 'openai', 'Q0sxAQEBAQEBAQEBAQEBpUCAeCcHqgL+ASiF6ucHq/0V4BdzOmph5wYn+0ivryM9O3oK+X4BSz', 'sk-ope…6789', null, 'acct 1', 50, now(), null, null),
    ('00000000-0000-4000-8000-0000000000a2', null, 'Own server', 'compatible', null, null, 'https://llm.example.test', null, null, null, 'timeout', null),
    ('00000000-0000-4000-8000-0000000000a3', null, 'ElevenLabs', 'elevenlabs', 'AAECAwQFBgcICQoLDA0ODw==', 'xi-…abcd', null, null, 12.5, now() - interval '3 days', null, null),
    ('00000000-0000-4000-8000-0000000000b1', '${t}', 'Their OpenAI', 'openai', 'enc:v1:theirs', 'sk-the…1234', null, null, null, now(), null, null);
  insert into ai_models (id, connection_id, tenant_id, kind, role, model, input_price, output_price, voice, effort, cache_read_price, cache_write_price) values
    ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1', null, 'chat', 'standard', 'gpt-5', 1.25, 10, null, 'high', 0.125, null),
    ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-0000000000a1', null, 'embeddings', 'embeddings', 'text-embedding-3-small', 0.02, null, null, null, null, null),
    ('00000000-0000-4000-8000-0000000000c3', '00000000-0000-4000-8000-0000000000a3', null, 'speech', 'speech', 'eleven_multilingual_v2', 30, null, 'marin', null, null, null),
    ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000b1', '${t}', 'chat', 'standard', 'gpt-5', 2, 10, null, null, null, null);
  insert into ai_scope_settings (tenant_id, enabled, updated_by) values (null, true, null), ('${t}', true, null);
  insert into ai_task_routes (id, tenant_id, purpose, position, connection_id) values
    ('00000000-0000-4000-8000-0000000000e1', null, 'chat.default', 0, '00000000-0000-4000-8000-0000000000a1'),
    ('00000000-0000-4000-8000-0000000000e2', null, 'chat.default', 1, '00000000-0000-4000-8000-0000000000a2'),
    ('00000000-0000-4000-8000-0000000000e3', null, 'speech.narration', 0, '00000000-0000-4000-8000-0000000000a3'),
    ('00000000-0000-4000-8000-0000000000f1', '${t}', 'chat.default', 0, '00000000-0000-4000-8000-0000000000b1');
  insert into ai_task_efforts (id, tenant_id, purpose, effort) values
    ('00000000-0000-4000-8000-000000000a01', null, 'chat.companion', 'max'),
    ('00000000-0000-4000-8000-000000000a02', '${t}', 'chat.default', 'low');
  insert into ai_cost_estimates (id, tenant_id, kind, eur, detail, computed_at) values
    ('00000000-0000-4000-8000-000000000b01', null, 'kit_block', 0.8412, '{"basis": "history", "complete": true, "parts": [1, 2.5, {"a": null}]}', '2026-11-20 10:00:00+00'),
    ('00000000-0000-4000-8000-000000000b02', '${t}', 'kit_block', 1.5, '{}', now());
  insert into knowledge_providers (id, tenant_id, name, protocol, endpoint, auth_header, secret, config, rights, duties, cautions, terms_url, contract, trust, languages, enabled, cost_per_call, monthly_eur, created_by) values
    ('00000000-0000-4000-8000-000000000c01', null, 'Lexicon', 'rest', 'https://api.example.test/search', 'X-API-Key', 'Q0sxAQEBAQEBAQEBAQEBsecretbase64==', '{"method": "GET", "queryParam": "q"}', 'Read for the course', '{Name the source,"Say, if asked"}', 'Only DE', 'https://t.example.test', 'Contract 7', 'official', '{de,en}', true, 0.0125, 20, null),
    ('00000000-0000-4000-8000-000000000c02', null, 'Docs MCP', 'mcp', 'https://mcp.example.test/mcp', null, null, '{"tool": "search"}', 'Read', '{}', null, null, null, 'expert', '{}', false, 0, null, null),
    ('00000000-0000-4000-8000-000000000c03', '${t}', 'Their source', 'rest', 'https://their.example.test/s', null, 'enc:v1:theirs', '{}', 'Theirs', '{}', null, null, null, 'low', '{}', true, 0, null, null);
  insert into knowledge_provider_calls (provider_id, tenant_id, at, cost_eur, hits) values
    ('00000000-0000-4000-8000-000000000c01', null, '2026-11-20 10:00:00+00', 0.0125, 3),
    ('00000000-0000-4000-8000-000000000c01', null, '2026-11-21 10:00:00+00', 0.0125, 0),
    ('00000000-0000-4000-8000-000000000c02', null, '2026-11-22 10:00:00+00', 0, 8),
    ('00000000-0000-4000-8000-000000000c03', '${t}', '2026-11-22 11:00:00+00', 0, 1);
  insert into live_provider_approvals (id, tenant_id, provider, mode, legal_basis, dpa_reference, transfer_basis, transfer_details, data_flows, review_on, recorded_by) values
    ('00000000-0000-4000-8000-000000000d01', null, 'openai', 'live_conversation', 'Art. 6(1)(b) GDPR', 'DPA 2026-10-01', 'adequacy', 'DPF certified', 'Audio, not kept', '2027-06-30', '00000000-0000-4000-8000-000000000999'),
    ('00000000-0000-4000-8000-000000000d02', '${t}', 'openai', 'live_conversation', 'Their basis', 'Their DPA', 'scc', 'SCC module 2', 'Their flows', null, null);
`;

const countOf = async (client: Sql, schema: string, table: string, only?: string) => {
  const [r] = await client.unsafe<{ n: number }[]>(
    `select count(*)::int as n from ${schema}.${table}${only ? ` where ${only}` : ""}`,
  );
  return r!.n;
};
/** Every row of a table as text, in a fixed order, to compare layers with each other byte for byte. */
const dump = (client: Sql, schema: string, table: string, where = "true") =>
  client.unsafe(`select t::text as row from ${schema}.${table} t where ${where} order by 1`);

beforeAll(async () => {
  const role = new URL(process.env.DATABASE_URL!);
  const coreUrl = new URL(process.env.CORE_DATABASE_URL!);
  coreRole = decodeURIComponent(coreUrl.username);
  const server = postgres({
    host: superuser.hostname,
    port: Number(superuser.port || 5432),
    username: decodeURIComponent(superuser.username),
    password: decodeURIComponent(superuser.password),
    database: "postgres",
    max: 1,
    onnotice: () => {},
  });
  await server.unsafe(`drop database if exists "${name}" with (force)`);
  await server.unsafe(`create database "${name}"`);
  await server.end();
  su = postgres(at(superuser.href), { max: 1, onnotice: (n) => notices.push(n.message ?? "") });
  const fill = (text: string) =>
    text
      .replaceAll("{{role}}", decodeURIComponent(role.username))
      .replaceAll("{{password}}", decodeURIComponent(role.password))
      .replaceAll("{{core_role}}", coreRole)
      .replaceAll("{{core_password}}", decodeURIComponent(coreUrl.password))
      .replaceAll("{{database}}", name)
      .replaceAll("{{owner}}", decodeURIComponent(superuser.username));
  const file = (rel: string) => readFile(fileURLToPath(new URL(`../../../${rel}`, import.meta.url)), "utf8");
  // The portal's core schema with its nine tables in `public`, as a portal before the split has them.
  await su.unsafe(await file("db/core-schema.sql"));
  for (const f of ["deploy/database-role.sql", "deploy/database-role-split.sql"]) await su.unsafe(fill(await file(f)));
  await su.unsafe(`alter database "${name}" set search_path = "$user", public, platform`);
  await su.unsafe(`reset search_path`);
  await su.unsafe(`reset client_min_messages`);
  await su`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
  const [org] = await su<
    { id: string }[]
  >`insert into tenants (slug, name) values ('copy-org', 'Copy org') returning id`;
  tenant = org!.id;
  await su.unsafe(fixture(tenant));
  moveSql = fill(await file("deploy/db/platform-move.sql"));
  // The console's update comes first: its migration 0022 makes the nine tables, empty.
  owner = createSql(at(role.href), { max: 1 });
  await migrate(owner);
  core = createSql(at(coreUrl.href), { max: 1 });
}, 180_000);
afterAll(async () => {
  await core?.end();
  await owner?.end();
  await su?.end();
  const server = postgres({
    host: superuser.hostname,
    port: Number(superuser.port || 5432),
    username: decodeURIComponent(superuser.username),
    password: decodeURIComponent(superuser.password),
    database: "postgres",
    max: 1,
    onnotice: () => {},
  });
  await server.unsafe(`drop database if exists "${name}" with (force)`);
  await server.end();
}, 60_000);

describe("the copy of the platform's AI and knowledge providers into the schema platform", () => {
  const oldRows: Record<string, unknown[]> = {};
  const orgRows: Record<string, unknown[]> = {};
  let keysBefore: unknown[];
  let secretsBefore: unknown[];

  it("starts with the console's tables empty and the platform's rows only in the portal's", async () => {
    for (const t of NINE) {
      expect(await countOf(su, "platform", t), t).toBe(0);
      expect(await countOf(su, "public", t, "tenant_id is null"), t).toBeGreaterThan(0);
      expect(await countOf(su, "public", t, "tenant_id is not null"), t).toBeGreaterThan(0);
    }
    for (const t of NINE) {
      oldRows[t] = await dump(su, "public", t, "t.tenant_id is null");
      orgRows[t] = await dump(su, "public", t, "t.tenant_id is not null");
    }
    keysBefore = await su.unsafe(
      `select id, encode(convert_to(api_key, 'UTF8'), 'hex') as k from public.ai_connections where tenant_id is null order by id`,
    );
    secretsBefore = await su.unsafe(
      `select id, encode(convert_to(secret, 'UTF8'), 'hex') as k from public.knowledge_providers where tenant_id is null order by id`,
    );
  });

  it("copies nothing while the portal's version isn't in (no note), and says so", async () => {
    await su.unsafe(
      `comment on table public.schema_migrations is 'academy-portal platform-schema platform-schema-2a platform-schema-2b'`,
    );
    notices.length = 0;
    await su.unsafe(moveSql);
    expect(notices.join("\n")).toMatch(/copied into platform once the portal runs its version with migration 0503/);
    for (const t of NINE) expect(await countOf(su, "platform", t), t).toBe(0);
  });

  it("waits, copying nothing, while a table of the console isn't there yet (its migration hasn't run)", async () => {
    await su.unsafe(
      `comment on table public.schema_migrations is 'academy-portal platform-schema platform-schema-2a platform-schema-2b platform-schema-3'`,
    );
    await su.unsafe(`alter table platform.ai_models rename to ai_models_away`);
    try {
      notices.length = 0;
      await su.unsafe(moveSql);
      expect(notices.join("\n")).toMatch(/platform\.ai_models is not there yet/);
      for (const t of NINE.filter((x) => x !== "ai_models")) expect(await countOf(su, "platform", t), t).toBe(0);
    } finally {
      await su.unsafe(`alter table platform.ai_models_away rename to ai_models`);
    }
  });

  it("stops, copying nothing, when the two sides have different columns", async () => {
    await su.unsafe(`alter table public.ai_connections add column extra text`);
    try {
      await expect(su.unsafe(moveSql)).rejects.toThrow(
        /public\.ai_connections and platform\.ai_connections have different columns/,
      );
      for (const t of NINE) expect(await countOf(su, "platform", t), t).toBe(0);
    } finally {
      await su.unsafe(`alter table public.ai_connections drop column extra`);
    }
  });

  it("stops and puts everything back when a row can't be carried over (a name the console has taken)", async () => {
    await su.unsafe(
      `insert into platform.ai_connections (name, vendor) values ('openai', 'openai')`, // lower(name) = lower('OpenAI'): the unique name
    );
    notices.length = 0;
    await expect(su.unsafe(moveSql)).rejects.toThrow(
      /ai_connections has 3 platform rows in public, 2 of them are in platform after the copy/,
    );
    // The whole run is one transaction: the two connections that were carried over before the stop are gone again.
    expect(await countOf(su, "platform", "ai_connections")).toBe(1);
    for (const t of NINE.filter((x) => x !== "ai_connections")) expect(await countOf(su, "platform", t), t).toBe(0);
    await su.unsafe(`delete from platform.ai_connections`);
  });

  it("copies every platform row with its id and every value, the sealed keys byte for byte, counted before and after", async () => {
    notices.length = 0;
    await su.unsafe(moveSql);
    const said = notices.join("\n");
    for (const t of NINE) expect(said, t).toContain(`platform: copied ${t}`);
    expect(said).toMatch(/copied, rows counted before and after in one transaction: 18 rows/);
    for (const t of NINE) {
      expect(await countOf(su, "platform", t), t).toBe(oldRows[t]!.length);
      // Row for row, as text: the same values in every column, the sealed ones included.
      expect(await dump(su, "platform", t), t).toEqual(oldRows[t]);
    }
    // The ids are the ones the portal's rows named (what account_voices and the usage rows keep pointing at).
    const ids = await su`select id from platform.ai_connections order by id`;
    expect(ids.map((r) => r.id)).toEqual([
      "00000000-0000-4000-8000-0000000000a1",
      "00000000-0000-4000-8000-0000000000a2",
      "00000000-0000-4000-8000-0000000000a3",
    ]);
    // The sealed columns by their bytes: the same hex.
    const keys = (schema: string, extra: string) =>
      su.unsafe(
        `select id, encode(convert_to(api_key, 'UTF8'), 'hex') as k from ${schema}.ai_connections ${extra} order by id`,
      );
    expect(await keys("platform", "")).toEqual(keysBefore);
    const secrets = (schema: string, extra: string) =>
      su.unsafe(
        `select id, encode(convert_to(secret, 'UTF8'), 'hex') as k from ${schema}.knowledge_providers ${extra} order by id`,
      );
    expect(await secrets("platform", "")).toEqual(secretsBefore);
    // A value or two by eye: a number with decimals, a jsonb, an array with a comma, a timestamp, a date.
    expect(await su`select eur::text as eur, detail from platform.ai_cost_estimates`).toEqual([
      { eur: "0.8412", detail: { basis: "history", complete: true, parts: [1, 2.5, { a: null }] } },
    ]);
    expect((await su`select duties from platform.knowledge_providers where name = 'Lexicon'`)[0]!.duties).toEqual([
      "Name the source",
      "Say, if asked",
    ]);
    expect((await su`select review_on::text as d from platform.live_provider_approvals`)[0]!.d).toBe("2027-06-30");
  });

  it("then removes the portal's old platform rows and only them: the organisations' rows are as they were", async () => {
    expect(notices.join("\n")).toMatch(/the portal's old platform rows of nine tables removed \(18 rows/);
    for (const t of NINE) {
      expect(await countOf(su, "public", t, "tenant_id is null"), t).toBe(0);
      expect(await dump(su, "public", t), t).toEqual(orgRows[t]);
    }
  });

  it("changes nothing on a second run, and never overwrites a row the console changed since", async () => {
    await su.unsafe(
      `update platform.ai_connections set name = 'OpenAI (console)', key_hint = 'new' where id = '00000000-0000-4000-8000-0000000000a1'`,
    );
    await su.unsafe(`delete from platform.ai_task_efforts`);
    const before = Object.fromEntries(
      await Promise.all(NINE.map(async (t) => [t, await dump(su, "platform", t)] as const)),
    );
    notices.length = 0;
    await su.unsafe(moveSql);
    // The portal's old rows are gone, so nothing comes back: the platform's rows live in platform only now.
    expect(await countOf(su, "platform", "ai_task_efforts")).toBe(0);
    for (const t of NINE.filter((x) => x !== "ai_task_efforts"))
      expect(await dump(su, "platform", t), t).toEqual(before[t]);
    expect(
      (await su`select name from platform.ai_connections where id = '00000000-0000-4000-8000-0000000000a1'`)[0]!.name,
    ).toBe("OpenAI (console)");
    // The two tables without an id are copied only into an empty table: not twice.
    expect(await countOf(su, "platform", "ai_scope_settings")).toBe(1);
    expect(await countOf(su, "platform", "knowledge_provider_calls")).toBe(3);
  });

  it("gives the console the rights on its tables and the portal's roles theirs: the platform's rows are changed in platform only", async () => {
    await platformGrants(owner, coreRole);
    // The console's role writes the platform's AI in its tables …
    await core`update platform.ai_models set model = 'gpt-5.1' where id = '00000000-0000-4000-8000-0000000000c1'`;
    expect(
      (await su`select model from platform.ai_models where id = '00000000-0000-4000-8000-0000000000c1'`)[0]!.model,
    ).toBe("gpt-5.1");
    // … and has no right on the portal's tables of the same names, an organisation's rows nor the platform's old ones.
    for (const t of NINE)
      await expect(core.unsafe(`select 1 from public.${t} limit 1`), t).rejects.toMatchObject({ code: "42501" });
  });

  it("deletes no old row that another table still names through a foreign key (it would go or be nulled with it)", async () => {
    // An old platform row again (its copy is in platform), and a row elsewhere that names it, as user_voices could.
    await su.unsafe(
      `insert into public.ai_connections (id, tenant_id, name, vendor) values ('00000000-0000-4000-8000-0000000000a4', null, 'Back again', 'openai');
       insert into platform.ai_connections (id, name, vendor) values ('00000000-0000-4000-8000-0000000000a4', 'Back again', 'openai');
       create table public.probe_voices (connection_id uuid references public.ai_connections (id) on delete cascade);
       insert into public.probe_voices values ('00000000-0000-4000-8000-0000000000a4')`,
    );
    try {
      await expect(su.unsafe(moveSql)).rejects.toThrow(
        /1 rows of probe_voices name the platform's old rows of ai_connections \(column connection_id\): nothing is deleted/,
      );
      expect(await countOf(su, "public", "ai_connections", "tenant_id is null")).toBe(1);
      expect(await countOf(su, "public", "probe_voices")).toBe(1);
    } finally {
      await su.unsafe(`drop table public.probe_voices`);
    }
    notices.length = 0;
    await su.unsafe(moveSql);
    expect(await countOf(su, "public", "ai_connections", "tenant_id is null")).toBe(0);
  });

  it("keeps the console's own newer cost estimate when it made one for the slot already, and still removes the portal's old one", async () => {
    // As on a server where the portal's new code wrote the platform's estimate into platform before the copy ran.
    await su.unsafe(
      `insert into public.ai_cost_estimates (id, tenant_id, kind, eur, detail, computed_at) values ('00000000-0000-4000-8000-000000000b03', null, 'kit_block', 0.5, '{}', '2026-11-20 10:00:00+00');
       delete from platform.ai_cost_estimates;
       insert into platform.ai_cost_estimates (id, tenant_id, kind, eur, detail, computed_at) values ('00000000-0000-4000-8000-000000000b04', null, 'kit_block', 0.91, '{"basis": "history"}', '2026-11-25 10:00:00+00')`,
    );
    notices.length = 0;
    await su.unsafe(moveSql);
    expect(notices.join("\n")).toMatch(/ai_cost_estimates has 1 newer platform rows of its own in the same slot/);
    expect(await su`select id, eur::text as eur from platform.ai_cost_estimates`).toEqual([
      { id: "00000000-0000-4000-8000-000000000b04", eur: "0.9100" },
    ]);
    expect(await countOf(su, "public", "ai_cost_estimates", "tenant_id is null")).toBe(0);
    expect(await countOf(su, "public", "ai_cost_estimates", "tenant_id is not null")).toBe(1);
  });
});
