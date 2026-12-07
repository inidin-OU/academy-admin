/**
 * The restore check (ADR 0380): deploy/restore-check.sh run in bash with stand-ins for the database
 * (the API's role and the superuser), the deploy's helpers and the backup service's two commands. It
 * notes the check, restores into a throwaway database, compares, deletes what came back, and saves a
 * result that has counts and yes/no only. The deploy accepts "restore-check" and nothing like it.
 * The console's switch (ADR 0390) picks the backup system or turns the check off; Borg with borgmatic,
 * Borg and restic are stand-ins here too, that note what they were asked.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { shellText } from "./shell-text.js";

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), "utf8").replace(/\r\n/g, "\n");
const script = read("../../../deploy/restore-check.sh");
const update = shellText("deploy/update.sh");
const bash =
  process.platform === "win32" && existsSync("C:/Program Files/Git/bin/bash.exe")
    ? "C:/Program Files/Git/bin/bash.exe"
    : "bash";
// Paths as bash sees them (Git Bash on Windows: /c/…).
const posix = (p: string) => p.replace(/\\/g, "/").replace(/^([A-Za-z]):/, (_m, d: string) => `/${d.toLowerCase()}`);

type Options = {
  dump?: string;
  dbCmd?: string;
  filesCmd?: string;
  mode?: string;
  liveMigration?: string;
  backupTables?: number;
  backupTime?: string;
  /** What the console's switch says: a system, or "off". */
  system?: string;
  trigger?: "manual" | "timer";
  /** The settings file's lines instead of the operator's commands. */
  config?: string[];
  /** Whether the running database has the operator's schema `platform` (false: not moved yet). */
  livePlatform?: boolean;
  /** Schemas the dump didn't bring back (a backup made with `pg_dump -n public` lacks platform and admin). */
  missingInBackup?: string[];
  /** Schemas that came back without a table in them. */
  emptySchemas?: string[];
  /** Tables (schema.table) that came back empty where the running ones have rows. */
  emptyRows?: string[];
};

// Stand-ins for the backup tools: they note their arguments and the variables they got, and bring back
// what they were asked for from the running files (so the comparison passes) and a dump.
const TOOLS: Record<string, string> = {
  borgmatic: String.raw`echo "borgmatic $*" >> "$CALLS"; env | grep -E '^(BORG|RESTIC|SECRET)' | sort >> "$CALLS"
    dest="" paths=()
    while [ $# -gt 0 ]; do case $1 in --destination) dest=$2; shift ;; --path) paths+=("$2"); shift ;; esac; shift; done
    if [ -n "$dest" ]; then for p in "${"$"}{paths[@]}"; do mkdir -p "$dest/$(dirname "$p")"; if [ -f "/$p" ]; then cp "/$p" "$dest/$p"; else printf 'PGDMP fake dump' > "$dest/$p"; fi; done
    else echo '[{"archives": [{"end": "x", "start": "'"$BACKUP_TIME"'"}]}]'; fi`,
  borg: String.raw`echo "borg $*" >> "$CALLS"; env | grep -E '^(BORG|RESTIC|SECRET)' | sort >> "$CALLS"
    case $1 in
      list) echo academy-2026-11-15 ;;
      info) echo '{"archives": [{"end": "x", "start": "'"$BACKUP_TIME"'"}]}' ;;
      extract) shift; if [ "$1" = --stdout ]; then printf 'PGDMP fake dump'; else shift; for p in "$@"; do mkdir -p "$(dirname "$p")"; cp "/$p" "$p"; done; fi ;;
    esac`,
  restic: String.raw`echo "restic $*" >> "$CALLS"; env | grep -E '^(BORG|RESTIC|SECRET)' | sort >> "$CALLS"
    case $1 in
      dump) printf 'PGDMP fake dump' ;;
      snapshots) echo '[{"time": "'"$BACKUP_TIME"'", "tree": "x"}]' ;;
      restore) target="" paths=(); while [ $# -gt 0 ]; do case $1 in --target) target=$2; shift ;; --include) paths+=("$2"); shift ;; esac; shift; done
        for p in "${"$"}{paths[@]}"; do mkdir -p "$target$(dirname "$p")"; cp "$p" "$target$p"; done ;;
    esac`,
};

function run(o: Options = {}) {
  const dir = posix(mkdtempSync(join(tmpdir(), "restore-check-")));
  const native = dir.replace(/^\/([a-z])\//, (_m, d: string) => `${d.toUpperCase()}:/`);
  mkdirSync(`${native}/storage/a`, { recursive: true });
  mkdirSync(`${native}/erasure`, { recursive: true });
  mkdirSync(`${native}/tmp`, { recursive: true });
  const old = new Date(Date.now() - 10 * 86_400_000);
  for (const [name, body] of [
    ["storage/a/one.bin", "one"],
    ["storage/a/two.bin", "two"],
    ["erasure/erasures.jsonl", "{}\n{}\n"],
  ] as const) {
    writeFileSync(`${native}/${name}`, body);
    utimesSync(`${native}/${name}`, old, old);
  }
  if (o.dump !== undefined) writeFileSync(`${native}/given.dump`, o.dump);
  // In single quotes, as docs/backups.md asks: the commands' own variables wait until they run.
  const sq = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
  const config =
    o.config ??
    [
      `RESTORE_DB_CMD=${sq(o.dbCmd ?? (o.dump !== undefined ? `cp ${dir}/given.dump "$RESTORE_DUMP"` : 'printf "PGDMP fake dump" > "$RESTORE_DUMP"'))}`,
      `RESTORE_FILES_CMD=${sq(o.filesCmd ?? 'for p in "$@"; do mkdir -p "$RESTORE_TARGET$(dirname "$p")"; cp "$p" "$RESTORE_TARGET$p"; done')}`,
      ...(o.backupTime ? [`RESTORE_BACKUP_TIME_CMD=${sq(`echo ${o.backupTime}`)}`] : []),
    ].join("\n");
  writeFileSync(`${native}/restore-check.env`, `${Array.isArray(config) ? config.join("\n") : config}\n`);
  mkdirSync(`${native}/bin`);
  // The commands run with nothing in their environment but what the check hands on: the stand-ins know their paths.
  const backupTime = new Date(Date.now() - 3 * 3_600_000).toISOString();
  for (const [tool, body] of Object.entries(TOOLS)) {
    const text = body.replaceAll("$CALLS", `${dir}/calls`).replaceAll("$BACKUP_TIME", backupTime);
    writeFileSync(`${native}/bin/${tool}`, `#!/usr/bin/env bash\n${text}\n`, { mode: 0o755 });
  }
  const live = o.liveMigration ?? "0420_restore_checks.sql";
  const body = [
    // As deploy/update.sh runs it.
    "set -euo pipefail",
    script,
    `log() { printf '== %s\\n' "$*"; }`,
    `fail() { printf '!! %s\\n' "$*"; exit 1; }`,
    `stat() { echo "${o.mode ?? "root 600"}"; }`,
    `setting() { case $1 in DATABASE_URL) echo postgres://academy_portal:x@localhost:5432/academy ;; STORAGE_DIR) echo ${dir}/storage ;; esac; }`,
    `erasure_log_path() { echo ${dir}/erasure/erasures.jsonl; }`,
    `postgres_container() { :; }`,
    `git() { echo 0123456789abcdef0123456789abcdef01234567; }`,
    // The API's role: the running Academy.
    `db_query() { local q=$4; echo "app: $q" >> ${dir}/calls
      case $q in
        *"from platform_settings where key = 'restoreCheck'"*) echo ${o.system ?? "commands"} ;;
        "insert into restore_checks"*) echo 11111111-2222-3333-4444-555555555555 ;;
        *"max(name) from schema_migrations"*) echo ${live} ;;
        *"from pg_tables"*) echo 300 ;;
        *"to_regnamespace('platform')"*) echo ${o.livePlatform === false ? "f" : "t"} ;;
        *"to_regnamespace('admin')"*) echo t ;;
        *"to_regnamespace('site')"*) echo f ;;
        *"case when to_regclass"*) echo 7 ;;
      esac; }`,
    // The superuser: the throwaway database.
    `superuser_psql() { local db=$2 q=\${4:-}; [ -n "$q" ] || q=$(cat); echo "super $db: $q" >> ${dir}/calls
      case $q in
        *"max(name) from public.schema_migrations"*) echo 0420_restore_checks.sql ;;
        *"from pg_tables"*) echo ${o.backupTables ?? 300} ;;
        *"to_regnamespace"*) echo t ;;
        *"case when to_regclass"*) echo 7 ;;
        *"from pg_database"*) echo 0 ;;
      esac; }`,
    // The check's own role: the restore and the reads of the copy.
    `pg_restore() { cat >> ${dir}/restored-input; echo "restored: $* as PGPASSFILE=\${PGPASSFILE:-none}" >> ${dir}/calls; }`,
    `psql() { local q=""; while [ $# -gt 0 ]; do [ "$1" = -c ] && q=$2; shift; done; echo "role: $q" >> ${dir}/calls
      case $q in
        ${(o.missingInBackup ?? []).map((n) => `*"to_regnamespace('${n}')"*) echo f ;;`).join("\n        ")}
        ${(o.emptySchemas ?? []).map((n) => `*"schemaname = '${n}'"*) echo 0 ;;`).join("\n        ")}
        ${(o.emptyRows ?? []).map((n) => `*"to_regclass('${n}')"*) echo 0 ;;`).join("\n        ")}
        *"max(name) from public.schema_migrations"*) echo 0420_restore_checks.sql ;;
        *"from pg_tables"*) echo ${o.backupTables ?? 300} ;;
        *"to_regnamespace"*) echo t ;;
        *"case when to_regclass"*) echo 7 ;;
      esac; }`,
    `env_file=/etc/Academy-api.env; git=git`,
    `ACADEMY_RESTORE_CHECK_CONFIG=${dir}/restore-check.env ACADEMY_RESTORE_CHECK_LOCK=${dir}/lock ACADEMY_RESTORE_CHECK_TMP=${dir}/tmp`,
    // The tools' stand-ins: on the PATH the commands get, writing what they were asked to the calls.
    `PATH=${dir}/bin:$PATH`,
    `restore_check ${o.trigger ?? "manual"}`,
  ].join("\n");
  writeFileSync(`${native}/run.sh`, body);
  const r = spawnSync(bash, [`${native}/run.sh`], { encoding: "utf8", env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
  const calls = existsSync(`${native}/calls`) ? readFileSync(`${native}/calls`, "utf8") : "";
  const saved = calls.split("\n").find((l) => l.startsWith("app: update restore_checks set status")) ?? "";
  const input = existsSync(`${native}/restored-input`) ? readFileSync(`${native}/restored-input`, "utf8") : null;
  return {
    status: r.status,
    out: r.stdout + r.stderr,
    calls,
    saved,
    input,
    leftovers: spawnSync(bash, ["-c", `ls -A ${dir}/tmp`], { encoding: "utf8" }).stdout.trim(),
  };
}

describe("the restore check (the portal's ADR 0380, the console's ADR 0007)", { timeout: 60_000 }, () => {
  it("brings the backup back, compares it, deletes it and saves counts and yes/no only", () => {
    const r = run({ backupTime: new Date(Date.now() - 5 * 3_600_000).toISOString() });
    expect(r.out).toContain("Restore check 11111111-2222-3333-4444-555555555555: passed");
    expect(r.status).toBe(0);
    for (const key of [
      "dump",
      "database",
      "schema",
      "tables",
      "rows",
      "schemas",
      "files",
      "erasures",
      "age",
      "cleanup",
    ]) {
      expect(r.saved, key).toContain(`'key', '${key}', 'ok', true`);
    }
    expect(r.saved).toContain("status = 'passed'");
    // The operator's schema and the console's are compared where they run (the website's doesn't run here).
    expect(r.saved).toContain(
      "'key', 'schemas', 'ok', true, 'detail', 'the operator''s, the console''s and the website''s schemas where they run, platform 300 of 300 tables, admin 300 of 300 tables'",
    );
    expect(r.calls).toContain("to_regclass('platform.platform_settings')");
    expect(r.saved).toContain("'2 of 2 sample files identical'");
    // Our own words keep their apostrophes, quoted for SQL.
    expect(r.saved).toContain("'detail', 'the erasure log''s file is in the backup'");
    expect(r.saved).toMatch(/backup_taken_at = '\d{4}-\d\d-\d\dT/);
    // A throwaway database made from template0, the dump restored as the superuser, then dropped.
    expect(r.calls).toMatch(
      /super postgres: create database "academy_restore_check_11111111222233334444555555555555" template template0 owner academy_restore_check/,
    );
    // Restored and read as the check's own role, never as the superuser.
    expect(r.calls).toMatch(
      /restored: --no-owner --no-privileges -h 127\.0\.0\.1 -p 5432 -U academy_restore_check -d academy_restore_check_\w+ as PGPASSFILE=.*pgpass/,
    );
    expect(r.calls).toContain("role: select max(name) from public.schema_migrations");
    expect(r.calls).not.toMatch(/super academy_restore_check_\w+: select/);
    expect(r.calls).toMatch(
      /super postgres: do \$\$ begin if not exists \(select from pg_roles where rolname = 'academy_restore_check'\)/,
    );
    expect(r.calls).toMatch(
      /alter role academy_restore_check login nosuperuser nocreatedb nocreaterole noreplication nobypassrls noinherit/,
    );
    expect(r.calls).toContain("super postgres: alter role academy_restore_check nologin password null;");
    expect(r.calls).toMatch(/super postgres: drop database if exists "academy_restore_check_\w+" with \(force\)/);
    // Nothing brought back stays, and no file's name or content is in the result.
    expect(r.leftovers).toBe("");
    expect(r.saved).not.toMatch(/one\.bin|two\.bin|storage\//);
  });

  it("fails where the files that came back differ", () => {
    const r = run({
      filesCmd: 'for p in "$@"; do mkdir -p "$RESTORE_TARGET$(dirname "$p")"; echo changed > "$RESTORE_TARGET$p"; done',
    });
    expect(r.status).toBe(1);
    expect(r.saved).toContain("status = 'failed'");
    expect(r.saved).toContain("'key', 'files', 'ok', false, 'detail', '0 of 2 sample files identical'");
    expect(r.saved).toContain("'key', 'erasures', 'ok', true");
    expect(r.leftovers).toBe("");
  });

  it("fails where the service brings no dump, and makes no throwaway database then", () => {
    const r = run({ dbCmd: "echo 'no archive found' >&2; exit 2" });
    expect(r.status).toBe(1);
    expect(r.saved).toContain("'key', 'dump', 'ok', false, 'detail', 'the command failed: no archive found'");
    expect(r.calls).not.toContain("create database");
  });

  it("fails where the backup is older than two days or misses tables of the same migrations", () => {
    const stale = run({ backupTime: new Date(Date.now() - 80 * 3_600_000).toISOString() });
    expect(stale.saved).toContain("'key', 'age', 'ok', false, 'detail', '80 hours old'");
    const tables = run({ backupTables: 280 });
    expect(tables.saved).toContain("'key', 'tables', 'ok', false, 'detail', '280 of 300 tables'");
    // An older backup may lack the tables of migrations since: it passes with fewer.
    const older = run({ backupTables: 280, liveMigration: "0421_later.sql" });
    expect(older.saved).toContain("'key', 'tables', 'ok', true, 'detail', '280 of 300 tables'");
    expect(older.saved).toContain("'key', 'schema', 'ok', true, 'detail', 'backup at 0420, running 0421'");
  });

  it("fails a backup that holds the portal's schema only: platform and admin are missing", () => {
    const r = run({ missingInBackup: ["platform", "admin"] });
    expect(r.status).toBe(1);
    expect(r.saved).toContain("status = 'failed'");
    expect(r.saved).toContain("'key', 'schemas', 'ok', false, 'detail', 'missing: platform admin'");
    // The rest of the check went on and passed.
    expect(r.saved).toContain("'key', 'database', 'ok', true");
    expect(r.saved).toContain("'key', 'cleanup', 'ok', true");
  });

  it("fails a platform that came back without tables, and a platform whose main rows are gone", () => {
    const hollow = run({ emptySchemas: ["platform"] });
    expect(hollow.status).toBe(1);
    expect(hollow.saved).toContain("'key', 'schemas', 'ok', false, 'detail', 'missing: platform(no tables)'");
    const rows = run({ emptyRows: ["platform.platform_settings"] });
    expect(rows.status).toBe(1);
    expect(rows.saved).toContain(
      "'key', 'rows', 'ok', false, 'detail', 'empty in the backup: platform.platform_settings'",
    );
    // The portal's main tables are named as before, without a schema.
    const portal = run({ emptyRows: ["public.tenants"] });
    expect(portal.saved).toContain("'key', 'rows', 'ok', false, 'detail', 'empty in the backup: tenants'");
  });

  it("asks for platform only where it runs: before the move the backup needs none", () => {
    const r = run({ livePlatform: false, missingInBackup: ["platform"] });
    expect(r.out).toContain(": passed");
    expect(r.saved).toContain("'key', 'schemas', 'ok', true");
    expect(r.saved).not.toContain("platform 300");
  });

  it("refuses a settings file others could read or write", () => {
    const r = run({ mode: "root 644" });
    expect(r.status).toBe(1);
    expect(r.out).toContain("must belong to root with mode 600 (it is root 644)");
    expect(r.calls).not.toContain("insert into restore_checks");
  });

  it("does nothing switched off: the timer's run ends quietly, one asked for says why", () => {
    for (const system of ["off", "", "rm -rf /"]) {
      const timer = run({ system, trigger: "timer" });
      expect(timer.status, system).toBe(0);
      expect(timer.out).toContain("Restore check: switched off in the admin console");
      expect(timer.calls).not.toContain("insert into restore_checks");
      const manual = run({ system });
      expect(manual.status).toBe(1);
      expect(manual.out).toContain("the restore check is switched off: switch it on in the admin console");
      expect(manual.calls).not.toContain("insert into restore_checks");
    }
    // Off, the settings file isn't even looked at.
    expect(run({ system: "off", trigger: "timer", mode: "root 644" }).status).toBe(0);
  });

  const passes = (r: ReturnType<typeof run>) => {
    expect(r.out).toContain(": passed");
    for (const key of ["dump", "database", "files", "erasures", "age", "cleanup"])
      expect(r.saved, key).toContain(`'key', '${key}', 'ok', true`);
    expect(r.saved).toContain("'key', 'age', 'ok', true, 'detail', '3 hours old'");
    expect(r.leftovers).toBe("");
  };

  it("reaches Borg through borgmatic with its own configuration, the dump at its path in the archive", () => {
    const r = run({
      system: "borgmatic",
      config: [
        "BORGMATIC_CONFIG=/etc/borgmatic/academy.yaml",
        "BORGMATIC_DUMP_PATH=borgmatic/postgresql_databases/academy/all",
        "SECRET_OTHER=no",
      ],
    });
    passes(r);
    expect(r.calls).toMatch(
      /borgmatic --config \/etc\/borgmatic\/academy\.yaml extract --archive latest --path borgmatic\/postgresql_databases\/academy\/all --destination /,
    );
    expect(r.calls).toMatch(
      /borgmatic --config \S+ extract --archive latest --destination \S+ --path \S+storage\/a\/\w+\.bin/,
    );
    expect(r.calls).toContain("borgmatic --config /etc/borgmatic/academy.yaml info --archive latest --json");
    // Nothing of the file the tool doesn't need.
    expect(r.calls).not.toContain("SECRET_OTHER");
  });

  it("reaches Borg on its own, with the repository and passphrase of the file", () => {
    const r = run({
      system: "borg",
      config: [
        "BORG_REPO=ssh://backup@example.org/./academy",
        "BORG_PASSCOMMAND='cat /root/.borg-pass'",
        "BORG_DUMP_PATH=/var/backups/academy/portal.dump",
        "SECRET_OTHER=no",
      ],
    });
    passes(r);
    expect(r.calls).toContain("borg list --short --last 1");
    expect(r.calls).toContain("borg extract --stdout ::academy-2026-11-15 var/backups/academy/portal.dump");
    expect(r.calls).toContain("BORG_PASSCOMMAND=cat /root/.borg-pass");
    expect(r.calls).toContain("BORG_REPO=ssh://backup@example.org/./academy");
    expect(r.calls).not.toContain("SECRET_OTHER");
  });

  it("reaches restic, the dump and the files each in their newest snapshot", () => {
    const r = run({
      system: "restic",
      config: [
        "RESTIC_REPOSITORY=s3:https://s3.example.org/academy",
        "RESTIC_PASSWORD_FILE=/root/.restic-pass",
        "RESTIC_DUMP_PATH=/academy.dump",
        "RESTIC_DUMP_TAG=database",
        "SECRET_OTHER=no",
      ],
    });
    passes(r);
    expect(r.calls).toContain("restic dump --tag database latest /academy.dump");
    expect(r.calls).toMatch(/restic restore latest --target \S+ --include \S+storage\/a\/\w+\.bin/);
    expect(r.calls).toContain("RESTIC_PASSWORD_FILE=/root/.restic-pass");
    expect(r.calls).not.toContain("SECRET_OTHER");
  });

  it("fails naming what the settings file lacks for the system chosen", () => {
    const r = run({ system: "borg", config: ["BORG_DUMP_PATH=portal.dump"] });
    expect(r.status).toBe(1);
    expect(r.saved).toMatch(/'key', 'dump', 'ok', false, 'detail', 'BORG_REPO is not set in \S+restore-check\.env'/);
    expect(r.saved).toMatch(/'key', 'files', 'ok', false, 'detail', 'BORG_REPO is not set/);
    expect(r.calls).not.toMatch(/^borg /m);
  });

  it("restores only a custom-format dump: a plain SQL dump, however harmless, is refused", () => {
    for (const dump of [
      "CREATE TABLE public.users (id int);\nSELECT 1;\n",
      "copy t to program 'id';\n\\! touch /tmp/owned\n",
    ]) {
      const r = run({ dump });
      expect(r.saved, dump).toContain(
        "'key', 'database', 'ok', false, 'detail', 'the dump didn''t restore: error: not a dump in PostgreSQLs custom format",
      );
      expect(r.input, dump).toBeNull();
      expect(r.leftovers).toBe("");
    }
  });

  it("is the console's command, which the timer runs and the portal's deploy hands over to (ADR 0007)", () => {
    const entry = read("../../../deploy/academy-restore-check");
    expect(entry).toContain('. "$lib/restore-check.sh"');
    expect(entry).toContain('restore_check "$mode"');
    // The helpers the library needs, as the portal's own role and the superuser, never one role for both.
    for (const fn of ["db_query", "superuser_psql", "running_commit", "erasure_log_path", "postgres_container"]) {
      expect(entry).toContain(`${fn}() {`);
    }
    expect(update).toContain("restore_check_tool() {");
    expect(update).toContain('restore_check_tool "$dir"');
    expect(script).toContain("'$(running_commit)'");
    expect(read("../../../deploy/academy-restore-check.service")).toContain(
      "ExecStart=/usr/local/sbin/academy-restore-check timer",
    );
    expect(read("../../../deploy/academy-restore-check.timer")).toContain("Persistent=true");
  });
});
