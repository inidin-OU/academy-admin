// The set-up of academy-move.test.ts: the script's path, bash (Git's bash on Windows), the stand-ins for
// systemd, docker, psql, pg_dump and pg_restore, the keys of both servers and setUp(), which lays out an old and a new
// server in a temporary folder and runs the move there. Its own file so the test file holds only the cases
// (under the 500-line limit). No hooks: every case calls setUp() itself.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { onTestFinished } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** deploy/academy-move, the script under test. */
export const script = fileURLToPath(new URL("../../../deploy/academy-move", import.meta.url));
/** The bash that runs it: Git's bash on Windows, else the one on the path. */
export const bash =
  process.platform === "win32" && existsSync("C:/Program Files/Git/bin/bash.exe")
    ? "C:/Program Files/Git/bin/bash.exe"
    : "bash";
/** A Windows path as bash takes it (C:\x → /c/x). */
export const posix = (p: string) =>
  p.replace(/\\/g, "/").replace(/^([A-Za-z]):/, (_m, d: string) => `/${d.toLowerCase()}`);
/** The SHA-256 of the text or bytes, in hex. */
export const sha256 = (b: string | Buffer) => createHash("sha256").update(b).digest("hex");

/** The row counts per schema and table the stand-in psql reports. */
export const COUNTS = "admin\tteam\t2\npublic\tcourses\t3\npublic\tusers\t5\nsite\tpages\t4\n";
/** The shared keys (deploy/keys.sh): 32 bytes in base64 each. */
const key = (n: number) => Buffer.alloc(32, n).toString("base64");
/** The fresh server's console key. */
export const FRESH_CONSOLE = key(1);
/** The fresh server's mail key. */
export const FRESH_MAIL = key(2);
/** The old server's console key. */
export const OLD_CONSOLE = key(3);
/** The old server's copy of the portal's key. */
export const OLD_PORTAL_COPY = key(4);
/** The old server's mail key. */
export const OLD_MAIL = key(5);

// The stand-ins answer from files in $STATE; each call is logged in $STATE/calls.
const STANDINS: Record<string, string> = {
  // Free space belongs to the simulated export volume; one case sets it below the real script's threshold.
  df: String.raw`printf '%s\n' 'Filesystem 1024-blocks Used Available Capacity Mounted on'
    printf 'fixture 8388608 0 %s 0%% /\n' "$MOVE_FIXTURE_FREE_KIB"`,
  systemctl: String.raw`echo "systemctl $*" >> "$STATE/calls"
    case $1 in
      cat) grep -qx "$2" "$STATE/units" 2>/dev/null ;;
      list-units) cat "$STATE/list-units" 2>/dev/null || true ;;
      is-active) true ;;
      show) cat "$STATE/workdir-$5" 2>/dev/null || true ;;
      *) true ;;
    esac`,
  // With -f: a schema's replay (its SQL kept in $STATE/sql-<schema>); it fails for $STATE/replay-fails-<schema>.
  psql: String.raw`f=""; prev=""; for a; do [ "$prev" = -f ] && f=$a; prev=$a; done
    printf '%s %s\n' "$PGUSER" "$PGPASSWORD" > "$STATE/pg-env"
    if [ -n "$f" ]; then
      s=$(sed -nE "s/.*s oid := '([a-z]+)'::regnamespace.*/\1/p" "$f" | head -1)
      echo "psql replay $s $*" >> "$STATE/calls"; cp "$f" "$STATE/sql-$s"
      if [ -f "$STATE/replay-deadlocks-$s" ]; then
        rm "$STATE/replay-deadlocks-$s"; echo "ERROR:  40P01: deadlock detected" >&2; exit 1
      fi
      [ ! -f "$STATE/replay-fails-$s" ]; exit
    fi
    q="$*"; [ -t 0 ] || q="$q $(cat)"
    case $q in
      *"create role academy_monitor"*) echo "psql create role academy_monitor" >> "$STATE/calls"; rm -f "$STATE/no-role-academy_monitor" ;;
      *"drop owned by academy_monitor"*) echo "psql drop owned by academy_monitor" >> "$STATE/calls" ;;
      *"drop role academy_monitor"*) echo "psql drop role academy_monitor" >> "$STATE/calls" ;;
      *max_locks_per_transaction*) cat "$STATE/locks" 2>/dev/null || echo 1024 ;;
      *"drop table platform."*) echo "psql clear platform" >> "$STATE/calls" ;;
      *"pg_tables where schemaname = 'platform'"*) [ -f "$STATE/platform-tables" ] && echo 20 || echo 0 ;;
      *query_to_xml*) cat "$STATE/counts" ;;
      *maintenance_windows*) cat "$STATE/locked" 2>/dev/null || echo no ;;
      *server_version_num*) cat "$STATE/pg" 2>/dev/null || echo 170012 ;;
      *"from pg_namespace where nspname = '"*) s=$(printf '%s' "$q" | sed -E "s/.*nspname = '([a-z]+)'.*/\1/"); grep -qx "$s" "$STATE/schemas" && echo 1 || echo 0 ;;
      *"from pg_roles where rolname = '"*) r=$(printf '%s' "$q" | sed -E "s/.*rolname = '([a-z_]+)'.*/\1/"); [ -f "$STATE/no-role-$r" ] && echo 0 || echo 1 ;;
      *"string_agg(extname"*) echo "btree_gist vector" ;;
      *"from pg_extension where extname = '"*) e=$(printf '%s' "$q" | sed -E "s/.*extname = '([a-z_]+)'.*/\1/"); [ -f "$STATE/no-ext-$e" ] && echo 0 || echo 1 ;;
      *"max(name)"*) echo 0482_last ;;
      *"count(*) from"*schema_migrations*) echo 7 ;;
      *) echo 1 ;;
    esac`,
  pg_dump: String.raw`echo "pg_dump $*" >> "$STATE/calls"; s=""; while [ $# -gt 0 ]; do [ "$1" = -n ] && s=$2; shift; done; printf 'dump of %s\n' "$s"`,
  // -l: the table of contents (owners last); -s -f -: the dump's SQL with its grants.
  pg_restore: String.raw`for f; do :; done; s=$(sed -E 's/^dump of //' "$f")
    [ "$1" != -L ] || echo "pg_restore -L $f" >> "$STATE/calls"
    if [ "$1" = -l ]; then
      printf ';\n; Archive\n;\n1; 2615 1 SCHEMA - %s owner_%s\n2; 1259 2 TABLE %s t1 owner_%s\n' "$s" "$s" "$s" "$s"
    else
      printf 'CREATE TABLE %s.t1 (id int);\nGRANT SELECT ON TABLE %s.t1 TO reader_%s;\nREVOKE ALL ON TABLE %s.t1 FROM PUBLIC;\n' "$s" "$s" "$s" "$s"
      [ ! -f "$STATE/monitor-grant" ] || printf 'GRANT SELECT ON TABLE %s.t1 TO academy_monitor;\n' "$s"
      printf 'ALTER DEFAULT PRIVILEGES FOR ROLE owner_%s IN SCHEMA %s GRANT SELECT,INSERT ON TABLES TO "core_%s", app_%s WITH GRANT OPTION;\n' "$s" "$s" "$s" "$s"
    fi`,
  // age 1.3 (ADR 0032): one post-quantum key; "sealed" is the recipient's line before the bytes. $STATE/age-old: an age
  // without -pq; $STATE/age-fails: sealing fails.
  "age-keygen": String.raw`case $1 in
      -pq) [ ! -f "$STATE/age-old" ] || { echo "flag provided but not defined: -pq" >&2; exit 1; }
        printf '# created: 2026-12-11T00:00:00Z\n# public key: age1pq1testkey\nAGE-SECRET-KEY-PQ-1TESTIDENTITY\n' ;;
      -y) grep -qx 'AGE-SECRET-KEY-PQ-1TESTIDENTITY' && echo age1pq1testkey ;;
    esac`,
  age: String.raw`mode=seal; r=""; i=""; o=""; in=""
    while [ $# -gt 0 ]; do case $1 in -d) mode=open ;; -r) r=$2; shift ;; -i) i=$2; shift ;; -o) o=$2; shift ;; *) in=$1 ;; esac; shift; done
    if [ $mode = seal ]; then
      [ ! -f "$STATE/age-fails" ] || exit 1
      { printf 'age:%s\n' "$r"; if [ -n "$in" ]; then cat "$in"; else cat; fi; } > "$o"
    else
      grep -qx 'AGE-SECRET-KEY-PQ-1TESTIDENTITY' "$i" && [ "$(head -1 "$in")" = age:age1pq1testkey ] ||
        { echo "age: no identity matched any of the recipients" >&2; exit 1; }
      tail -n +2 "$in" > "$o"
    fi`,
  // The old server's PostgreSQL in a container (academy-postgres-1), its superuser POSTGRES_USER.
  docker: String.raw`echo "docker $*" >> "$STATE/calls"
    case $1 in
      ps) printf 'academy-redis-1|redis:7|6379/tcp\nacademy-postgres-1|pgvector/pgvector:0.8.7-pg16-trixie|127.0.0.1:5432->5432/tcp\n' ;;
      exec) shift; [ "$1" = -i ] && shift; shift; POSTGRES_USER=academy exec "$@" ;;
    esac`,
};

/** An old and a new server in a temporary folder with the stand-ins, and `move` to run the script there. */
export function setUp() {
  const root = mkdtempSync(join(tmpdir(), "academy-move-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const p = (...parts: string[]) => join(root, ...parts);
  for (const d of [
    "bin",
    "state",
    "old/etc",
    "old/storage/course/1",
    "old/erasure-log",
    "old/git/r.git",
    "old/c2pa",
    "new/etc",
    "new/storage",
    "new/release",
    "new/opt/portal/releases/c1",
    "new/opt/admin/releases/c2",
    "new/move",
  ])
    mkdirSync(p(d), { recursive: true });
  for (const [name, body] of Object.entries(STANDINS)) {
    writeFileSync(p("bin", name), `#!/bin/bash\n${body}\n`);
    chmodSync(p("bin", name), 0o755);
  }
  writeFileSync(p("state", "counts"), COUNTS);
  writeFileSync(p("state", "schemas"), "public\nadmin\nsite\n");
  writeFileSync(p("state", "units"), "Academy-api.service\nacademy-admin-api.service\n");
  // The old server: its settings, files, Git area and C2PA files.
  writeFileSync(
    p("old/etc/api.env"),
    `DATABASE_URL=postgres://academy_portal:pw@127.0.0.1:5432/academy\nSTORAGE_DIR=${posix(p("old/storage"))}\nKMS_MASTER_KEY=old-master-key-AAAA\nJWT_SECRET=old-jwt\nOTHER=kept\n`,
  );
  writeFileSync(p("old/etc/admin.env"), "ADMIN_DATA_KEY=old-admin-key\nKMS_MASTER_KEY=old-master-key-AAAA\n");
  writeFileSync(p("old/etc/site.env"), "ASSISTANT_SEAL_KEY=old-seal\nASSISTANT_SECRET=old-assistant\n");
  writeFileSync(p("old/storage/course/1/slides.pdf"), "PDF bytes");
  writeFileSync(p("old/storage/avatar.png"), "PNG bytes");
  writeFileSync(p("old/erasure-log/erasures.jsonl"), '{"id":1}\n');
  writeFileSync(p("old/git/r.git/HEAD"), "ref: refs/heads/main\n");
  writeFileSync(p("old/c2pa/key.pem"), "C2PA KEY");
  // The new web server, freshly installed: its own keys, an empty storage, two releases running.
  writeFileSync(
    p("new/etc/api.env"),
    `DATABASE_URL=postgres://academy_portal:new@10.20.30.20:5432/academy?sslmode=verify-full\nDATABASE_SSL_CA_FILE=/etc/academy/portal/db-ca.pem\nSTORAGE_DIR=${posix(p("new/storage"))}\nGIT_ROOT=${posix(p("new/git"))}\nKMS_MASTER_KEY=fresh-key\nJWT_SECRET=fresh-jwt\nIDENTITY_PEPPER=fresh-pepper\n`,
  );
  // An older console's copy of its key in its settings; the fresh shared keys in their files.
  writeFileSync(p("new/etc/admin.env"), `ADMIN_DATA_KEY=fresh-admin\nCONSOLE_KMS_KEY=${FRESH_CONSOLE}\n`);
  mkdirSync(p("new/keys"));
  writeFileSync(p("new/keys/console-kms-key.env"), `CONSOLE_KMS_KEY=${FRESH_CONSOLE}\n`);
  writeFileSync(p("new/keys/mail-settings-key.env"), `MAIL_SETTINGS_KEY=${FRESH_MAIL}\n`);
  writeFileSync(p("new/storage/welcome.txt"), "fresh");
  // The database server's admin password, in a file of its own (asked for hidden in a terminal).
  writeFileSync(p("admin-password"), "s3cret-admin\n");
  // The units here, found by where they run: in APP_DIR.
  writeFileSync(
    p("state/list-units"),
    "Academy-api.service loaded active running\nacademy-portal.service loaded active running\nacademy-admin-api.service loaded active running\nsshd.service loaded active running\n",
  );
  writeFileSync(p("state/workdir-Academy-api.service"), `${posix(p("new/opt/portal/current/apps/api"))}\n`);
  writeFileSync(p("state/workdir-academy-portal.service"), `${posix(p("new/opt/portal/current/apps/web"))}\n`);
  writeFileSync(p("state/workdir-academy-admin-api.service"), `${posix(p("new/opt/admin/current/apps/api"))}\n`);
  symlinkSync("releases/c1", p("new/opt/portal/current"));
  symlinkSync("releases/c2", p("new/opt/admin/current"));

  const env = (side: "old" | "new"): NodeJS.ProcessEnv => ({
    ...process.env,
    STATE: posix(p("state")),
    MOVE_FIXTURE_FREE_KIB: "8388608",
    ACADEMY_RELEASE_NOT_ROOT: "test",
    ACADEMY_KEYS_DIR: posix(p(side, "keys")),
    PSQL: "psql",
    PG_DUMP: "pg_dump",
    PG_RESTORE: "pg_restore",
    PORTAL_ENV: posix(p(side, "etc/api.env")),
    ADMIN_ENV: posix(p(side, "etc/admin.env")),
    SITE_ENV: posix(p(side, "etc/site.env")),
    SITE_ASSISTANT: posix(p(side, "etc/assistant.json")),
    C2PA_DIR: posix(p(side, "c2pa")),
    GIT_AREA: posix(p(side, "git")),
    MOVE_ROOT: posix(p("new/move")),
    RELEASE_ROOT: posix(p("new/opt")),
    DB_ADMIN_PASSWORD_FILE: posix(p("admin-password")),
    MOVE_LOCK_RETRY_WAIT: "0",
    OLD_UNITS: "Academy-api academy-admin-api academy-portal",
    OLD_CHECKOUTS: `portal=${posix(p("old/none"))}`,
  });
  const moveWith = (extra: NodeJS.ProcessEnv, side: "old" | "new", ...args: string[]) => {
    const r = spawnSync(
      bash,
      ["-c", `PATH='${posix(p("bin"))}':"$PATH"; exec bash '${posix(script)}' "$@"`, "academy-move", ...args],
      { encoding: "utf8", env: { ...env(side), ...extra } },
    );
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  };
  const move = (side: "old" | "new", ...args: string[]) => moveWith({}, side, ...args);
  const calls = () => (existsSync(p("state/calls")) ? readFileSync(p("state/calls"), "utf8") : "");
  const out = posix(p("export"));
  return { root, p, move, moveWith, calls, out };
}
