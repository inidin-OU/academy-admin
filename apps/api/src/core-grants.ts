/**
 * The rights of the console's core role (academy_admin_core) on the portal's tables, from the console's
 * own code: a table the console names
 * gets SELECT, one it inserts into, updates (also `on conflict do update`, `for update`) or deletes from
 * gets those rights, and what the portal's triggers on those tables (and the functions they and the
 * console call) do with the same role's rights is added. Every other table of the portal: nothing.
 *
 * deploy/database-role.sql carries the list between its `core-grants` markers; test/core-grants.test.ts
 * fails when the code and the list part. After a change to what the console reads or writes:
 *   pnpm --filter @academy-admin/api core-grants
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { PLATFORM_BEGIN, PLATFORM_END, platformBlock, SPLIT } from "./core-grants-platform.js";
import { withoutComments } from "./core-grants-comments.js";

export { withoutComments } from "./core-grants-comments.js";

/** A right on a table, as GRANT names it. */
export type Right = "select" | "insert" | "update" | "delete";
const ORDER: Right[] = ["select", "insert", "update", "delete"];

/**
 * Never granted, whatever the code names: people's and organisations' key material and the factors
 * of a sign-in. A scan that finds them fails the test, so using them is a decision, not a side effect.
 */
export const NEVER = new Set(["person_keys", "recovery_codes", "passkeys", "companion_memories", "tenant_keys"]);

/**
 * Names the console's code mentions that are no table of the portal's any more: the portal's migration 0500 (ADR 0465)
 * drops the server status' old table `server_history` (the console's own is `admin.server_history`; its MCP tool is
 * named so too, which the scan took for the old table). Nothing is granted on them.
 */
export const DROPPED = new Set(["server_history"]);

// The tables in `platform` and their block: core-grants-platform.ts.
export {
  PLATFORM,
  PLATFORM_BEGIN,
  PLATFORM_END,
  PLATFORM_UPDATE_COLUMNS,
  platformBlock,
  SPLIT,
} from "./core-grants-platform.js";

/**
 * Evidence the platform keeps: the console reads and adds, it never changes or removes an entry
 * (restore checks, erasures, the platform's and the organisations' audit trails, signing logs).
 */
export const APPEND_ONLY = new Set([
  "restore_checks",
  "erasure_log",
  "content_credentials_log",
  "platform_audit_log",
  "audit_log",
  "person_key_audit",
]);

/**
 * Read only, whatever the code does. `tenant_keys` (an organisation's wrapped data key) went to NEVER with the
 * portal's ADR 0442; the console reads the sellers' copy for it instead. The scanner's alerts and the services' state are
 * written only by the alarm (alarms, ADR 0008), which runs as the console's owner role and names them as
 * `platform.<table>`; the core role, which the server status page reads them with, gets no more than SELECT.
 */
export const READ_ONLY = new Set<string>(["server_alerts", "service_state"]);

/**
 * Tables with row-level security where the console writes only the platform's own rows
 * (`tenant_id is null`): its policies let it insert, change and remove nothing of an organisation's
 * (portal ADR 0442). Reading stays the platform's view of every organisation.
 */
export const PLATFORM_ROWS = new Set<string>([]);

/**
 * Tables with row-level security where the console writes only in the platform's own academy (the
 * draft courses it makes from topic kits, kits-store.ts): no organisation's course, module or lesson.
 */
export const PLATFORM_ACADEMY = new Set(["courses", "course_modules", "learning_objects"]);

/**
 * Rows the console reads at all, where narrower than every organisation's: the support tickets of the
 * platform's queue (an organisation's own queue is its members' with their administrators). The
 * portal turns row-level security on for these (its migration 0486).
 */
const PLATFORM_QUEUE = "queue = 'platform'";
const OF_PLATFORM_TICKET =
  "exists (select 1 from public.support_tickets st where st.id = ticket_id and st.queue = 'platform')";
/** The rows of these tables the core role reads: a policy condition per table. */
export const READ_ROWS: Record<string, string> = {
  support_tickets: PLATFORM_QUEUE,
  support_ticket_messages: OF_PLATFORM_TICKET,
  support_ticket_events: OF_PLATFORM_TICKET,
  support_ticket_files: OF_PLATFORM_TICKET,
};

/** The condition of the console's read policy on a table: every organisation's rows unless READ_ROWS narrows it. */
export function readCondition(table: string): string {
  return READ_ROWS[table] ?? "true";
}

/** The condition of the console's write policies on a table: never wider than what it reads. */
export function writeCondition(table: string): string {
  if (PLATFORM_ROWS.has(table)) return "tenant_id is null";
  if (PLATFORM_ACADEMY.has(table)) return "tenant_id in (select pa.tenant_id from public.personal_academies pa)";
  return readCondition(table);
}

/**
 * Columns of a table the console never reads: secrets of a sign-in (the rest of the row it reads).
 * Whether a password is set it asks the portal's console_account_has_password (portal ADR 0442).
 */
export const HIDDEN_COLUMNS: Record<string, string[]> = { accounts: ["totp_secret", "password_hash"] };

/**
 * Tables whose rows hold people's content, of which the console reads only these columns (portal ADR
 * 0442): names, states, times and sizes for operations, never code, files, texts or answers. A column
 * the portal adds later stays closed.
 */
export const ONLY_COLUMNS: Record<string, string[]> = {
  // A play-through's project by its title (lab.ts); the reference projects' owner, language, environment
  // and dates (lab-references.ts, the portal's ADR 0450). Its files stay closed.
  lab_projects: [
    "id",
    "tenant_id",
    "title",
    "account_id",
    "language",
    "environment_version_id",
    "updated_at",
    "trashed_at",
  ],
  // A reported post of the platform's areas, to decide it (community.ts, the portal's ADR 0450); its files stay closed.
  community_posts: ["id", "topic_id", "author_id", "body", "hidden", "deleted_at"],
  community_topics: ["id", "area_id", "title"],
  // Running sessions, start waits and hours on the nodes (lab.ts, watch.ts, maintenance.ts).
  lab_sessions: ["id", "tenant_id", "node_id", "status", "started_at", "ready_at", "stopped_at"],
  // Failed runs per organisation (watch.ts); code, input and results stay closed.
  lab_runs: ["id", "tenant_id", "status", "created_at"],
  // Documents held back and the bytes stored per organisation (operations.ts).
  knowledge_documents: ["id", "tenant_id", "status", "stored_bytes"],
  // Whether an organisation's own review model is ready, before its protection mode is approved
  // (knowledge-protection.ts); its address, key and certificate stay closed.
  knowledge_review_connections: ["tenant_id", "state"],
  // Which sign-in providers an account has connected (people.ts).
  user_identities: ["account_id", "provider"],
  // The relay's sessions per node (live-relay.ts): provider, mode, organisation, times and how they ended; who, the
  // ticket and the provider's sealed session secret stay closed.
  relay_sessions: "id node_id tenant_id provider mode created_at connected_at ended_at seconds end_reason".split(" "),
};

/**
 * The portal's functions with their owner's rights that the console calls instead of reading people's
 * activity, files and projects (its migration 0486, ADR 0442): figures only. EXECUTE goes to the core
 * role alone; the portal took it from PUBLIC.
 */
export const FUNCTIONS = [
  "console_active_learners(uuid[], timestamptz, timestamptz)",
  "console_media_bytes(uuid[])",
  "console_learning_totals()",
  "console_learning_weeks()",
  "console_lab_old_own_projects()",
  "console_account_has_password(uuid)",
  // Whether a platform account has a second step before it is appointed to a role (the portal's ADR 0450).
  "console_account_has_second_step(uuid)",
  "console_course_orders()",
  "console_live_sessions()",
  // Organisations' sign-ups waiting for their email, without token, hashes or beta code (the portal's ADR 0453).
  "console_organisation_signups()",
];

/**
 * Tables the console reads only through those functions, never granted even where its code names one
 * (a label such as the accounting archive's sources): people's activity, answers, progress and files,
 * old lab states, personal course orders and live sessions (mentoring ones are their members' only).
 */
export const VIA_FUNCTIONS = new Set([
  "assignment_submissions",
  "quiz_attempts",
  "xapi_statements",
  "lo_progress",
  "scorm_attempts",
  "package_registrations",
  "live_attendance_events",
  "course_enrollments",
  "course_files",
  "diagram_files",
  "live_session_files",
  "mentoring_files",
  "scorm_packages",
  "learning_packages",
  "creative_spaces",
  "creative_artifacts",
  "creative_assets",
  "lab_project_states",
  "course_orders",
  "live_sessions",
  "organisation_signups",
]);

interface Schema {
  relations: Set<string>;
  /** table → triggers: events and the function they run. */
  triggers: Map<string, { events: Right[]; fn: string }[]>;
  /** function → body and whether it runs with its owner's rights. */
  functions: Map<string, { body: string; definer: boolean }>;
}

/** The portal's relations, triggers and functions, read from its schema dump. */
export function readSchema(text: string): Schema {
  // As checked out on any system: line ends as LF.
  text = text.replace(/\r\n/g, "\n");
  const relations = new Set<string>();
  for (const m of text.matchAll(/^CREATE (?:TABLE|VIEW|MATERIALIZED VIEW) public\.(\w+)/gm)) relations.add(m[1]!);
  // The portal's newer tables and views as the tests lay them over (test/portal-*.sql: lower case, no schema).
  for (const m of text.matchAll(/^create table (?:if not exists )?(?:public\.)?([a-z_0-9]+) \(/gm))
    relations.add(m[1]!);
  for (const m of text.matchAll(/^create (?:or replace )?view (?:public\.)?([a-z_0-9]+) as\b/gm)) relations.add(m[1]!);
  // The console's own tables in `platform` that no portal ever had (its migrations, e.g. 0032 lab_images).
  for (const m of text.matchAll(/^create table (?:if not exists )?platform\.([a-z_0-9]+) \(/gm)) relations.add(m[1]!);
  const functions = new Map<string, { body: string; definer: boolean }>();
  for (const block of text.split(/\n--\n-- Name: /)) {
    const m = /^CREATE FUNCTION public\.(\w+)\(/m.exec(block);
    if (!m) continue;
    const head = block.slice(m.index, block.indexOf(" AS ", m.index) + 1 || undefined);
    functions.set(m[1]!, { body: block.slice(m.index), definer: /SECURITY DEFINER/.test(head) });
  }
  const triggers = new Map<string, { events: Right[]; fn: string }[]>();
  for (const m of text.matchAll(
    /^CREATE TRIGGER \w+ (?:BEFORE|AFTER|INSTEAD OF) (.+?) ON public\.(\w+) .*EXECUTE FUNCTION public\.(\w+)\(/gm,
  )) {
    const events = (["insert", "update", "delete"] as const).filter((e) => new RegExp(`\\b${e}\\b`, "i").test(m[1]!));
    const list = triggers.get(m[2]!) ?? [];
    list.push({ events: [...events], fn: m[3]! });
    triggers.set(m[2]!, list);
  }
  return { relations, triggers, functions };
}

/** Relations a statement reads: after `from` or `join` (also `using`, `exists (select … from`). */
const READS = /\b(?:from|join|using)\s+(?:only\s+|lateral\s+)?(?:(?:public|platform)\.)?(\w+)/gi;

/** What one piece of SQL or code does with the portal's relations. */
function rightsIn(
  text: string,
  schema: Schema,
  add: (table: string, right: Right) => void,
  calls: (fn: string) => void,
) {
  const known = (t: string) => schema.relations.has(t.toLowerCase());
  const each = (re: RegExp, right: Right, within = text) => {
    for (const m of within.matchAll(re)) if (known(m[1]!)) add(m[1]!.toLowerCase(), right);
  };
  each(READS, "select");
  // A table named in a string, for `sql(table)`: only names no English word has (with an underscore).
  each(/["'](\w+_\w+)["']/g, "select");
  each(/\binsert\s+into\s+(?:(?:public|platform)\.)?(\w+)/gi, "insert");
  each(/\bupdate\s+(?:only\s+)?(?:(?:public|platform)\.)?(\w+)(?:\s+(?:as\s+)?\w+)?\s+set\b/gi, "update");
  each(/\bdelete\s+from\s+(?:only\s+)?(?:(?:public|platform)\.)?(\w+)/gi, "delete");
  // What an insert gives back or checks on a conflict is read, and `do update` updates it.
  each(/\binsert\s+into\s+(?:(?:public|platform)\.)?(\w+)/gi, "select");
  for (const m of text.matchAll(/\bdo\s+update\b/gi)) {
    const before = [...text.slice(0, m.index).matchAll(/\binsert\s+into\s+(?:(?:public|platform)\.)?(\w+)/gi)].pop();
    if (before && known(before[1]!)) add(before[1]!.toLowerCase(), "update");
  }
  // A row lock needs UPDATE on the tables the statement reads (back to its start, or the template before).
  for (const m of text.matchAll(/\bfor\s+(?:no\s+key\s+)?(?:update|share)\b(?!\s+set)/gi)) {
    const start = Math.max(text.lastIndexOf("`", m.index - 1), text.lastIndexOf(";", m.index - 1), 0);
    let window = text.slice(start, m.index);
    if (![...window.matchAll(READS)].some((r) => known(r[1]!)))
      window = text.slice(Math.max(text.lastIndexOf("`", start - 1), 0), m.index);
    each(READS, "update", window);
  }
  for (const fn of schema.functions.keys())
    if (new RegExp(`(?<![\\w.])(?:public\\.)?${fn}\\s*\\(`, "i").test(text)) calls(fn);
}

/** The rights the console's code needs, table by table, triggers and called functions included. */
export function grantsOf(sources: string[], schemaText: string): Map<string, Set<Right>> {
  const schema = readSchema(schemaText);
  const out = new Map<string, Set<Right>>();
  const seenFns = new Set<string>();
  const pendingFns: string[] = [];
  const add = (t: string, r: Right) => {
    const set = out.get(t) ?? new Set<Right>();
    if (set.has(r)) return;
    set.add(r);
    out.set(t, set);
    // What the portal's triggers then do runs with this role's rights.
    if (r !== "select") for (const tr of schema.triggers.get(t) ?? []) if (tr.events.includes(r)) call(tr.fn);
  };
  const call = (fn: string) => {
    if (seenFns.has(fn)) return;
    seenFns.add(fn);
    pendingFns.push(fn);
  };
  for (const s of sources) rightsIn(withoutComments(s), schema, add, call);
  while (pendingFns.length) {
    const fn = schema.functions.get(pendingFns.shift()!);
    if (!fn || fn.definer) continue;
    rightsIn(fn.body.replace(/--[^\n]*/g, ""), schema, add, call);
  }
  return out;
}

/** The DO block's rows: (relation, rights), in name order, with the rules above applied. */
export function grantRows(grants: Map<string, Set<Right>>): { table: string; rights: Right[] }[] {
  const rows: { table: string; rights: Right[] }[] = [];
  for (const table of [...grants.keys()].sort()) {
    if (NEVER.has(table) || VIA_FUNCTIONS.has(table) || DROPPED.has(table)) continue;
    // An update or delete with a condition reads the table too.
    let rights = ORDER.filter((r) => r === "select" || grants.get(table)!.has(r));
    if (APPEND_ONLY.has(table)) rights = rights.filter((r) => r === "select" || r === "insert");
    if (READ_ONLY.has(table)) rights = ["select"];
    rows.push({ table, rights });
  }
  return rows;
}

/** The marker lines around the generated list in deploy/database-role.sql. */
export const BEGIN = "-- core-grants: begin";
/** The marker line that ends the generated list. */
export const END = "-- core-grants: end";

/** The block deploy/database-role.sql carries between its markers. */
export function grantBlock(rows: { table: string; rights: Right[] }[]): string {
  const values = rows
    .filter((r) => !SPLIT.has(r.table))
    .map((r) => {
      const quote = (cond: string) => `'${cond.replace(/'/g, "''")}'`;
      const list = (cols: string[] | undefined) =>
        cols ? `array[${cols.map((c) => `'${c}'`).join(", ")}]` : "null::text[]";
      return `    ('${r.table}', '${r.rights.join(",")}', ${list(HIDDEN_COLUMNS[r.table])}, ${quote(readCondition(r.table))}, ${quote(writeCondition(r.table))}, ${list(ONLY_COLUMNS[r.table])})`;
    })
    .join(",\n");
  return `${BEGIN} (made by \`pnpm --filter @academy-admin/api core-grants\` from the console's code,
-- apps/api/src/core-grants.ts; test/core-grants.test.ts fails when the two part). Every right of
-- {{core_role}} on the portal's tables goes, then only these come back, in one statement: a table the
-- console doesn't name stays closed to it, also one the portal makes later (no default privileges).
-- A table that isn't there yet (an older portal) is skipped. Where columns are named (a sign-in's
-- secrets), those stay closed: the rights go to the other columns.
-- {{core_role}} has no BYPASSRLS (portal ADR 0442): on a table with row-level security it sees rows
-- only through its own policies, console_core_<right>, made here for exactly the rights granted
-- (and dropped first, with any of an earlier run): reading every organisation's rows (the
-- platform's view) unless the fourth column narrows it (the platform's support queue), writing only
-- where the fifth says (the platform's own rows, its own academy, its queue). A table with row-level security that isn't named has none: closed, also a new one.
do $$ begin
  if exists (select from pg_roles where rolname = '{{owner}}') then
    execute format('alter default privileges for role %I in schema public revoke all on tables from %I', '{{owner}}', '{{core_role}}');
  end if;
end $$;
do $$
declare
  g record;
  r text;
  cols text;
  p record;
  cond text;
begin
  execute format('revoke all on all tables in schema public from %I', '{{core_role}}');
  for p in select tablename, policyname from pg_policies where schemaname = 'public' and policyname like 'console\\_core\\_%' loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
  for g in select * from (values
${values}
  ) as v(t, rights, hide, read_cond, write_cond, only_cols) loop
    if to_regclass('public.' || g.t) is null then continue; end if;
    if (select relrowsecurity from pg_class where oid = ('public.' || g.t)::regclass) then
      foreach r in array string_to_array(g.rights, ',') loop
        cond := case when r = 'select' then g.read_cond else g.write_cond end;
        execute format('create policy %I on public.%I for %s to %I', 'console_core_' || r, g.t, r, '{{core_role}}')
          || case r when 'insert' then format(' with check (%s)', cond) when 'update' then format(' using (%s) with check (%s)', cond, cond) else format(' using (%s)', cond) end;
      end loop;
    end if;
    if g.hide is null and g.only_cols is null then
      execute format('grant %s on public.%I to %I', replace(g.rights, ',', ', '), g.t, '{{core_role}}');
      continue;
    end if;
    select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into cols from pg_attribute a
    where a.attrelid = ('public.' || g.t)::regclass and a.attnum > 0 and not a.attisdropped
      and (g.hide is null or a.attname <> all (g.hide)) and (g.only_cols is null or a.attname = any (g.only_cols));
    foreach r in array string_to_array(g.rights, ',') loop
      if r in ('select', 'update') then
        execute format('grant %s (%s) on public.%I to %I', r, cols, g.t, '{{core_role}}');
      else
        execute format('grant %s on public.%I to %I', r, g.t, '{{core_role}}');
      end if;
    end loop;
  end loop;
  -- The portal's figures-only functions (its migration 0486): for the core role alone, also where
  -- PUBLIC still had them (a schema restored without its privileges). Without them yet: skipped.
  foreach r in array array[${FUNCTIONS.map((f) => `'${f}'`).join(", ")}] loop
    if to_regprocedure('public.' || r) is not null then
      execute format('revoke all on function public.%s from public', r);
      execute format('grant execute on function public.%s to %I', r, '{{core_role}}');
    end if;
  end loop;
end $$;
${END}`;
}

/** The console's own source files (src/, without this file and core-grants-platform.ts). */
export function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...sourceFiles(p));
    else if (e.name.endsWith(".ts") && !e.name.startsWith("core-grants")) out.push(p);
  }
  return out.sort();
}

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
/** The role file that carries the generated list. */
export const ROLE_FILE = join(ROOT, "deploy/database-role.sql");

/** The file of the grants on the console's own tables in `platform`. */
export const PLATFORM_FILE = join(ROOT, "apps/api/sql/platform-grants.sql");

/** The rows as the code asks for them now. */
function currentRows(): { table: string; rights: Right[] }[] {
  const sources = sourceFiles(join(ROOT, "apps/api/src")).map((f) => readFileSync(f, "utf8"));
  const extra = readdirSync(join(ROOT, "apps/api/test"))
    .filter((f) => /^portal-.*\.sql$/.test(f))
    .sort()
    .map((f) => readFileSync(join(ROOT, "apps/api/test", f), "utf8"));
  // The console's migrations: its own tables in `platform` (lab_images, migration 0032).
  const own = join(ROOT, "apps/api/migrations");
  extra.push(
    ...readdirSync(own)
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .map((f) => readFileSync(join(own, f), "utf8")),
  );
  return grantRows(grantsOf(sources, [readFileSync(join(ROOT, "db/core-schema.sql"), "utf8"), ...extra].join("\n")));
}

/** The block as the code asks for it now. */
export function currentBlock(): string {
  return grantBlock(currentRows());
}

/** The platform block as the code asks for it now. */
export function currentPlatformBlock(): string {
  return platformBlock(currentRows());
}

/** The platform block apps/api/sql/platform-grants.sql carries now. */
export function writtenPlatformBlock(text = readFileSync(PLATFORM_FILE, "utf8")): string | null {
  const a = text.indexOf(PLATFORM_BEGIN);
  const b = text.indexOf(PLATFORM_END);
  return a < 0 || b < 0 ? null : text.slice(a, b + PLATFORM_END.length);
}

/** The block deploy/database-role.sql carries now. */
export function writtenBlock(text = readFileSync(ROLE_FILE, "utf8")): string | null {
  const a = text.indexOf(BEGIN);
  const b = text.indexOf(END);
  return a < 0 || b < 0 ? null : text.slice(a, b + END.length);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const text = readFileSync(ROLE_FILE, "utf8").replace(/\r\n/g, "\n");
  const old = writtenBlock(text);
  if (!old) throw new Error(`${ROLE_FILE} has no ${BEGIN} … ${END} block`);
  writeFileSync(
    ROLE_FILE,
    text.replace(old, () => currentBlock()),
  );
  console.log(`written ${ROLE_FILE}`);
  const platform = readFileSync(PLATFORM_FILE, "utf8").replace(/\r\n/g, "\n");
  const oldPlatform = writtenPlatformBlock(platform);
  if (!oldPlatform) throw new Error(`${PLATFORM_FILE} has no ${PLATFORM_BEGIN} … ${PLATFORM_END} block`);
  writeFileSync(
    PLATFORM_FILE,
    platform.replace(oldPlatform, () => currentPlatformBlock()),
  );
  console.log(`written ${PLATFORM_FILE}`);
}
