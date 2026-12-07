// An installation made before the schema `platform`, with data in the operator's tables (the portal's
// `public`), moves them with deploy/db/platform-move.sql (the portal's ADRs 0449 and 0459): wave 1 when
// the portal's migration 0491 has noted it, wave 2a (28 tables) when 0496 has. Nothing is copied or
// deleted: the rows are counted before and after, and the same, and the values with them. The old
// portal, whose role the portal's reader and writer roles now stand for, goes on working on the moved
// tables as far as its code writes back, and no further.
// The set-up (the move's database, wave lists, helpers) is in platform-move-setup.ts; this file holds the cases.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { describe, expect, it } from "vitest";
import { createSql, platformGrants } from "../src/db.js";
import {
  at,
  coreRole,
  counts,
  moveSql,
  notices,
  schemaOf,
  su,
  superuser,
  WAVE_1,
  WAVE_2A,
  WAVE_2B,
  usePlatformMoveApp,
} from "./platform-move-setup.js";

usePlatformMoveApp();

describe("the move of wave 2a into the schema platform", () => {
  let before: Record<string, number>;
  let beforeWave1: Record<string, number>;

  it("starts with the console's migration leaving the portal's tables alone, and the data there", async () => {
    for (const t of WAVE_2A) expect(await schemaOf(t), t).toBe("public");
    before = await counts(WAVE_2A, "public");
    beforeWave1 = await counts(WAVE_1, "public");
    expect(before.platform_proxy_uses).toBe(5);
    expect(before.companion_models).toBe(2);
    expect(Object.values(before).every((n) => n >= 1)).toBe(true);
    // The portal's foreign key from a purchase to a feature, which the move drops.
    const [fk] = await su<
      { n: number }[]
    >`select count(*)::int as n from pg_constraint where conname = 'course_feature_grants_feature_fkey'`;
    expect(fk!.n).toBe(1);
  });

  it("moves nothing while the portal's version isn't in (no note), and says so", async () => {
    // (The core schema of the portal already carries its newest note: an installation from before has none.)
    await su.unsafe(`comment on table public.schema_migrations is null`);
    notices.length = 0;
    await su.unsafe(moveSql);
    expect(notices.join("\n")).toMatch(/operator tables are still in public/);
    for (const t of [...WAVE_1, ...WAVE_2A]) expect(await schemaOf(t), t).toBe("public");
  });

  it("moves wave 1 alone when only its note is there; wave 2a waits and says so", async () => {
    await su.unsafe(`comment on table public.schema_migrations is 'academy-portal platform-schema'`);
    notices.length = 0;
    await su.unsafe(moveSql);
    expect(notices.join("\n")).toMatch(/28 operator tables \(wave 2a\) are still in public/);
    expect(notices.join("\n")).toMatch(/migration 0496/);
    for (const t of WAVE_1) expect(await schemaOf(t), t).toBe("platform");
    for (const t of WAVE_2A) expect(await schemaOf(t), t).toBe("public");
    expect(await counts(WAVE_2A, "public")).toEqual(before);
    expect(await counts(WAVE_1, "platform")).toEqual(beforeWave1);
  });

  it("stops, moving nothing, when a table is in both schemas", async () => {
    await su.unsafe(`comment on table public.schema_migrations is 'academy-portal platform-schema platform-schema-2a'`);
    await su.unsafe(`create table platform.course_features (like public.course_features including all)`);
    await expect(su.unsafe(moveSql)).rejects.toThrow(
      /public\.course_features and platform\.course_features both exist/,
    );
    for (const t of WAVE_2A.filter((x) => x !== "course_features")) expect(await schemaOf(t), t).toBe("public");
    expect(await counts(WAVE_2A, "public")).toEqual(before);
    await su.unsafe(`drop table platform.course_features`);
  });

  it("moves wave 2a with every row: counted before and after, the values the same", async () => {
    // Values to compare after: a spread over the tables.
    const peek = async (schema: string) => ({
      state: (await su.unsafe(`select last_event_at, last_event_type from ${schema}.platform_stripe_state`))[0],
      price: (await su.unsafe(`select prices from ${schema}.course_features`))[0],
      model: await su.unsafe(`select id, sha256, size_bytes, source_url from ${schema}.companion_models order by id`),
      proxies: await su.unsafe(
        `select name, encode(proxy_url, 'hex') as url, proxy_host from ${schema}.platform_proxies order by name`,
      ),
      uses: await su.unsafe(
        `select id, host, proxy_id is not null as has_proxy from ${schema}.platform_proxy_uses order by id`,
      ),
      runs: await su.unsafe(`select day, counts from ${schema}.platform_retention_runs order by day`),
      stripe: (await su.unsafe(`select encode(secret_key, 'hex') as k, account_id from ${schema}.platform_stripe`))[0],
      slack: (await su.unsafe(`select client_id, encode(signing_secret, 'hex') as s from ${schema}.platform_slack`))[0],
      usage: (await su.unsafe(`select queries, cost_eur from ${schema}.search_usage`))[0],
      file: (
        await su.unsafe(`select name, byte_size, encode(bytes, 'hex') as b from ${schema}.platform_mascot_files`)
      )[0],
    });
    const was = await peek("public");
    notices.length = 0;
    await su.unsafe(moveSql);
    const said = notices.join("\n");
    for (const t of WAVE_2A) expect(said, t).toContain(`platform: moved ${t}`);
    expect(said).toMatch(/the rows of 28 tables counted before and after: the same/);
    for (const t of WAVE_2A) expect(await schemaOf(t), t).toBe("platform");
    expect(await counts(WAVE_2A, "platform")).toEqual(before);
    expect(await peek("platform")).toEqual(was);
    // A second run changes nothing.
    notices.length = 0;
    await su.unsafe(moveSql);
    expect(notices.join(" ")).not.toMatch(/platform: moved/);
    expect(await counts(WAVE_2A, "platform")).toEqual(before);
  });

  it("makes the console the owner and takes every right of the portal's roles, the sequences' too", async () => {
    const owners = await su<{ t: string; owner: string }[]>`
      select c.relname as t, pg_get_userbyid(c.relowner) as owner from pg_class c
      where c.relnamespace = 'platform'::regnamespace and c.relkind in ('r', 'S') and c.relname = any (${WAVE_2A})`;
    expect(new Set(owners.map((o) => o.owner)).size).toBe(1);
    expect(owners.length).toBe(WAVE_2A.length);
    const [seq] = await su<{ owner: string; acl: string | null }[]>`
      select pg_get_userbyid(relowner) as owner, relacl::text as acl from pg_class where oid = 'platform.commons_proxy_uses_id_seq'::regclass`;
    expect(seq!.owner).toBe(owners[0]!.owner);
    expect(seq!.acl).not.toMatch(/academy_app/);
    const [grants] = await su<{ n: number }[]>`
      select count(*)::int as n from information_schema.table_privileges
      where table_schema = 'platform' and table_name = any (${WAVE_2A}) and grantee in ('academy_app', 'PUBLIC')`;
    expect(grants!.n).toBe(0);
  });

  it("drops the foreign keys to and from the portal's tables, keeps those between the moved ones", async () => {
    const fks = await su<{ name: string }[]>`
      select conname as name from pg_constraint
      where contype = 'f' and conrelid = any (${WAVE_2A.map((t) => `platform.${t}`)}::regclass[])`;
    expect(fks.map((f) => f.name).sort()).toEqual([
      "platform_proxy_uses_proxy_id_fkey",
      "search_usage_connection_id_fkey",
    ]);
    const [grants] = await su<
      { n: number }[]
    >`select count(*)::int as n from pg_constraint where conname = 'course_feature_grants_feature_fkey'`;
    expect(grants!.n).toBe(0);
  });

  it("puts the console's trigger on the models in place of the portal's, and it works with the owner's rights", async () => {
    const [tg] = await su<{ fn: string }[]>`
      select p.pronamespace::regnamespace::text as fn from pg_trigger t join pg_proc p on p.oid = t.tgfoid
      where t.tgrelid = 'platform.companion_models'::regclass and not t.tgisinternal`;
    expect(tg!.fn).toBe("platform");
    await su`delete from platform.companion_model_cleanup`;
    const [v0] = await su<{ version: string }[]>`select version::text from platform.companion_catalog_state`;
    await su`delete from platform.companion_models where id = 'm-2'`;
    const cleanup = await su<
      { objectKey: string }[]
    >`select object_key as "objectKey" from platform.companion_model_cleanup`;
    expect(cleanup.map((c) => c.objectKey)).toEqual([`companion-models/m-2/${"c".repeat(16)}`]);
    const [v1] = await su<{ version: string }[]>`select version::text from platform.companion_catalog_state`;
    expect(Number(v1!.version)).toBeGreaterThan(Number(v0!.version));
  });

  it("gives the portal's roles what its code writes back, and nothing else", async () => {
    const own = createSql(at(new URL(process.env.DATABASE_URL!).href), { max: 1 });
    try {
      await platformGrants(own, coreRole);
    } finally {
      await own.end();
    }
    // A stand-in for the portal's role, which has both roles of the console's (deploy/db/database-role.sql of the portal's).
    await su.unsafe(`drop role if exists wave2_portal`);
    await su.unsafe(`create role wave2_portal nologin`);
    await su.unsafe(`grant academy_platform_reader, academy_platform_writer to wave2_portal`);
    const connection = async (role: string) => {
      const tx = postgres(at(superuser.href), { max: 1, onnotice: () => {} });
      await tx.unsafe(`set role ${role}`);
      return tx;
    };
    const portal = await connection("wave2_portal");
    try {
      await portal`update platform_stripe_state set last_event_at = now(), last_event_type = 'invoice.paid'`;
      await portal`update platform_marketplace set commission_bps = 650, updated_by = null, updated_at = now()`;
      await portal`insert into platform_proxy_uses (host, url, reason, outcome, area) values ('h9', 'https://h.test/9', 'blocked', 'ok', 'commons')`;
      await portal`insert into search_usage (connection_id, queries) select id, 1 from search_connections`;
      const [run] = await portal<
        { id: string }[]
      >`insert into platform_retention_runs (day) values ('2026-11-21') returning id`;
      await portal`update platform_retention_runs set finished_at = now(), counts = '{"x": 1}', forecast = '{}', failed = '{}' where id = ${run!.id}`;
      await portal`delete from platform_retention_runs where day = '2026-11-19'`;
      await portal`delete from platform_content_credentials_samples`;
      await portal`insert into platform_content_credentials_samples (format, media_type) values ('mp3', 'audio/mpeg')`;
      // The catalog's signing key, made on first use (one active at a time).
      await su`delete from platform.companion_catalog_keys`;
      await portal`insert into companion_catalog_keys (kid, private_key, public_jwk) values ('kid-9876543210', '\\x01','{"kty": "EC"}')`;
      // The model fetch, whose trigger bumps the catalog's version with its owner's rights.
      const [v0] = await su<{ version: string }[]>`select version::text from platform.companion_catalog_state`;
      await portal`update companion_models set state = 'fetching', fetch_started_at = now(), fetched_bytes = 0 where id = 'm-1'`;
      await portal`update companion_models set state = 'ready', fetched_bytes = 1000, fetched_at = now(), error = null where id = 'm-1'`;
      const [v1] = await su<{ version: string }[]>`select version::text from platform.companion_catalog_state`;
      expect(Number(v1!.version)).toBeGreaterThan(Number(v0!.version));
      await portal`delete from companion_model_cleanup`;
      // The reader's part: every table.
      for (const t of WAVE_2A) await portal.unsafe(`select count(*) from platform.${t}`);
      // And not what it may not: the keys, the settings, the models' sources, the plan.
      for (const refused of [
        `update platform_stripe set key_hint = 'x'`,
        `update platform_stripe set secret_key = '\\x00'`,
        `insert into platform_stripe (secret_key, webhook_secret, key_hint, livemode) values ('\\x01', '\\x02', 'x', false)`,
        `delete from platform_deepl`,
        `update platform_slack set client_id = '9.9'`,
        `update platform_proxies set name = 'x'`,
        `delete from platform_proxies`,
        `update platform_mascot set name = 'x'`,
        `update platform_retention_plan set period_days = 1`,
        `update companion_models set source_url = 'https://x.test/x.gguf'`,
        `update course_features set prices = '{}'`,
        `update platform_marketplace set enabled = false`,
        `delete from search_connections`,
        `update commons_trust_list set trust = 'low'`,
        `insert into companion_model_cleanup (object_key) values ('x')`,
        `update platform_stripe_state set backfilled_at = now()`,
      ])
        await expect(portal.unsafe(refused), refused).rejects.toMatchObject({ code: "42501" });
    } finally {
      await portal.end();
      await su.unsafe(`drop role if exists wave2_portal`);
    }
  });

  it("lets the console's core role do what the console does with them", async () => {
    const tx = postgres(at(superuser.href), { max: 1, onnotice: () => {} });
    try {
      await tx.unsafe(`set role "${coreRole}"`);
      await tx.unsafe(
        `insert into platform_deepl (api_key) values ('\\x01') on conflict (id) do update set api_key = excluded.api_key`,
      );
      await tx.unsafe(`update platform_stripe_state set last_event_type = 'x'`);
      await tx.unsafe(
        `insert into platform_proxy_uses (host, url, reason, outcome, area) values ('h', 'u', 'r', 'o', 'commons')`,
      );
      await tx.unsafe(`select * from platform_retention_plan`);
      await expect(tx.unsafe(`update platform_retention_plan set period_days = 1`)).rejects.toMatchObject({
        code: "42501",
      });
    } finally {
      await tx.end();
    }
  });
});

describe("the move of wave 2b (vouchers, restore checks, server alerts) into the schema platform", () => {
  let before: Record<string, number>;

  it("waits for the portal's migration 0499, and says so", async () => {
    for (const t of WAVE_2B) expect(await schemaOf(t), t).toBe("public");
    before = await counts(WAVE_2B, "public");
    expect(before).toEqual({
      platform_vouchers: 2,
      platform_voucher_redemptions: 1,
      restore_checks: 2,
      server_alerts: 1,
    });
    const [guard] = await su<
      { n: number }[]
    >`select count(*)::int as n from pg_trigger where tgrelid = 'public.platform_voucher_redemptions'::regclass and not tgisinternal`;
    expect(guard!.n).toBe(1);
    notices.length = 0;
    await su.unsafe(moveSql);
    expect(notices.join("\n")).toMatch(
      /operator tables \(wave 2b: vouchers, restore checks, server alerts\) are still in public/,
    );
    for (const t of WAVE_2B) expect(await schemaOf(t), t).toBe("public");
  });

  it("moves them with every row once the note is there, the foreign keys to the portal's tables gone", async () => {
    const evidence = await su`select evidence_year, evidence_seq from restore_checks order by evidence_seq`;
    expect(evidence.map((e) => e.evidence_seq)).toEqual([1, 2]);
    const coupon = await su`select code, note from platform_vouchers order by code`;
    await su.unsafe(
      `comment on table public.schema_migrations is 'academy-portal platform-schema platform-schema-2a platform-schema-2b'`,
    );
    notices.length = 0;
    await su.unsafe(moveSql);
    for (const t of WAVE_2B) expect(notices.join("\n"), t).toContain(`platform: moved ${t}`);
    for (const t of WAVE_2B) expect(await schemaOf(t), t).toBe("platform");
    expect(await counts(WAVE_2B, "platform")).toEqual(before);
    expect(await su`select code, note from platform.platform_vouchers order by code`).toEqual(coupon);
    expect(await su`select evidence_year, evidence_seq from platform.restore_checks order by evidence_seq`).toEqual(
      evidence,
    );
    // The foreign keys: the redemptions' voucher stays, everything to accounts, tenants and tickets is gone.
    const fks = await su<{ name: string }[]>`
      select conname as name from pg_constraint
      where contype = 'f' and conrelid = any (${WAVE_2B.map((t) => `platform.${t}`)}::regclass[])`;
    expect(fks.map((f) => f.name)).toEqual(["platform_voucher_redemptions_voucher_id_fkey"]);
    // The portal's guard on the redemptions went with the move (the portal's code checks now); the evidence number's
    // trigger is the console's.
    const [guard] = await su<
      { n: number }[]
    >`select count(*)::int as n from pg_trigger where tgrelid = 'platform.platform_voucher_redemptions'::regclass and not tgisinternal`;
    expect(guard!.n).toBe(0);
    const [tg] = await su<{ fn: string }[]>`
      select p.pronamespace::regnamespace::text as fn from pg_trigger t join pg_proc p on p.oid = t.tgfoid
      where t.tgrelid = 'platform.restore_checks'::regclass and not t.tgisinternal`;
    expect(tg!.fn).toBe("platform");
    // The view of the fleet's figures on the restore checks goes on working where it is.
    const [owner] = await su<
      { owner: string }[]
    >`select pg_get_userbyid(relowner) as owner from pg_class where oid = 'platform.restore_checks'::regclass`;
    expect(owner!.owner).not.toBe(decodeURIComponent(superuser.username));
  });

  it("gives the portal's roles what it writes back and nothing else, and the evidence number still comes", async () => {
    const own = createSql(at(new URL(process.env.DATABASE_URL!).href), { max: 1 });
    try {
      await platformGrants(own, coreRole);
    } finally {
      await own.end();
    }
    await su.unsafe(`drop role if exists wave2_portal`);
    await su.unsafe(`create role wave2_portal nologin`);
    await su.unsafe(`grant academy_platform_reader, academy_platform_writer to wave2_portal`);
    const portal = postgres(at(superuser.href), { max: 1, onnotice: () => {} });
    await portal.unsafe(`set role wave2_portal`);
    try {
      await portal`update platform_vouchers set stripe_coupon_id = 'coupon_1', stripe_key_hint = '…abcd' where code = 'WAVE-2B1'`;
      const [voucher] = await portal<{ id: string }[]>`select id from platform_vouchers where code = 'WAVE-2B2'`;
      const [r] = await portal<{ id: string }[]>`
        insert into platform_voucher_redemptions (voucher_id, kind, target_id, way) values (${voucher!.id}, 'organisation_plan', gen_random_uuid(), 'checkout') returning id`;
      const [priced] =
        await portal`update platform_voucher_redemptions set discount_cents = 51 where id = ${r!.id} returning discount_cents`;
      expect(priced!.discount_cents).toBe(51);
      await portal`delete from platform_voucher_redemptions where id = ${r!.id}`;
      // restore-check.sh: a row, its outcome, and the portal's alarm noting a ticket.
      const [check] = await portal<{ id: string; evidenceSeq: number }[]>`
        insert into restore_checks (trigger, portal_commit) values ('timer', repeat('c', 40)) returning id, evidence_seq as "evidenceSeq"`;
      expect(check!.evidenceSeq).toBe(3);
      await portal`update restore_checks set status = 'passed', finished_at = now(), backup_taken_at = now(), checks = '[]' where id = ${check!.id}`;
      await portal`update restore_checks set ticket_id = gen_random_uuid(), overdue_ticket_id = gen_random_uuid() where id = ${check!.id}`;
      // The scanner's alarm.
      await portal`insert into server_alerts (key, host, metric, detail, value, limit_value) values ('service:x', 'h', 'service', 'd', 0, 1)`;
      await portal`update server_alerts set ticket_id = gen_random_uuid() where key = 'service:x'`;
      await portal`delete from server_alerts where key = 'service:x'`;
      for (const refused of [
        `update platform_vouchers set revoked_at = now()`,
        `update platform_vouchers set percent_off = 99`,
        `delete from platform_vouchers`,
        `insert into platform_vouchers (code, percent_off) values ('NOPE-0001', 5)`,
        `update platform_voucher_redemptions set target_id = gen_random_uuid()`,
        `update platform_voucher_redemptions set way = 'later'`,
        `update restore_checks set evidence_seq = 99`,
        `delete from restore_checks`,
        `update server_alerts set value = 9`,
      ])
        await expect(portal.unsafe(refused), refused).rejects.toMatchObject({ code: "42501" });
    } finally {
      await portal.end();
      await su.unsafe(`drop role if exists wave2_portal`);
    }
    // The console's core role: makes and revokes vouchers, reads the rest.
    const core = postgres(at(superuser.href), { max: 1, onnotice: () => {} });
    await core.unsafe(`set role "${coreRole}"`);
    try {
      await core`insert into platform_vouchers (code, percent_off) values ('CORE-0001', 5)`;
      await core`update platform_vouchers set revoked_at = now() where code = 'CORE-0001'`;
      await core`select count(*) from restore_checks`;
      await core`select count(*) from server_alerts`;
      await expect(core`delete from restore_checks`).rejects.toMatchObject({ code: "42501" });
    } finally {
      await core.end();
    }
  });
});

describe("the move of the live relay's nodes into the schema platform (ADR 0010)", () => {
  let before: Record<string, number>;

  it("waits for the portal's migration 0509, and says so", async () => {
    expect(await schemaOf("relay_nodes")).toBe("public");
    before = await counts(["relay_nodes"], "public");
    expect(before).toEqual({ relay_nodes: 2 });
    notices.length = 0;
    await su.unsafe(moveSql);
    expect(notices.join(" ")).toMatch(
      /the live relay's nodes are still in public; they move once the portal runs its version with migration 0509/,
    );
    expect(await schemaOf("relay_nodes")).toBe("public");
  });

  it("moves them with every row once the note is there; the portal's sessions keep the node's id, without the foreign key", async () => {
    const rows =
      await su`select id, name, region, public_url, capacity, public_key, version, enabled, active_sessions, last_seen_at from relay_nodes order by name`;
    await su.unsafe(
      `comment on table public.schema_migrations is 'academy-portal platform-schema platform-schema-2a platform-schema-2b relay-nodes-platform'`,
    );
    notices.length = 0;
    await su.unsafe(moveSql);
    expect(notices.join(" ")).toContain("platform: moved relay_nodes");
    expect(await schemaOf("relay_nodes")).toBe("platform");
    expect(await counts(["relay_nodes"], "platform")).toEqual(before);
    expect(
      await su`select id, name, region, public_url, capacity, public_key, version, enabled, active_sessions, last_seen_at from platform.relay_nodes order by name`,
    ).toEqual(rows);
    const fks = await su<{ name: string }[]>`
      select conname as name from pg_constraint where contype = 'f' and confrelid = 'platform.relay_nodes'::regclass`;
    expect(fks).toEqual([]);
    const [session] = await su<
      { node: string }[]
    >`select r.name as node from public.relay_sessions s join platform.relay_nodes r on r.id = s.node_id`;
    expect(session!.node).toBe("main");
    // Again: nothing left to move, nothing changes.
    notices.length = 0;
    await su.unsafe(moveSql);
    expect(await counts(["relay_nodes"], "platform")).toEqual(before);
  });

  it("lets a node report into its own row and nothing more; the portal reads; the console switches", async () => {
    const own = createSql(at(new URL(process.env.DATABASE_URL!).href), { max: 1 });
    try {
      await platformGrants(own, coreRole);
    } finally {
      await own.end();
    }
    // The node's login role stands in for academy_relay (a role of the whole database server, which other tests' databases
    // share): deploy/database-role.sql gives it academy_platform_relay once it is there.
    const roleFile = await readFile(
      fileURLToPath(new URL("../../../deploy/database-role.sql", import.meta.url)),
      "utf8",
    );
    expect(roleFile).toContain("grant academy_platform_relay to academy_relay;");
    await su.unsafe(`drop role if exists move_relay_node`);
    await su.unsafe(`create role move_relay_node nologin`);
    await su.unsafe(`grant academy_platform_relay to move_relay_node`);
    const node = postgres(at(superuser.href), { max: 1, onnotice: () => {} });
    await node.unsafe(`set role move_relay_node`);
    await node.unsafe(`set search_path = public, platform`);
    try {
      // The relay's own beat (packages/relay-protocol/src/store.ts of the portal): a new node, and a known one again.
      for (const name of ["three", "main"])
        await node`
          insert into relay_nodes (name, region, public_url, capacity, public_key, version, active_sessions, last_seen_at)
          values (${name}, 'eu-par', 'wss://relay3.example.test', 10, ${"m".repeat(43)}, '1.1.0', 2, now())
          on conflict (name) do update set region = excluded.region, public_url = excluded.public_url, capacity = excluded.capacity,
            public_key = excluded.public_key, version = excluded.version, active_sessions = excluded.active_sessions, last_seen_at = now()
          returning id`;
      for (const refused of [
        `update relay_nodes set enabled = false`,
        `delete from relay_nodes`,
        `select count(*) from platform_settings`,
      ])
        await expect(node.unsafe(refused), refused).rejects.toMatchObject({ code: "42501" });
    } finally {
      await node.end();
    }
    const [main] = await su<
      { version: string; enabled: boolean }[]
    >`select version, enabled from platform.relay_nodes where name = 'main'`;
    expect(main).toEqual({ version: "1.1.0", enabled: true });
    // The portal reads them and writes nothing.
    await su.unsafe(`drop role if exists wave2_portal`);
    await su.unsafe(`create role wave2_portal nologin`);
    await su.unsafe(`grant academy_platform_reader, academy_platform_writer to wave2_portal`);
    const portal = postgres(at(superuser.href), { max: 1, onnotice: () => {} });
    await portal.unsafe(`set role wave2_portal`);
    try {
      const [n] = await portal<{ n: number }[]>`select count(*)::int as n from relay_nodes where enabled`;
      expect(n!.n).toBe(3);
      await expect(portal`update relay_nodes set enabled = false`).rejects.toMatchObject({ code: "42501" });
    } finally {
      await portal.end();
      await su.unsafe(`drop role if exists wave2_portal`);
    }
    const console_ = postgres(at(superuser.href), { max: 1, onnotice: () => {} });
    await console_.unsafe(`set role "${coreRole}"`);
    try {
      await console_`update relay_nodes set enabled = false where name = 'two'`;
      await expect(console_`delete from relay_nodes`).rejects.toMatchObject({ code: "42501" });
    } finally {
      await console_.end();
      await su.unsafe(`drop role if exists move_relay_node`);
    }
  });
});
