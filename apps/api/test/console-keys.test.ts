// Covers the dry run and “rekey and back”.
import { createCipheriv, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import {
  CONSOLE_COLUMNS,
  NOT_CONSOLE_SEALED,
  checkSealed,
  describeCheck,
  rekeyConsoleSecrets,
} from "../src/console-keys.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { isConsoleSealed, openSecret, sealSecret } from "../src/org-audit.js";
import { connect } from "./db.js";

/**
 * The sealed columns the console manages (the portal's ADR 0442, ADR 0464): the dry run that only counts, rekey
 * and back with the master key given for one run, every sealed column of the operator's tables in the list, and
 * a message sealed by the portal's code opening here.
 */
const config = { ...loadConfig(), logLevel: "silent" as const };
const consoleKey = Buffer.alloc(32, 9);
const masterKey = Buffer.alloc(32, 5);
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
/** A table of its own in platform, so no other test file's rows count here. */
const probe = `ck_probe_${randomBytes(4).toString("hex")}`;
const columns = [{ table: probe, column: "v", encoding: "bytea" as const }];
const put = (name: string, v: Buffer) => sql`insert into ${sql(`platform.${probe}`)} (name, v) values (${name}, ${v})`;

/** The portal's seal with its master key: iv(12) | tag(16) | ciphertext, AAD "secret". */
function masterSeal(plain: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", masterKey, iv);
  cipher.setAAD(Buffer.from("secret"));
  const body = Buffer.concat([cipher.update(Buffer.from(plain, "utf8")), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  const core = decodeURIComponent(new URL(process.env.CORE_DATABASE_URL!).username);
  await sql.unsafe(
    `create table platform.${probe} (name text primary key, v bytea); grant select, update on platform.${probe} to "${core}"`,
  );
});
afterAll(async () => {
  await sql.unsafe(`drop table platform.${probe}`);
  await end();
});

describe("the dry run", () => {
  it("counts what opens, what is sealed with another key and what doesn't open, and writes nothing", async () => {
    const broken = Buffer.concat([Buffer.from("CK1"), randomBytes(60)]);
    await put("own", sealSecret(consoleKey, "deepl-key"));
    await put("old", masterSeal("http://u:p@old:1"));
    await put("wrong", broken);
    const before = await sql`select name, v from ${sql(`platform.${probe}`)} order by name`;
    const report = await checkSealed(db.core, consoleKey, columns);
    expect(report.columns[`${probe}.v`]).toEqual({ ok: 1, other: 1, broken: 1 });
    const line = describeCheck(report);
    expect(line).toContain("sealed with another key");
    expect(line).toContain(`${probe}.v 1`);
    expect(line).toContain("do not open");
    // Nothing of a value in the line, and nothing written.
    expect(line).not.toContain("deepl-key");
    expect(await sql`select name, v from ${sql(`platform.${probe}`)} order by name`).toEqual(before);
  });
});

describe("rekey and back", () => {
  it("moves a value sealed with the master key to the console's key and back, idempotent, no key touched", async () => {
    const keys = { masterKey, consoleKey };
    const first = await rekeyConsoleSecrets(db.core, keys, "rekey", columns);
    expect(first.moved[`${probe}.v`]).toBe(1);
    // One that carries the console's prefix is not moved forward, whether or not it opens (the check counts it).
    expect(first.unreadable).toEqual({});
    const [old] = await sql<{ v: Buffer }[]>`select v from ${sql(`platform.${probe}`)} where name = 'old'`;
    expect(isConsoleSealed(old!.v)).toBe(true);
    expect(openSecret(consoleKey, old!.v)).toBe("http://u:p@old:1");
    const again = await rekeyConsoleSecrets(db.core, keys, "rekey", columns);
    expect(again.moved).toEqual({});
    const back = await rekeyConsoleSecrets(db.core, keys, "back", columns);
    expect(back.moved[`${probe}.v`]).toBe(2);
    // Going back, that one is tried and doesn't open: it stays as it is, counted.
    expect(back.unreadable[`${probe}.v`]).toBe(1);
    const [mastered] = await sql<{ v: Buffer }[]>`select v from ${sql(`platform.${probe}`)} where name = 'old'`;
    expect(isConsoleSealed(mastered!.v)).toBe(false);
    expect((await checkSealed(db.core, consoleKey, columns)).columns[`${probe}.v`]).toEqual({
      ok: 0,
      other: 2,
      broken: 1,
    });
    // Forward again: the way back was a way, and the way forward still works.
    await rekeyConsoleSecrets(db.core, keys, "rekey", columns);
    expect((await checkSealed(db.core, consoleKey, columns)).columns[`${probe}.v`]).toEqual({
      ok: 2,
      other: 0,
      broken: 1,
    });
  });

  it("refuses the same key twice", async () => {
    await expect(rekeyConsoleSecrets(db.core, { masterKey: consoleKey, consoleKey }, "rekey")).rejects.toThrow(
      /differ/,
    );
  });
});

describe("a column that names its schema", () => {
  it("is looked for in that schema only (the platform's AI is a table of the same name as the portal's, ADR 0467)", async () => {
    const there = await checkSealed(db.core, consoleKey, [
      { schema: "platform", table: probe, column: "v", encoding: "bytea" },
    ]);
    expect(Object.keys(there.columns)).toEqual([`platform.${probe}.v`]);
    const elsewhere = await checkSealed(db.core, consoleKey, [
      { schema: "public", table: probe, column: "v", encoding: "bytea" },
    ]);
    expect(elsewhere.missing).toEqual([`public.${probe}.v`]);
    expect(elsewhere.columns).toEqual({});
    // The lists carry the platform's base64 text columns of the AI in the console's schema, and no longer the portal's tables of the same names.
    const names = CONSOLE_COLUMNS.map((c) => `${c.schema ?? ""}:${c.table}.${c.column}`);
    for (const n of ["platform:ai_connections.api_key", "platform:knowledge_providers.secret"])
      expect(names, n).toContain(n);
    expect(names.filter((n) => n.startsWith("public:"))).toEqual([]);
  });
});

describe("the columns", () => {
  it("names every sealed column of the operator's tables that moved here, or says why not", async () => {
    // Wave 2a and 2b's tables (the portal's ADRs 0459, 0463) and what holds a secret of the console's before them.
    const tables = [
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
      "platform_vouchers",
      "platform_voucher_redemptions",
      "restore_checks",
      "server_alerts",
      "platform_content_credentials_settings",
      // The platform's AI (ADR 0467): the console's table and the portal's of the same name, both named in the list.
      "ai_connections",
      // The RTC targets (ADR 0010, part 2): their secret.
      "rtc_targets",
    ];
    const found = await sql<{ table: string; column: string }[]>`
      select table_name as table, column_name as column from information_schema.columns
      where table_schema = any (current_schemas(false)) and table_name = any (${tables}) and (data_type = 'bytea' or column_name = 'api_key')`;
    expect(found.length).toBeGreaterThan(20);
    const listed = new Set(CONSOLE_COLUMNS.map((c) => `${c.table}.${c.column}`));
    for (const c of found) {
      const id = `${c.table}.${c.column}`;
      expect(
        listed.has(id) || id in NOT_CONSOLE_SEALED,
        `${id}: name it in CONSOLE_COLUMNS, or say why not in NOT_CONSOLE_SEALED`,
      ).toBe(true);
    }
    // And the other way round: nothing listed for these tables that they no longer have.
    const there = new Set(found.map((c) => `${c.table}.${c.column}`));
    for (const c of CONSOLE_COLUMNS.filter((x) => tables.includes(x.table)))
      expect(there.has(`${c.table}.${c.column}`), `${c.table}.${c.column}`).toBe(true);
  });
});

describe("the portal and the console seal alike", () => {
  // A message body as the portal's code seals it (kms.sealConsoleSecret: CK1 | iv | tag | ciphertext, AAD
  // "console-secret"), made once with a fixed iv; the portal's own test opens the same bytes with its code.
  const vector =
    "434b31010101010101010101010101a54080782707aa02fe012885eae707abfd15e01733a6a61e70627fb48afaf233d3b7a0af97e014b3ccc16cf548b876f2d1f8957652b088a0125d3089";
  it("opens a message sealed by the portal with the console's key (platform_messages.body)", () => {
    expect(openSecret(consoleKey, Buffer.from(vector, "hex"))).toBe("Dear Anna, your order is ready. – the team");
  });
  it("seals what the portal's openConsole opens: same prefix, layout and AAD", () => {
    const sealed = sealSecret(consoleKey, "x");
    expect(sealed.subarray(0, 3).toString()).toBe("CK1");
    expect(sealed.length).toBe(3 + 12 + 16 + 1);
  });
});
