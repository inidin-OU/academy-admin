// The console's database connections (its admin and core roles), their TLS (post-quantum, ADR 0030) and migrations.
import { existsSync, readFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { checkServerIdentity, type ConnectionOptions, type PeerCertificate } from "node:tls";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { postgresTls } from "./pq-tls.js";
import { platformTimeZone } from "./time/platform-zone.js";

export type Sql = postgres.Sql<{}>;

/**
 * The console's two connections, each with its own database role (ADR 0261):
 * `admin` (academy_admin) owns the schema `admin` (the team, its sessions, tokens,
 * passkeys and log) and has no rights in the portal's schema `public`; `core` (academy_admin_core)
 * reads and writes the portal's tables and has no rights on `admin`. Triggers, column defaults and
 * functions in views run with the rights of the role that issues the query, and the portal owns its
 * tables: whatever it puts there runs as `core`, which can't reach the console's own data.
 * A query never touches both schemas.
 */
export interface Db {
  admin: Sql;
  core: Sql;
}

export function createDb(
  config: { databaseUrl: string; coreDatabaseUrl: string; databaseCaFile?: string | undefined },
  opts: { max?: number } = {},
): Db {
  const o = { ...opts, caFile: config.databaseCaFile };
  const admin = createSql(config.databaseUrl, o);
  // Only while a server still has one role (CORE_DATABASE_URL missing): both are the same connection.
  const core = config.coreDatabaseUrl === config.databaseUrl ? admin : createSql(config.coreDatabaseUrl, o);
  return { admin, core };
}

export async function endDb(db: Db): Promise<void> {
  await db.admin.end();
  if (db.core !== db.admin) await db.core.end();
}

/**
 * TLS to a database server of its own: its CA for this client only (DATABASE_SSL_CA_FILE), with the
 * certificate checked against it and the address. Without a file: undefined, and the URL decides.
 *
 * host: the address the certificate must name. postgres.js upgrades its own socket and passes no
 * host for an IP address, so Node picks the name itself: "localhost" up to 26.13, the address the
 * socket connected to from 26.14 on. With the host given it is checked against that address on every
 * Node (the db role's certificate carries it as an IP SAN).
 *
 * TLS 1.3 with the post-quantum groups (ADR 0030, pq-tls.ts); PostgreSQL 18 on the platform's server speaks only the
 * hybrid (its ssl_groups, portal ADR 0615).
 */
export function caTls(file: string | undefined, host?: string): ConnectionOptions | undefined {
  if (!file) return undefined;
  const ca = readFileSync(file, "utf8");
  if (!ca.includes("-----BEGIN CERTIFICATE-----")) throw new Error(`${file} is not a PEM certificate`);
  const options: ConnectionOptions = postgresTls({ ca, rejectUnauthorized: true });
  if (host) options.checkServerIdentity = (_name: string, cert: PeerCertificate) => checkServerIdentity(host, cert);
  return options;
}

/** The host of a postgres:// URL (a bracketed IPv6 address without its brackets), or undefined. */
export function urlHost(url: string): string | undefined {
  try {
    return new URL(url).hostname.replace(/^\[(.*)\]$/, "$1") || undefined;
  } catch {
    return undefined;
  }
}

/** caFile: the database server's CA; read from DATABASE_SSL_CA_FILE when not given, so the command line tools get it too. */
export function createSql(url: string, opts: { max?: number; caFile?: string; timeZone?: string } = {}): Sql {
  const ssl = caTls(opts.caFile ?? (process.env.DATABASE_SSL_CA_FILE || undefined), urlHost(url));
  return postgres(url, {
    max: opts.max ?? 5,
    ...(ssl ? { ssl } : {}),
    transform: { column: { from: postgres.toCamel, to: postgres.fromCamel } },
    onnotice: () => {},
    // Every session counts in the platform zone, set when it connects (the portal's ADR 0535): never the
    // database server's own setting.
    connection: { TimeZone: opts.timeZone ?? sessionTimeZone() },
  });
}

/**
 * The zone of the database sessions: the platform zone (PLATFORM_TIME_ZONE). Only the tests may count in
 * another one, TEST_DB_TIME_ZONE (the zone shaker), to show that the code names its zones itself.
 */
export function sessionTimeZone(env: NodeJS.ProcessEnv = process.env): string {
  const shaken = env.NODE_ENV === "test" ? env.TEST_DB_TIME_ZONE?.trim() : undefined;
  return shaken || platformTimeZone(env);
}

// `migrations/` sits at the package root: two levels up from src/ when run from source, one from dist/.
const DIR =
  ["../migrations", "../../migrations"]
    .map((rel) => fileURLToPath(new URL(rel, import.meta.url)))
    .find((dir) => existsSync(join(dir, "0001_admin_console.sql"))) ??
  fileURLToPath(new URL("../migrations", import.meta.url));

/**
 * Applies the console's pending migrations, each file once, in order. They touch only the schema
 * `admin`; its own `admin.schema_migrations` keeps them apart from the portal's list.
 */
export async function migrate(sql: Sql, log: (msg: string) => void = () => {}): Promise<string[]> {
  // The deploy makes the schema as the superuser; creating it here needs a right on the database
  // the console's role doesn't have, even with "if not exists".
  const [schema] = await sql<{ n: number }[]>`select count(*)::int as n from pg_namespace where nspname = 'admin'`;
  if (!schema!.n) await sql`create schema admin`;
  await sql`create table if not exists admin.schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(727275)`;
    const done = new Set((await tx<{ name: string }[]>`select name from admin.schema_migrations`).map((r) => r.name));
    const applied: string[] = [];
    for (const file of (await readdir(DIR)).filter((f) => f.endsWith(".sql")).sort()) {
      if (done.has(file)) continue;
      log(`applying ${file}`);
      await tx.unsafe(await readFile(join(DIR, file), "utf8"));
      await tx`insert into admin.schema_migrations (name) values (${file})`;
      applied.push(file);
    }
    return applied;
  }) as Promise<string[]>;
}

/**
 * The portal as the console finds it (asked as the core role): "missing" on a console installed alone,
 * before the portal (the portal's ADR 0449: the console comes first and works without it; its areas
 * that show the portal's data say so); "old" when the portal lacks the migration the console needs at
 * least; else "ready".
 */
export async function portalState(core: Sql, min: string): Promise<"missing" | "old" | "ready"> {
  // Two questions: PostgreSQL resolves every table of a query before it runs.
  const [there] = await core<
    { there: boolean }[]
  >`select to_regclass('public.schema_migrations') is not null as there`.catch(() => [{ there: true }]);
  if (!there?.there) return "missing";
  const [row] = await core<
    { ok: boolean }[]
  >`select exists (select 1 from public.schema_migrations where name = ${min}) as ok`.catch(() => [{ ok: false }]);
  return row?.ok ? "ready" : "old";
}

/**
 * Columns of the console's on platform tables that may come there only after its migrations ran
 * (the portal's ADR 0449: before the move a table is still the portal's in `public`, which the
 * console may not change). Made idempotently at every start, before the rights; a table not in
 * `platform` yet is left alone.
 *
 *   lab_nodes (the portal's ADR 0445): what the node reports of its sandbox (runtime, gVisor, where it
 *   keeps its images). The languages' images once assigned to it (the portal's ADR 0487; unused since
 *   ADR 0493, kept). Its build proxy (ADR 0493).
 *   lab_node_joins: the images once chosen for a new node (unused since ADR 0493, kept).
 */
export async function platformColumns(admin: Sql): Promise<void> {
  await admin.unsafe(`
    do $$ begin
      if to_regclass('platform.lab_nodes') is not null then
        alter table platform.lab_nodes
          add column if not exists sandbox jsonb check (sandbox is null or (jsonb_typeof(sandbox) = 'object' and length(sandbox::text) < 8192)),
          add column if not exists assigned text[] check (assigned is null or cardinality(assigned) <= 64),
          -- How the node reaches the internet to build its images (the portal's ADR 0493): null, directly.
          add column if not exists build_proxy text
            check (build_proxy is null or build_proxy ~ '^https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?/?$'),
          -- The lab tunnel's preshared key per node, sealed with the platform's master key (the portal's ADR 0609,
          -- its migration 0579 where the table is still its own). Null: a node that joined before, until it joins again.
          add column if not exists wg_psk_sealed bytea,
          -- The dispatch certificate before the last rotation and how long it is still trusted (the portal's
          -- ADR 0617, its migration 0584). Null: no rotation yet (or the one before has gone).
          add column if not exists dispatch_cert_previous text
            check (dispatch_cert_previous is null or (length(dispatch_cert_previous) < 8192 and dispatch_cert_previous like '-----BEGIN CERTIFICATE-----%')),
          add column if not exists dispatch_cert_previous_until timestamptz;
        -- A removed node keeps neither certificate (the portal's ADR 0617; migration 0011 dropped the pinned one only).
        create or replace function platform.lab_nodes_drop_dispatch_cert() returns trigger
          language plpgsql
          set search_path = pg_catalog
        as $f$
        begin
          -- A removed node keeps no certificate the portal could still dispatch to.
          if new.status = 'removed' then
            new.dispatch_cert := null;
            new.dispatch_cert_previous := null;
            new.dispatch_cert_previous_until := null;
          end if;
          return new;
        end
        $f$;
        -- The trigger watches the previous certificate too; made again only while it doesn't yet.
        if not exists (select from pg_trigger where tgrelid = 'platform.lab_nodes'::regclass and tgname = 'lab_nodes_drop_dispatch_cert'
            and pg_get_triggerdef(oid) like '%dispatch_cert_previous%') then
          drop trigger if exists lab_nodes_drop_dispatch_cert on platform.lab_nodes;
          create trigger lab_nodes_drop_dispatch_cert
            before insert or update of status, dispatch_cert, dispatch_cert_previous on platform.lab_nodes
            for each row execute function platform.lab_nodes_drop_dispatch_cert();
        end if;
      end if;
      if to_regclass('platform.lab_node_joins') is not null then
        alter table platform.lab_node_joins
          add column if not exists assigned text[] check (assigned is null or cardinality(assigned) <= 64);
      end if;
    end $$`);
}

const GRANTS =
  ["../sql/platform-grants.sql", "../../sql/platform-grants.sql"]
    .map((rel) => fileURLToPath(new URL(rel, import.meta.url)))
    .find((file) => existsSync(file)) ?? fileURLToPath(new URL("../sql/platform-grants.sql", import.meta.url));

/**
 * The rights on the schema `platform` (sql/platform-grants.sql), given as its owner after the
 * migrations: the core role's, the portal's reader's and writer's. With one role only (before the
 * split) the console owns what it uses, and nothing is given.
 */
export async function platformGrants(admin: Sql, coreRole: string | null): Promise<void> {
  await platformColumns(admin);
  if (!coreRole) return;
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(coreRole)) throw new Error(`the core role's name ${coreRole} isn't a plain name`);
  await admin.unsafe(readFileSync(GRANTS, "utf8").replaceAll("{{core_role}}", coreRole));
}

/** The core role's name from its address, or null when the console runs with one role. */
export function coreRoleOf(config: { databaseUrl: string; coreDatabaseUrl: string }): string | null {
  return config.coreDatabaseUrl === config.databaseUrl
    ? null
    : decodeURIComponent(new URL(config.coreDatabaseUrl).username);
}
