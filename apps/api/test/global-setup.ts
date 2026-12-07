// Initialize the portal schema and console database roles for the administration API tests.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { createSql, migrate, platformGrants } from "../src/db.js";

/**
 * A fresh test database as a deploy finds it: the portal's core schema (db/core-schema.sql), then the
 * console's two roles and its schema exactly as deploy/database-role.sql and database-role-split.sql
 * make them. The app connects as those roles, so a migration or query that needs more rights than
 * the console has, or that reaches into the other role's schema, fails here too.
 */
export default async function setup() {
  const superuser = new URL(
    process.env.TEST_SUPERUSER_URL ??
      process.env.TEST_DATABASE_URL ??
      "postgres://academy:academy@localhost:5432/academy_admin_test",
  );
  const role = new URL(
    process.env.DATABASE_URL ?? "postgres://academy_admin_test:academy-admin-test@localhost:5432/academy_admin_test",
  );
  const name = superuser.pathname.slice(1);
  const server = postgres({ ...connection(superuser), database: "postgres", max: 1, onnotice: () => {} });
  await server.unsafe(`drop database if exists "${name}" with (force)`);
  await server.unsafe(`create database "${name}"`);
  await server.end();
  const db = postgres({ ...connection(superuser), database: name, max: 1, onnotice: () => {} });
  await db.unsafe(await readFile(fileURLToPath(new URL("../../../db/core-schema.sql", import.meta.url)), "utf8"));
  // The portal's migration 0503 (ADR 0467): the keys that name the platform's AI providers and models are plain ids now.
  await db.unsafe(`
    alter table if exists public.account_voices drop constraint if exists account_voices_connection_id_fkey;
    alter table public.ai_usage drop constraint if exists ai_usage_connection_id_fkey, drop constraint if exists ai_usage_model_id_fkey;
    -- The portal's migration 0524 (ADR 0505): a block version keeps its check list.
    alter table public.kit_block_versions add column if not exists checklist jsonb;
    -- The portal's migration 0525 (ADR 0505): a check's result per unit of a version, with its history.
    create table if not exists public.kit_unit_results (
      id uuid primary key default gen_random_uuid(),
      version_id uuid not null references public.kit_block_versions (id) on delete cascade,
      unit_key text not null, check_kind text not null,
      status text not null check (status in ('passed', 'failed', 'cannot_check', 'unchecked')),
      problem text not null default '', reason text not null default '', fix text not null default '',
      criterion text not null default '', fingerprint text not null, round integer not null, by_model jsonb,
      created_at timestamptz not null default now())`);
  const core = new URL(
    process.env.CORE_DATABASE_URL ??
      "postgres://academy_admin_core_test:academy-admin-core-test@localhost:5432/academy_admin_test",
  );
  const fill = (text: string) =>
    text
      .replaceAll("{{role}}", decodeURIComponent(role.username))
      .replaceAll("{{password}}", decodeURIComponent(role.password))
      .replaceAll("{{core_role}}", decodeURIComponent(core.username))
      .replaceAll("{{core_password}}", decodeURIComponent(core.password))
      .replaceAll("{{database}}", name)
      .replaceAll("{{owner}}", decodeURIComponent(superuser.username));
  // Both roles, then the split, as on a new installation.
  for (const file of ["database-role.sql", "database-role-split.sql"]) {
    await db.unsafe(fill(await readFile(fileURLToPath(new URL(`../../../deploy/${file}`, import.meta.url)), "utf8")));
  }
  // The marketing site's assistant tables, which its own deploy makes on a server (site-assistant.test.ts).
  await db.unsafe(fill(await readFile(fileURLToPath(new URL("./site-assistant-schema.sql", import.meta.url)), "utf8")));
  // Its beta applications, which the console answers (beta-applications.test.ts).
  await db.unsafe(fill(await readFile(fileURLToPath(new URL("./site-beta-schema.sql", import.meta.url)), "utf8")));
  // And the split again, as the console's next deploy runs it after the site's: it must leave the
  // site's role to the console (site-assistant.test.ts reads and writes through it), and give it
  // back where an earlier copy of the split took it away.
  const split = fill(
    await readFile(fileURLToPath(new URL("../../../deploy/database-role-split.sql", import.meta.url)), "utf8"),
  );
  await db.unsafe(split);
  await db.unsafe(`revoke academy_site_assistant_editor from "${decodeURIComponent(role.username)}"`);
  await db.unsafe(split);
  // The operator's tables and the ticket system into the console's schema `platform`, as on a server once the portal's new
  // version is in (its migrations 0491, 0496 and the tickets' leave the markers; deploy/db/setup.sh runs the move), then the
  // console's migrations and the rights on `platform`, as deploy/update.sh runs them (the portal's ADRs 0449, 0459).
  await db.unsafe(
    `comment on table public.schema_migrations is 'academy-portal platform-schema platform-schema-2a platform-schema-2b tickets-in-console relay-nodes-platform'`,
  );
  await db.unsafe(
    fill(await readFile(fileURLToPath(new URL("../../../deploy/db/platform-move.sql", import.meta.url)), "utf8")),
  );
  // The tests' own connection (the superuser's, the portal's stand-in) finds them as the portal does.
  await db.unsafe(`alter database "${name}" set search_path = "$user", public, platform`);
  await db.end();
  const own = createSql(role.href, { max: 1 });
  try {
    await migrate(own);
    await platformGrants(own, decodeURIComponent(core.username));
  } finally {
    await own.end();
  }
}

function connection(url: URL) {
  return {
    host: url.hostname,
    port: Number(url.port || 5432),
    username: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
  };
}
