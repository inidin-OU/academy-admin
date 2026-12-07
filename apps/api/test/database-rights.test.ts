// Covers the core role's rights on the portal's tables and the console's own log.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import {
  APPEND_ONLY,
  currentBlock,
  currentPlatformBlock,
  FUNCTIONS,
  NEVER,
  SPLIT,
  VIA_FUNCTIONS,
  withoutComments,
  writtenBlock,
  writtenPlatformBlock,
} from "../src/core-grants.js";
import { openSecret, SealedElsewhereError, sealSecret } from "../src/org-audit.js";
import { createCipheriv, randomBytes } from "node:crypto";
import { migrate, type Db, type Sql } from "../src/db.js";
import { kindOf } from "../src/logs.js";
import { connect } from "./db.js";

/*
 * What the console's two database roles may do: the core role only on the
 * portal's tables the console's code uses, never on key material or a sign-in's secrets,
 * evidence only to read and add to; the console's own log only grows.
 */
const config = { ...loadConfig(), logLevel: "silent" as const };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
const core = decodeURIComponent(new URL(process.env.CORE_DATABASE_URL!).username);

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  // The core schema comes without the portal's seed rows (scripts/core-schema.sh); an organisation needs its kind.
  await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
});
afterAll(async () => {
  await end();
});

const can = async (table: string, right: string) =>
  (await sql<{ ok: boolean }[]>`select has_table_privilege(${core}, ${table}, ${right}) as ok`)[0]!.ok;

describe("the core role's rights on the portal's tables", () => {
  it("keeps literal text and removes comments at the right level of nested templates", () => {
    const source = "`outer ${({ value: `inner ${({ key: 1 /* inner */ }).key} // literal` } /* outer */).value} end`";
    expect(withoutComments(source)).toBe("`outer ${({ value: `inner ${({ key: 1  }).key} // literal` } ).value} end`");
  });

  it("are those the console's code uses, as deploy/database-role.sql carries them", () => {
    expect(writtenBlock()?.replace(/\r\n/g, "\n"), "run `pnpm --filter @academy-admin/api core-grants`").toBe(
      currentBlock(),
    );
    expect(writtenPlatformBlock()?.replace(/\r\n/g, "\n"), "run `pnpm --filter @academy-admin/api core-grants`").toBe(
      currentPlatformBlock(),
    );
  });

  it("never reach key material or a sign-in's secrets, and keep evidence to read and add", async () => {
    for (const t of NEVER)
      if (await sql`select to_regclass(${`public.${t}`}) as r`.then((r) => r[0]!.r))
        expect(await can(t, "select"), t).toBe(false);
    // An organisation's data key is closed to it since the portal's ADR 0442 (it reads the sellers' copy).
    for (const right of ["select", "insert", "update", "delete", "truncate"])
      expect(await can("tenant_keys", right), right).toBe(false);
    for (const t of APPEND_ONLY) {
      if (!(await sql`select to_regclass(${`public.${t}`}) as r`.then((r) => r[0]!.r))) continue;
      for (const right of ["update", "delete", "truncate"]) expect(await can(t, right), `${t} ${right}`).toBe(false);
    }
    const [col] = await sql<{ totp: boolean; email: boolean }[]>`
      select has_column_privilege(${core}, 'public.accounts', 'totp_secret', 'select') as totp, has_column_privilege(${core}, 'public.accounts', 'email', 'select') as email`;
    expect(col).toEqual({ totp: false, email: true });
    // A table the console doesn't name: nothing, also not for tables the portal makes later.
    expect(await can("companion_memories", "select")).toBe(false);
    await sql`create table public.core_grants_probe (id int)`;
    try {
      expect(await can("core_grants_probe", "select")).toBe(false);
    } finally {
      await sql`drop table public.core_grants_probe`;
    }
    // What the console does use, it still can.
    expect(await can("platform_jobs", "insert")).toBe(true);
    expect(await can("tenants", "update")).toBe(true);
    // A member's roles change only through the portal's jobs (portal ADR 0433): the console reads people.
    expect(await can("users", "update")).toBe(false);
  });
});

describe("the console's own log", () => {
  it("only grows: no entry changed, removed or emptied, also by its own role; a removed member leaves their entries", async () => {
    const [staff] = await db.admin<
      { id: string }[]
    >`insert into admin.staff (email, name, roles, password_hash, must_change_password)
      values (${`log-${Date.now()}@example.test`}, 'Log', '{support}', 'x', true) returning id`;
    const [line] = await db.admin<
      { id: string }[]
    >`insert into admin.audit (staff_id, action, detail) values (${staff!.id}, 'probe', '{}') returning id`;
    const refused = async (q: Promise<unknown>) =>
      expect(
        (await q.then(
          () => null,
          (e: { code?: string }) => e,
        )) as { code?: string } | null,
      ).toMatchObject({ code: "42501" });
    await refused(db.admin`update admin.audit set action = 'changed' where id = ${line!.id}`);
    await refused(db.admin`delete from admin.audit where id = ${line!.id}`);
    await refused(db.admin`truncate admin.audit`);
    await db.admin`delete from admin.staff where id = ${staff!.id}`;
    const [kept] = await db.admin<
      { staffId: string | null; action: string }[]
    >`select staff_id, action from admin.audit where id = ${line!.id}`;
    expect(kept).toEqual({ staffId: null, action: "probe" });
  });
});

describe("the console's log as it is read", () => {
  it("counts no change as a reading of data", () => {
    expect(kindOf("companion_model_listed")).toBe("changes");
    expect(kindOf("material_standard_link_read")).toBe("changes");
    expect(kindOf("people_searched")).toBe("access");
    expect(kindOf("logs_read")).toBe("access");
  });
});

/*
 * No BYPASSRLS and no master key (portal ADR 0442): the console
 * sees an organisation's rows only through its own policies, writes only the platform's own where it
 * should, and opens nothing sealed with the portal's master key.
 */
describe("the core role without BYPASSRLS", () => {
  it("has no BYPASSRLS and no superuser rights", async () => {
    const [r] = await sql<
      { bypass: boolean; superuser: boolean }[]
    >`select rolbypassrls as bypass, rolsuper as superuser from pg_roles where rolname = ${core}`;
    expect(r).toEqual({ bypass: false, superuser: false });
  });

  it("sees every organisation's rows through its policies, and a granted table without one shows nothing", async () => {
    const slug = `rls-${randomBytes(4).toString("hex")}`;
    const [t] = await sql<{ id: string }[]>`insert into tenants (slug, name) values (${slug}, 'RLS org') returning id`;
    const seen = await db.core<{ id: string }[]>`select id from tenants where id = ${t!.id}`;
    expect(seen.map((x) => x.id)).toEqual([t!.id]);
    const [policy] = await sql<
      { n: number }[]
    >`select count(*)::int as n from pg_policies where tablename = 'tenants' and policyname = 'console_core_select' and ${core} = any(roles)`;
    expect(policy!.n).toBe(1);
    // A table with row-level security granted without the console's policy: closed, also with the grant.
    await sql`create table public.core_rls_probe (id int)`;
    try {
      await sql`alter table public.core_rls_probe enable row level security`;
      await sql`insert into public.core_rls_probe values (1)`;
      await sql.unsafe(`grant select on public.core_rls_probe to "${core}"`);
      expect(await db.core`select * from core_rls_probe`).toHaveLength(0);
    } finally {
      await sql`drop table public.core_rls_probe`;
    }
    await sql`delete from tenants where id = ${t!.id}`;
  });

  it("has no right at all on the portal's tables that hold an organisation's AI: the platform's rows are its own tables (ADR 0467)", async () => {
    // The nine tables are split: the platform's rows in the console's schema, the organisations' in the portal's.
    expect(SPLIT.size).toBe(9);
    for (const t of SPLIT) {
      for (const right of ["select", "insert", "update", "delete"])
        expect(await can(`public.${t}`, right), `public.${t} ${right}`).toBe(false);
    }
    const [t] = await sql<
      { id: string }[]
    >`insert into tenants (slug, name) values (${`rls-${randomBytes(4).toString("hex")}`}, 'RLS org') returning id`;
    const [theirs] = await sql<{ id: string }[]>`
      insert into ai_connections (tenant_id, name, vendor, api_key, key_hint) values (${t!.id}, 'Their key', 'openai', 'enc:v1:theirs', '…1234') returning id`;
    // It reads no organisation's connection, and changes, removes or adds none, named or not (an unqualified name is the portal's).
    await expect(db.core`select id from public.ai_connections where id = ${theirs!.id}`).rejects.toMatchObject({
      code: "42501",
    });
    await expect(
      db.core`update public.ai_connections set name = 'taken' where id = ${theirs!.id}`,
    ).rejects.toMatchObject({ code: "42501" });
    await expect(db.core`delete from public.ai_connections where id = ${theirs!.id}`).rejects.toMatchObject({
      code: "42501",
    });
    await expect(
      db.core`insert into public.ai_connections (tenant_id, name, vendor, api_key) values (${t!.id}, 'Planted', 'openai', 'x')`,
    ).rejects.toMatchObject({ code: "42501" });
    const [still] = await sql<{ name: string }[]>`select name from ai_connections where id = ${theirs!.id}`;
    expect(still!.name).toBe("Their key");
    // Its own table takes them all: the platform's.
    const [mine] = await db.core<
      { id: string }[]
    >`insert into platform.ai_connections (tenant_id, name, vendor) values (null, 'Rights probe', 'openai') returning id`;
    expect(
      (await db.core`update platform.ai_connections set name = 'Rights probe 2' where id = ${mine!.id}`).count,
    ).toBe(1);
    expect((await db.core`delete from platform.ai_connections where id = ${mine!.id}`).count).toBe(1);
    await sql`delete from ai_connections where tenant_id = ${t!.id}`;
    await sql`delete from tenants where id = ${t!.id}`;
  });

  it("reads no one's messages, submissions, progress, code or files: figures come from the portal's functions", async () => {
    // People's content the platform's view doesn't need: not granted at all.
    for (const t of [
      "messages",
      "conversations",
      "mentor_messages",
      "mentoring_messages",
      "live_chat_messages",
      "bot_conversations",
      ...VIA_FUNCTIONS,
    ]) {
      if (!(await sql`select to_regclass(${`public.${t}`}) as r`.then((r) => r[0]!.r))) continue;
      expect(await can(t, "select"), t).toBe(false);
    }
    await expect(db.core`select count(*) from assignment_submissions`).rejects.toMatchObject({ code: "42501" });
    await expect(db.core`select count(*) from messages`).rejects.toMatchObject({ code: "42501" });
    // Where it shows names, states and sizes: those columns only, never the content.
    const col = async (t: string, c: string) =>
      (await sql<{ ok: boolean }[]>`select has_column_privilege(${core}, ${`public.${t}`}, ${c}, 'select') as ok`)[0]!
        .ok;
    expect(await col("lab_projects", "title")).toBe(true);
    for (const [t, c] of [
      ["lab_projects", "files"],
      ["lab_runs", "code"],
      ["lab_runs", "result"],
      ["knowledge_documents", "summary"],
      ["accounts", "password_hash"],
      ["accounts", "totp_secret"],
    ] as const) {
      expect(await col(t, c), `${t}.${c}`).toBe(false);
    }
    await expect(db.core`select files from lab_projects limit 1`).rejects.toMatchObject({ code: "42501" });
    // The functions: callable by the core role, by nobody else (not the console's own role).
    for (const f of FUNCTIONS) {
      const [r] = await sql<{ core: boolean; own: boolean }[]>`
        select has_function_privilege(${core}, ${`public.${f}`}, 'execute') as core, has_function_privilege(${decodeURIComponent(new URL(process.env.DATABASE_URL!).username)}, ${`public.${f}`}, 'execute') as own`;
      expect(r, f).toEqual({ core: true, own: false });
    }
    const [t] = await sql<
      { id: string }[]
    >`insert into tenants (slug, name) values (${`rls-${randomBytes(4).toString("hex")}`}, 'Figures org') returning id`;
    expect(
      await db.core`select * from console_active_learners(${[t!.id]}::uuid[], now() - interval '1 day', now())`,
    ).toEqual([]);
    await sql`delete from tenants where id = ${t!.id}`;
  });

  it("keeps the ticket system for itself: the portal's roles see no ticket (ADR 0004)", async () => {
    const [own, platform] = await sql<{ id: string }[]>`
      insert into support_tickets (queue, subject, category) values ('organisation', 'Inside the org', 'server'), ('platform', 'To the platform', 'server') returning id`;
    await sql`insert into support_ticket_messages (ticket_id, side, body) values (${own!.id}, 'reporter', 'between colleagues'), (${platform!.id}, 'reporter', 'to support')`;
    // The console sends every ticket's mails, so it reads them all; its pages show the platform's queue.
    const seen = await db.core<
      { body: string }[]
    >`select body from support_ticket_messages where ticket_id in (${own!.id}, ${platform!.id}) order by body`;
    expect(seen.map((m) => m.body)).toEqual(["between colleagues", "to support"]);
    for (const role of ["academy_platform_reader", "academy_platform_writer"]) {
      const [r] = await sql<
        { read: boolean }[]
      >`select has_table_privilege(${role}, 'platform.support_ticket_messages', 'select') as read`;
      expect(r, role).toEqual({ read: false });
    }
    await sql`delete from support_ticket_messages where ticket_id in (${own!.id}, ${platform!.id})`;
    await sql`delete from support_tickets where id in (${own!.id}, ${platform!.id})`;
  });

  it("has neither the base labs nor the provisioning's columns any more (migrations 0031, 0034; the portal's ADR 0493)", async () => {
    for (const gone of ["platform.lab_base_images", "platform.lab_image_mirror"])
      expect((await sql<{ r: string | null }[]>`select to_regclass(${gone})::text as r`)[0]?.r, gone).toBeNull();
    const [cols] = await sql<{ n: number }[]>`
      select count(*)::int as n from information_schema.columns where table_name = 'lab_nodes' and column_name like 'provision%'`;
    expect(cols?.n).toBe(0);
  });

  it("makes courses only in the platform's own academy", async () => {
    const [t] = await sql<
      { id: string }[]
    >`insert into tenants (slug, name) values (${`rls-${randomBytes(4).toString("hex")}`}, 'Course org') returning id`;
    await expect(
      db.core`insert into courses (tenant_id, slug, title, created_by) values (${t!.id}, 'planted', 'Planted', gen_random_uuid())`,
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      db.core`insert into learning_objects (tenant_id, module_id, type, title, position) values (${t!.id}, gen_random_uuid(), 'text', 'Planted', 1)`,
    ).rejects.toMatchObject({ code: "42501" });
    await sql`delete from tenants where id = ${t!.id}`;
  });

  it("opens only what is sealed with the console's key, never a master-sealed value", () => {
    const consoleKey = randomBytes(32);
    const master = randomBytes(32);
    expect(openSecret(consoleKey, sealSecret(consoleKey, "sk_live_console"))).toBe("sk_live_console");
    // As the portal's kms.sealSecret seals with its master key: iv | tag | ciphertext, AAD "secret".
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", master, iv);
    c.setAAD(Buffer.from("secret"));
    const body = Buffer.concat([c.update("totp-secret", "utf8"), c.final()]);
    const masterSealed = Buffer.concat([iv, c.getAuthTag(), body]);
    expect(() => openSecret(consoleKey, masterSealed)).toThrow(SealedElsewhereError);
    expect(() => openSecret(master, masterSealed)).toThrow(SealedElsewhereError);
    expect(() => openSecret(randomBytes(32), sealSecret(consoleKey, "x"))).toThrow(SealedElsewhereError);
  });

  it("refuses to start in production with the portal's master key in its settings", () => {
    const env = {
      ...process.env,
      NODE_ENV: "production",
      ADMIN_ORIGIN: "https://admin.example.test",
      ADMIN_DATA_KEY: randomBytes(32).toString("base64"),
      KMS_MASTER_KEY: randomBytes(32).toString("base64"),
    };
    expect(() => loadConfig(env)).toThrow(/KMS_MASTER_KEY must not be/);
    const { KMS_MASTER_KEY: _, ...without } = env;
    expect(loadConfig({ ...without, CONSOLE_KMS_KEY: randomBytes(32).toString("base64") }).consoleKey).toHaveLength(32);
    expect(() => loadConfig({ ...without, CONSOLE_KMS_KEY: randomBytes(16).toString("base64") })).toThrow(/32 bytes/);
  });
});
