// Covers the console's migrations after academy-move's import-db and “every function a migration makes is replaceable”.
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSql, migrate, platformGrants, type Sql } from "../src/db.js";

/*
 * The console's migrations over the database `academy-move import-db` leaves (the portal's ADR 0449
 * and 0460): the new server's console was installed first (every migration ran, so the schema `platform`
 * has its tables AND its functions), then the import put the old server's `admin` back (its migration
 * list ends where the old console stopped) and dropped the fresh `platform` TABLES, not the functions
 * (deploy/academy-move: `drop table platform.<t> cascade`). The console's update then runs every
 * migration after the old list again: a plain `create function platform.x` stops it there with
 * `function "x" already exists with same argument types` (found by the portal's installer-move-e2e,
 * in 0015's mail_report), the console doesn't start, and the website's update fails after it.
 * Every function a migration makes is `create or replace`: this reproduces that state.
 */
const superuser = new URL(process.env.TEST_SUPERUSER_URL!);
const name = `${superuser.pathname.slice(1)}_after_move`;
const at = (url: string) => {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.href;
};
const migrationsDir = fileURLToPath(new URL("../migrations/", import.meta.url));
/** The last migration the old server's console had (the e2e's old console: 0007_ai_price_sync.sql). */
const OLD_LAST = "0007";

let su: Sql;
let own: Sql;
let coreRole: string;
let ownerRole: string;

const functionsOf = async (schema: string) =>
  (
    await su<{ f: string }[]>`
      select p.oid::regprocedure::text as f from pg_proc p where p.pronamespace = ${schema}::regnamespace order by 1`
  ).map((r) => r.f);

/** The old admin schema: the migrations up to the old console's last, as it had made them. */
async function oldAdminSchema(): Promise<string[]> {
  await su.unsafe(`drop schema if exists admin cascade`);
  await su.unsafe(`create schema admin authorization "${ownerRole}"`);
  await own`create table admin.schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
  const files = (await readdir(migrationsDir)).filter((f) => f.endsWith(".sql")).sort();
  const old = files.filter((f) => f.slice(0, 4) <= OLD_LAST);
  for (const f of old) {
    await own.unsafe(await readFile(`${migrationsDir}${f}`, "utf8"));
    await own`insert into admin.schema_migrations (name) values (${f})`;
  }
  return old;
}

beforeAll(async () => {
  const role = new URL(process.env.DATABASE_URL!);
  const core = new URL(process.env.CORE_DATABASE_URL!);
  coreRole = decodeURIComponent(core.username);
  ownerRole = decodeURIComponent(role.username);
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
  su = postgres(at(superuser.href), { max: 1, onnotice: () => {} });
  const fill = (text: string) =>
    text
      .replaceAll("{{role}}", ownerRole)
      .replaceAll("{{password}}", decodeURIComponent(role.password))
      .replaceAll("{{core_role}}", coreRole)
      .replaceAll("{{core_password}}", decodeURIComponent(core.password))
      .replaceAll("{{database}}", name)
      .replaceAll("{{owner}}", decodeURIComponent(superuser.username));
  const file = (rel: string) => readFile(fileURLToPath(new URL(`../../../${rel}`, import.meta.url)), "utf8");
  await su.unsafe(await file("db/core-schema.sql"));
  for (const f of ["deploy/database-role.sql", "deploy/database-role-split.sql"]) await su.unsafe(fill(await file(f)));
  await su.unsafe(`alter database "${name}" set search_path = "$user", public, platform`);
  await su.unsafe(`reset search_path`);
  await su.unsafe(`reset client_min_messages`);
  own = createSql(at(role.href), { max: 1 });
}, 180_000);

afterAll(async () => {
  await own?.end();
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

describe("the console's migrations after academy-move's import-db", () => {
  let fresh: string[];

  it("runs on the new server first: every migration, the schema platform with its tables and functions", async () => {
    const applied = await migrate(own);
    expect(applied.length).toBeGreaterThan(15);
    fresh = await functionsOf("platform");
    expect(fresh).toContain("platform.mail_report(text,text,boolean,text)");
    expect(fresh).toContain("platform.ticket_open(jsonb,jsonb)");
  }, 120_000);

  it("is put back the way the import leaves it: the old admin schema, the platform tables gone, the functions still there", async () => {
    // deploy/academy-move: every table of the fresh `platform` goes (cascade: views, triggers), nothing else.
    await su.unsafe(
      `do $$ declare t text; begin for t in select tablename from pg_tables where schemaname = 'platform' loop execute format('drop table platform.%I cascade', t); end loop; end $$`,
    );
    const old = await oldAdminSchema();
    expect(old.at(-1)).toMatch(/^0007_/);
    expect(await functionsOf("platform")).toEqual(fresh);
    const [t] = await su<{ n: number }[]>`select count(*)::int as n from pg_tables where schemaname = 'platform'`;
    expect(t!.n).toBe(0);
  }, 120_000);

  it("migrates forward over the leftovers: the same functions, the tables back, the rights given", async () => {
    const applied = await migrate(own);
    expect(applied[0]).toMatch(/^0008_/);
    expect(applied).toContain("0015_mail_direct.sql");
    expect(applied).toContain("0016_tickets_in_console.sql");
    await platformGrants(own, coreRole);
    expect(await functionsOf("platform")).toEqual(fresh);
    const [m] = await su<{ n: number }[]>`select count(*)::int as n from platform.mail_senders`;
    expect(m!.n).toBe(3);
    // Nothing is left to apply, and a second run is a no-op.
    expect(await migrate(own)).toEqual([]);
  }, 120_000);

  it("keeps the functions closed to public, as the migration made them", async () => {
    const rows = await su<{ f: string; open: boolean }[]>`
      select p.oid::regprocedure::text as f, has_function_privilege('public', p.oid, 'execute') as open
      from pg_proc p where p.pronamespace = 'platform'::regnamespace and p.proname like 'mail_report%'`;
    expect(rows.length).toBe(3);
    expect(rows.every((r) => !r.open)).toBe(true);
  });
});

describe("every function a migration makes is replaceable", () => {
  it("no migration has a plain `create function` (an import leaves the functions of a fresh install behind)", async () => {
    const offenders: string[] = [];
    for (const f of (await readdir(migrationsDir)).filter((n) => n.endsWith(".sql"))) {
      const text = await readFile(`${migrationsDir}${f}`, "utf8");
      if (/^\s*create\s+function\b/im.test(text)) offenders.push(f);
    }
    expect(offenders, "use `create or replace function` (or drop the function first)").toEqual([]);
  });
});
