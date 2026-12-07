// The set-up of platform-move.test.ts: a database of its own for the move (made and filled by the beforeAll
// from the portal's core schema and an older installation's fixture), the table lists of the waves, the move's
// SQL text, the notices it raises, and helpers that count rows and find a table's schema. Its own file so the
// test file holds only the cases (under the 500-line limit). The bindings are live: the test file calls
// usePlatformMoveApp() once at its top, and the hooks fill them before the first case runs.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll } from "vitest";
import { createSql, migrate, type Sql } from "../src/db.js";

/** The test server's superuser address. */
export const superuser = new URL(process.env.TEST_SUPERUSER_URL!);
/** The move's own database, next to the test database. */
const name = `${superuser.pathname.slice(1)}_move`;
/** That address with the move's database in it. */
export const at = (url: string) => {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.href;
};
/** The tables of wave 2a (the portal's migration 0496). */
export const WAVE_2A = [
  "platform_stripe",
  "platform_stripe_state",
  "platform_mollie",
  "platform_mangopay",
  "platform_adyen",
  "platform_viva",
  "platform_marketplace",
  "marketplace_tax_rates",
  "platform_deepl",
  "platform_slack",
  "platform_mascot",
  "platform_mascot_files",
  "platform_proxies",
  "platform_proxy_settings",
  "platform_proxy_uses",
  "platform_retention_plan",
  "platform_retention_runs",
  "platform_content_credentials_samples",
  "companion_models",
  "companion_catalog_keys",
  "companion_catalog_state",
  "companion_policy_profiles",
  "companion_model_cleanup",
  "commons_trust_list",
  "commons_api_sources",
  "search_connections",
  "course_features",
  "search_usage",
];
/** The tables of wave 2b. */
export const WAVE_2B = ["platform_vouchers", "platform_voucher_redemptions", "restore_checks", "server_alerts"];
/** The tables of wave 1 (the portal's migration 0491). */
export const WAVE_1 = ["platform_settings", "platform_jobs", "lab_nodes", "beta_codes", "maintenance_windows"];

/** The superuser's connection to the move's database (set by the beforeAll). */
export let su: Sql;
/** The console's core role name (set by the beforeAll). */
export let coreRole: string;
/** deploy/db/platform-move.sql as text (set by the beforeAll). */
export let moveSql: string;
/** The notices the move's database raised, in order. */
export const notices: string[] = [];

const fixture = `
  insert into platform_stripe (secret_key, webhook_secret, key_hint, livemode, account_id) values ('\\x01', '\\x02', '…abcd', false, 'acct_1');
  insert into platform_stripe_state (id, last_event_at, last_event_type) values (true, '2026-11-20 10:00+00', 'invoice.paid');
  insert into platform_mollie (api_key, key_hint, testmode) values ('\\x03', '…m', true);
  insert into platform_mangopay (client_id, api_key, key_hint, sandbox) values ('c1', '\\x04', '…m', true);
  insert into platform_adyen (live, merchant_account, balance_platform, liable_balance_account, checkout_key, platform_key, lem_key, key_hint)
    values (false, 'm', 'b', 'l', '\\x05', '\\x06', '\\x07', '…a');
  insert into platform_viva (live, partner_name, logo_url, key_hint, merchant_id, api_key, client_id, client_secret, source_code)
    values (false, 'p', 'https://l.test/x.png', '…v', 'mid', '\\x08', 'cid', '\\x09', '1234');
  insert into platform_marketplace (id, enabled, commission_bps, hold_days) values (true, true, 700, 14);
  insert into marketplace_tax_rates (country, kind, rate_bps) values ('EE', 'course', 2200), ('*', '*', 0);
  insert into platform_deepl (api_key) values ('\\x0a');
  insert into platform_slack (client_id, client_secret, signing_secret) values ('1.2', '\\x0b', '\\x0c');
  insert into platform_mascot (name, spoken_name) values ('Mina', 'Mina');
  insert into platform_mascot_files (version, name, content_type, bytes, sha256, byte_size)
    values ('v1', 'idle.webp', 'image/webp', '\\x0102', repeat('a', 64), 2);
  insert into platform_proxies (name, proxy_url, proxy_host) values ('P1', '\\x0d', 'p1.test'), ('P2', '\\x0e', 'p2.test');
  insert into platform_proxy_settings (id, areas) values (true, '{commons,materials}');
  insert into platform_proxy_uses (host, url, reason, outcome, proxy_id, area)
    select 'h' || g, 'https://h.test/' || g, 'blocked', 'ok', (select id from platform_proxies where name = 'P1'), 'commons' from generate_series(1, 5) g;
  insert into platform_retention_plan (kind, position, period_days, counted_from, action, done_by, basis)
    values ('server_logs', 3, 30, 'created', 'delete', 'server', 'Server logs'), ('backups', 8, 365, 'created', 'overwrite', 'backups', 'Backups');
  insert into platform_retention_runs (day, counts) values ('2026-11-19', '{"a": 1}'), ('2026-11-20', '{"a": 2}');
  insert into platform_content_credentials_samples (format, media_type, data, bytes, outcome, state) values ('png', 'image/png', '\\x89', 1, 'ok', 'valid');
  insert into companion_models (id, display_name, family, format, provider, license_spdx, license_url, min_ram_mb, file_name, size_bytes, sha256, source_url)
    values ('m-1', 'Model one', 'm-fam', 'gguf', 'Provider', 'Apache-2.0', 'https://l.test', 4096, 'm1.gguf', 1000, repeat('b', 64), 'https://h.test/m1.gguf'),
           ('m-2', 'Model two', 'm-fam', 'gguf', 'Provider', 'Apache-2.0', 'https://l.test', 4096, 'm2.gguf', 2000, repeat('c', 64), 'https://h.test/m2.gguf');
  insert into companion_catalog_keys (kid, private_key, public_jwk) values ('kid-0123456789', '\\x0f', '{"kty": "EC"}');
  insert into companion_catalog_state (id, version) values (true, 41);
  insert into companion_policy_profiles (audience, profile_id, version, document, legal_basis_ref, valid_from)
    values ('adult', 'p-adult', 1, '{}', 'Art. 6(1)(b)', '2026-01-01');
  insert into companion_model_cleanup (object_key) values ('companion-models/old/aaaa');
  insert into commons_trust_list (host, trust) values ('example.org', 'official'), ('.example.com', 'general');
  insert into commons_api_sources (kind, api_key) values ('crossref', '\\x10');
  insert into search_connections (vendor, name, api_key) values ('brave', 'Brave', 'dGVzdA==');
  insert into course_features (key, prices) values ('read_aloud', '{"short": {"cents": 190, "points": 2}}');
  insert into search_usage (connection_id, queries, cost_eur) select id, 3, 0.0015 from search_connections;
  insert into platform_vouchers (code, percent_off, applies_to, note) values ('WAVE-2B1', 10, 'all', 'first'), ('WAVE-2B2', 20, 'premium', 'second');
  insert into platform_voucher_redemptions (voucher_id, kind, target_id, way)
    select id, 'premium', gen_random_uuid(), 'checkout' from platform_vouchers where code = 'WAVE-2B1';
  insert into restore_checks (trigger, portal_commit) values ('timer', repeat('a', 40)), ('manual', repeat('b', 40));
  insert into server_alerts (key, host, metric, detail, value, limit_value) values ('service:malware_scanner', 'h1', 'service', 'down', 0, 1);
  insert into relay_nodes (name, region, public_url, capacity, public_key, version, active_sessions)
    values ('main', 'eu-par', 'wss://relay.example.test', 50, repeat('k', 43), '1.0.0', 1), ('two', 'eu-ams', 'wss://relay2.example.test', 20, repeat('l', 43), null, 0);
  insert into relay_sessions (id, node_id, user_id, provider, mode, upstream_host, connect_by, max_seconds)
    select gen_random_uuid(), id, gen_random_uuid(), 'openai', 'live_conversation', 'api.openai.com', now() + interval '1 minute', 600 from relay_nodes where name = 'main';
`;

/** The rows of every table of these, as the admin counts them. */
export async function counts(tables: string[], schema: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of tables) {
    const [r] = await su.unsafe<{ n: number }[]>(`select count(*)::int as n from ${schema}.${t}`);
    out[t] = r!.n;
  }
  return out;
}
/** The schema a table is in now. */
export const schemaOf = async (table: string) =>
  (
    await su<{ s: string }[]>`
      select n.nspname as s from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relname = ${table} and c.relkind = 'r' and n.nspname in ('public', 'platform')`
  )
    .map((r) => r.s)
    .sort()
    .join(",");

/** Registers the file's hooks: the move's database made, filled as an older installation; dropped after all. */
export function usePlatformMoveApp(): void {
  beforeAll(async () => {
    const role = new URL(process.env.DATABASE_URL!);
    const core = new URL(process.env.CORE_DATABASE_URL!);
    coreRole = decodeURIComponent(core.username);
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
        .replaceAll("{{core_password}}", decodeURIComponent(core.password))
        .replaceAll("{{database}}", name)
        .replaceAll("{{owner}}", decodeURIComponent(superuser.username));
    const file = (rel: string) => readFile(fileURLToPath(new URL(`../../../${rel}`, import.meta.url)), "utf8");
    // The portal's core schema with its operator's tables in `public`, as an installation before the move has it.
    await su.unsafe(await file("db/core-schema.sql"));
    for (const f of ["deploy/database-role.sql", "deploy/database-role-split.sql"])
      await su.unsafe(fill(await file(f)));
    await su.unsafe(`alter database "${name}" set search_path = "$user", public, platform`);
    // (The core schema's dump emptied the search path of this session: back to the database's.)
    await su.unsafe(`reset search_path`);
    await su.unsafe(`reset client_min_messages`);
    await su.unsafe(fixture);
    moveSql = fill(await file("deploy/db/platform-move.sql"));
    // The console's update comes first (its migrations leave the tables where they are, and make its functions).
    const own = createSql(at(role.href), { max: 1 });
    try {
      await migrate(own);
    } finally {
      await own.end();
    }
  }, 180_000);
  afterAll(async () => {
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
}
