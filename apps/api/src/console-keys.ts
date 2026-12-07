import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { Sql } from "./db.js";
import { isConsoleSealed, openSecret, sealSecret } from "./org-audit.js";

/*
 * The sealed columns the console manages (the portal's ADR 0442, wave 2c ADR 0464): every value the console
 * seals with its own key (CONSOLE_KMS_KEY) or opens. Here is what keeps them in order:
 *
 *   check    a dry run, for any console: it writes nothing, only counts per column the values it opens with its
 *            key, the ones sealed with another (the portal's master key, from before ADR 0442) and the ones
 *            that carry its prefix but don't open (a wrong key). It runs after every migration.
 *   rekey    moves the values sealed with the portal's master key to the console's key; `back` the other
 *            way, for a rollback to a release that doesn't know the console's key. Both need the master key,
 *            which the console never holds: it is given for one run, from a file (console-keys-cli.ts).
 *
 * Both are idempotent, replace a value only where it still holds what was read, and never remove a key.
 */

/** A column of sealed values: bytea, or base64 in text. */
export interface ConsoleColumn {
  table: string;
  column: string;
  encoding: "bytea" | "base64";
  /** Only these rows: the platform's own (an organisation's are sealed with its own data key). */
  platformRowsOnly?: boolean;
  /** Only the table of this schema (where a table of the same name is the portal's: the platform's AI, ADR 0467). */
  schema?: string;
}

/** Every column the console seals or opens: the same list as the portal's, which seals them for older rows. */
export const CONSOLE_COLUMNS: ConsoleColumn[] = [
  // The platform's AI and knowledge providers are the console's own tables (the portal's ADR 0467); the platform's old rows
  // in the portal's tables of the same names went with the portal's migration 0508.
  { schema: "platform", table: "ai_connections", column: "api_key", encoding: "base64" },
  { schema: "platform", table: "knowledge_providers", column: "secret", encoding: "base64" },
  { table: "search_connections", column: "api_key", encoding: "base64", platformRowsOnly: true },
  { table: "commons_api_sources", column: "api_key", encoding: "bytea" },
  { table: "platform_stripe", column: "secret_key", encoding: "bytea" },
  { table: "platform_stripe", column: "webhook_secret", encoding: "bytea" },
  { table: "platform_stripe", column: "connect_webhook_secret", encoding: "bytea" },
  { table: "platform_mollie", column: "api_key", encoding: "bytea" },
  { table: "platform_mollie", column: "client_secret", encoding: "bytea" },
  { table: "platform_adyen", column: "checkout_key", encoding: "bytea" },
  { table: "platform_adyen", column: "platform_key", encoding: "bytea" },
  { table: "platform_adyen", column: "lem_key", encoding: "bytea" },
  { table: "platform_adyen", column: "hmac_key", encoding: "bytea" },
  { table: "platform_adyen", column: "platform_hmac_key", encoding: "bytea" },
  { table: "platform_mangopay", column: "api_key", encoding: "bytea" },
  { table: "platform_viva", column: "api_key", encoding: "bytea" },
  { table: "platform_viva", column: "client_secret", encoding: "bytea" },
  { table: "platform_viva", column: "isv_client_secret", encoding: "bytea" },
  { table: "platform_viva", column: "reseller_key", encoding: "bytea" },
  { table: "platform_deepl", column: "api_key", encoding: "bytea" },
  // The RTC targets' secrets (ADR 0010, part 2): LiveKit's API secret, the TURN server's, an ICE entry's credential.
  { schema: "platform", table: "rtc_targets", column: "secret", encoding: "bytea" },
  { table: "platform_proxies", column: "proxy_url", encoding: "bytea" },
  { table: "platform_slack", column: "client_secret", encoding: "bytea" },
  { table: "platform_slack", column: "signing_secret", encoding: "bytea" },
  { table: "platform_oauth_apps", column: "client_secret", encoding: "bytea" },
  { table: "platform_content_credentials_settings", column: "okms_client_key", encoding: "bytea" },
  { table: "platform_content_credentials_settings", column: "tsa_header", encoding: "bytea" },
  { table: "platform_conversations", column: "subject", encoding: "bytea" },
  { table: "platform_announcements", column: "subject", encoding: "bytea" },
  { table: "platform_messages", column: "body", encoding: "bytea" },
];

/**
 * Columns of bytea (or sealed text) in the operator's tables that are NOT the console's secrets, with the
 * reason: the key test (test/console-keys.test.ts) fails for a sealed column that is in neither list.
 */
export const NOT_CONSOLE_SEALED: Record<string, string> = {
  "companion_catalog_keys.private_key":
    "the learning app's catalogue signing key: sealed with the portal's master key, opened only by the portal",
  "platform_content_credentials_samples.data": "a signed sample file, public",
  "platform_mascot_files.bytes": "a picture of the mascot, public",
  "rtc_targets.api_key": "a LiveKit key's name, the issuer of its tokens (its secret is rtc_targets.secret)",
};

export interface SealedReport {
  /** Per `table.column`: values the console's key opens, values with another seal, values with its prefix that don't open. */
  columns: Record<string, { ok: number; other: number; broken: number }>;
  /** Columns whose table isn't there yet (a portal that doesn't have it, or a console installed alone before it). */
  missing: string[];
}

export interface RekeyResult {
  moved: Record<string, number>;
  unreadable: Record<string, number>;
  /** Values to move in a column this role may not write: left as they are. */
  unwritable: Record<string, number>;
}

const name = (c: ConsoleColumn) => `${c.schema ? `${c.schema}.` : ""}${c.table}.${c.column}`;

/**
 * Where the column is: the first schema of the search path that has the table (the console's own `platform`, or
 * the portal's `public` until the move), and whether this role may update it. Read from the catalog.
 */
async function locate(sql: Sql, c: ConsoleColumn): Promise<{ schema: string; writable: boolean } | null> {
  const [r] = await sql<{ schema: string; writable: boolean }[]>`
    select n.nspname as schema, has_column_privilege(cl.oid, a.attnum, 'update') as writable
    from pg_class cl join pg_namespace n on n.oid = cl.relnamespace
    join pg_attribute a on a.attrelid = cl.oid and a.attname = ${c.column} and a.attnum > 0 and not a.attisdropped
    where cl.relname = ${c.table} and cl.relkind in ('r', 'p') and ${c.schema ? sql`n.nspname = ${c.schema}` : sql`n.nspname = any (current_schemas(false))`}
    order by array_position(current_schemas(false), n.nspname) limit 1`;
  return r ?? null;
}

async function valuesOf(sql: Sql, c: ConsoleColumn, schema: string): Promise<(Buffer | string)[]> {
  const where = c.platformRowsOnly ? sql`and tenant_id is null` : sql``;
  const rows = await sql<
    { v: Buffer | string }[]
  >`select distinct ${sql(c.column)} as v from ${sql(`${schema}.${c.table}`)} where ${sql(c.column)} is not null ${where}`;
  return rows.map((r) => r.v);
}

const bytesOf = (c: ConsoleColumn, v: Buffer | string) =>
  c.encoding === "bytea" ? (v as Buffer) : Buffer.from(v as string, "base64");

/** The dry run: counts only, never a value, and nothing written. */
export async function checkSealed(
  sql: Sql,
  consoleKey: Buffer,
  columns: ConsoleColumn[] = CONSOLE_COLUMNS,
): Promise<SealedReport> {
  const report: SealedReport = { columns: {}, missing: [] };
  for (const c of columns) {
    const at = await locate(sql, c);
    if (!at) {
      report.missing.push(name(c));
      continue;
    }
    const counts = { ok: 0, other: 0, broken: 0 };
    for (const v of await valuesOf(sql, c, at.schema)) {
      const sealed = bytesOf(c, v);
      if (!isConsoleSealed(sealed)) counts.other++;
      else
        try {
          openSecret(consoleKey, sealed);
          counts.ok++;
        } catch {
          counts.broken++;
        }
    }
    if (counts.ok || counts.other || counts.broken) report.columns[name(c)] = counts;
  }
  return report;
}

/** One line for the log (counts only). */
export function describeCheck(r: SealedReport): string {
  const sum = (k: "ok" | "other" | "broken") => Object.values(r.columns).reduce((n, c) => n + c[k], 0);
  const list = (k: "other" | "broken") =>
    Object.entries(r.columns)
      .filter(([, c]) => c[k])
      .map(([n, c]) => `${n} ${c[k]}`)
      .join(", ");
  const parts = [`${sum("ok")} values open with the console's key`];
  if (sum("other"))
    parts.push(
      `${sum("other")} sealed with another key (the portal's master key: console-keys-cli rekey): ${list("other")}`,
    );
  if (sum("broken"))
    parts.push(
      `!! ${sum("broken")} carry the console's prefix but do not open (a wrong CONSOLE_KMS_KEY?): ${list("broken")}`,
    );
  return `sealed columns: ${parts.join("; ")}`;
}

/** AES-256-GCM as the portal seals with its master key: iv(12) | tag(16) | ciphertext, AAD "secret". */
function openMaster(key: Buffer, sealed: Buffer): Buffer {
  const decipher = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, 12), { authTagLength: 16 });
  decipher.setAAD(Buffer.from("secret"));
  decipher.setAuthTag(sealed.subarray(12, 28));
  return Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]);
}
function sealMaster(key: Buffer, plaintext: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from("secret"));
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

/** One value in the other direction: the new bytes, null when it is as wanted already, "unreadable" when no key opens it. */
function moveSealed(
  sealed: Buffer,
  keys: { masterKey: Buffer; consoleKey: Buffer },
  direction: "rekey" | "back",
): Buffer | null | "unreadable" {
  if (direction === "rekey" ? isConsoleSealed(sealed) : !isConsoleSealed(sealed)) return null;
  try {
    return direction === "rekey"
      ? sealSecret(keys.consoleKey, openMaster(keys.masterKey, sealed).toString("utf8"))
      : sealMaster(keys.masterKey, Buffer.from(openSecret(keys.consoleKey, sealed), "utf8"));
  } catch {
    return "unreadable";
  }
}

/**
 * Moves the console's columns to its key (`rekey`) or back to the master key (`back`). Each value is replaced
 * where it still holds what was read, so one changed meanwhile is left to the next run.
 */
export async function rekeyConsoleSecrets(
  sql: Sql,
  keys: { masterKey: Buffer; consoleKey: Buffer },
  direction: "rekey" | "back",
  columns: ConsoleColumn[] = CONSOLE_COLUMNS,
): Promise<RekeyResult> {
  if (keys.masterKey.equals(keys.consoleKey)) throw new Error("the console's key must differ from the master key");
  const result: RekeyResult = { moved: {}, unreadable: {}, unwritable: {} };
  for (const c of columns) {
    const at = await locate(sql, c);
    if (!at) continue;
    const table = sql(`${at.schema}.${c.table}`);
    const where = c.platformRowsOnly ? sql`and tenant_id is null` : sql``;
    const n = { moved: 0, unreadable: 0, unwritable: 0 };
    for (const v of await valuesOf(sql, c, at.schema)) {
      const next = moveSealed(bytesOf(c, v), keys, direction);
      if (next === "unreadable") n.unreadable++;
      else if (next && !at.writable) n.unwritable++;
      else if (next) {
        const value = c.encoding === "bytea" ? next : next.toString("base64");
        n.moved += (
          await sql`update ${table} set ${sql(c.column)} = ${value} where ${sql(c.column)} = ${v} ${where}`
        ).count;
      }
    }
    for (const k of ["moved", "unreadable", "unwritable"] as const) if (n[k]) result[k][name(c)] = n[k];
  }
  return result;
}

/** One line for the log: counts only. */
export function describeRekey(direction: "rekey" | "back", r: RekeyResult): string {
  const list = (o: Record<string, number>) =>
    Object.entries(o)
      .map(([k, n]) => `${k} ${n}`)
      .join(", ");
  return `console keys (${direction}): moved ${list(r.moved) || "nothing"}${
    list(r.unreadable) ? `; not opened (left as they are): ${list(r.unreadable)}` : ""
  }${list(r.unwritable) ? `; not writable by this role (left as they are): ${list(r.unwritable)}` : ""}`;
}
