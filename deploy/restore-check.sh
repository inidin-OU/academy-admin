# The restore check (the portal's ADR 0380; the console's since ADR 0007), sourced by
# deploy/academy-restore-check (installed as /usr/local/sbin/academy-restore-check) for "[timer]": the newest
# backup of the backup service is brought back next to the running Academy and compared with it, then
# everything brought back is deleted again. The result goes into restore_checks; the admin console
# shows it with a protocol to download (Operations → Server), and a failed or missing check opens a
# ticket for the platform's team (the API, src/ops/restore-checks.ts).
#
# The check is the operator's choice (ADR 0390): the admin console switches it on and picks the backup
# system (platform_settings 'restoreCheck'); without that it is off, and the installation backs up with
# whatever it likes without the portal knowing. Where it is on, the settings file
# /etc/academy/restore-check.env (ACADEMY_RESTORE_CHECK_CONFIG), owned by root, mode 600, says how to
# reach the backups: for Borg with borgmatic, Borg or restic their repository and where the dump is
# (rc_system_commands below, docs/backups.md); for "commands" the operator's own commands:
#   RESTORE_DB_CMD      writes the newest backup's dump of the portal's database (pg_dump, custom or
#                       plain format, gzip allowed; or pg_dumpall, of which only the portal's database
#                       is taken) to the file "$RESTORE_DUMP"
#   RESTORE_FILES_CMD   brings the paths given as arguments back from the newest backup below
#                       "$RESTORE_TARGET", each at its own path (…/var/lib/academy/storage/…)
#   RESTORE_BACKUP_TIME_CMD  optional: prints when the newest backup was taken (ISO 8601)
# They run as root with nothing but these variables (and, for a named system, the file's variables of
# that tool and its storage: BORG_*, RESTIC_*, AWS_* …). The console picks the system from a fixed list
# and nothing else: what runs as root comes from the file, never from the database. A timer runs the
# check every month (deploy/academy-restore-check.timer), the Gitea workflow "Restore check" whenever
# someone wants one.
#
# What it checks, with nothing of the data in the result (counts and yes/no only):
#   dump        the database dump came back and can be read
#   database    it restores into a throwaway database on the same PostgreSQL, without errors
#   schema      its newest migration is the running one or an older one
#   tables      the portal's tables are there (all of them when the migrations are the same)
#   rows        the main tables have rows where the running ones have: the portal's (public) and the
#               operator's (platform, the console's schema; ADR 0449 and 0458)
#   schemas     every other schema that runs here is in the backup, with tables in it: the operator's
#               (platform), the console's (admin) and the website's (site). A dump of `public` alone
#               (pg_dump -n public) fails here: a restore of it would leave the operator's settings,
#               legal texts, prices, beta codes, maintenance windows and lab nodes out.
#   files       sample files of the storage and of the Git area are byte for byte the same
#   erasures    the erasure log's file came back and is not longer than the running one
#   age         the backup is at most two days old (only with RESTORE_BACKUP_TIME_CMD)
#   cleanup     the throwaway database and the files brought back are gone again

# Status lines and the run's verdict: deploy/ui.sh (ADR 0626). Installed elsewhere without it, the plain lines.
# shellcheck source=deploy/ui.sh
if declare -F ui_end >/dev/null; then :; elif [ -r "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/ui.sh" ]; then . "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/ui.sh"; else
  log() { printf '\n== %s\n' "$*"; }; say() { printf '%s\n' "$*"; }; ok() { printf 'OK  %s\n' "$*"; }
  warn() { printf '!! %s\n' "$*" >&2; }; err() { warn "$@"; }; fail() { printf '\n!! %s\n' "$*" >&2; exit 1; }; die() { fail "$@"; }
  ui_on_exit() { trap "$1" EXIT; }; ui_end() { :; }
fi

restore_check_config() { printf '%s' "${ACADEMY_RESTORE_CHECK_CONFIG:-/etc/academy/restore-check.env}"; }

# The check's rows go in as the API's own role, like every other write of the deploy.
rc_sql() { db_query "$rc_container" "$rc_db" "$rc_url" "$1"; }

# One result: key, ok (true/false), and a short detail of our own words and numbers.
rc_note() {
  # Cut first, then quote for SQL: a quote doubled by the cut can't be split in two.
  local key=$1 ok=$2 detail=${3:0:300} quoted
  quoted=${detail//\'/\'\'}
  rc_checks+=("jsonb_build_object('key', '$key', 'ok', $ok, 'detail', '$quoted')")
  [ "$ok" = true ] || rc_failed=1
  printf '%-9s %s  %s\n' "$key" "$([ "$ok" = true ] && echo ok || echo FAILED)" "$detail"
}

# The console's switch: the backup system, or "off" (no setting, switched off, or a system unknown here).
rc_switch() {
  local v
  v=$(rc_sql "select coalesce((select case when value->>'enabled' = 'true' then value->>'system' end from platform_settings where key = 'restoreCheck'), 'off')") || v=off
  case $v in borgmatic | borg | restic | commands) printf '%s' "$v" ;; *) printf off ;; esac
}

# Sets RESTORE_DB_CMD, RESTORE_FILES_CMD and RESTORE_BACKUP_TIME_CMD for the system the console picked,
# from the settings file's values (sourced before), and rc_pass to the tool's variables to hand on. A
# value the system needs and the file lacks leaves the commands empty and its name in rc_missing.
rc_system_commands() {
  rc_missing="" rc_pass=()
  [ "$rc_system" = commands ] && return 0
  RESTORE_DB_CMD="" RESTORE_FILES_CMD="" RESTORE_BACKUP_TIME_CMD=""
  local v
  for v in $(compgen -v); do
    case $v in BORG_* | RESTIC_* | AWS_* | B2_* | AZURE_* | GOOGLE_* | OS_* | RCLONE_*) rc_pass+=("$v=${!v}") ;; esac
  done
  # The newest backup's start, from the tool's JSON (borg: "start", restic: "time").
  local start='grep -o "\"\(start\|time\)\": *\"[^\"]*\"" | head -1 | cut -d\" -f4'
  local bin path tool
  case $rc_system in
    borgmatic)
      # Borg through borgmatic, with borgmatic's own configuration (repository, passphrase).
      [ -n "${BORGMATIC_DUMP_PATH:-}" ] || { rc_missing=BORGMATIC_DUMP_PATH; return 0; }
      bin=$(printf %q "${BORGMATIC_BIN:-borgmatic}")
      [ -z "${BORGMATIC_CONFIG:-}" ] || bin="$bin --config $(printf %q "$BORGMATIC_CONFIG")"
      tool="--archive latest"
      [ -z "${BORGMATIC_REPOSITORY:-}" ] || tool="--repository $(printf %q "$BORGMATIC_REPOSITORY") $tool"
      path=$(printf %q "${BORGMATIC_DUMP_PATH#/}")
      RESTORE_DB_CMD="d=\$(mktemp -d) || exit 1; $bin extract $tool --path $path --destination \"\$d\" && cp \"\$d\"/$path \"\$RESTORE_DUMP\"; s=\$?; rm -rf \"\$d\"; exit \$s"
      RESTORE_FILES_CMD="args=(); for p in \"\$@\"; do args+=(--path \"\${p#/}\"); done; $bin extract $tool --destination \"\$RESTORE_TARGET\" \"\${args[@]}\""
      RESTORE_BACKUP_TIME_CMD="$bin info $tool --json | $start"
      ;;
    borg)
      # Borg 1 on its own: BORG_REPO and the passphrase (BORG_PASSCOMMAND …) come from the file.
      [ -n "${BORG_REPO:-}" ] || { rc_missing=BORG_REPO; return 0; }
      [ -n "${BORG_DUMP_PATH:-}" ] || { rc_missing=BORG_DUMP_PATH; return 0; }
      bin=$(printf %q "${BORG_BIN:-borg}")
      tool=""
      [ -z "${BORG_ARCHIVE_GLOB:-}" ] || tool="--glob-archives $(printf %q "$BORG_ARCHIVE_GLOB")"
      path=$(printf %q "${BORG_DUMP_PATH#/}")
      local newest="a=\$($bin list --short --last 1 $tool) && [ -n \"\$a\" ] || { echo 'no archive in the repository' >&2; exit 1; }"
      RESTORE_DB_CMD="$newest; $bin extract --stdout \"::\$a\" $path > \"\$RESTORE_DUMP\""
      RESTORE_FILES_CMD="$newest; args=(); for p in \"\$@\"; do args+=(\"\${p#/}\"); done; cd \"\$RESTORE_TARGET\" && $bin extract \"::\$a\" \"\${args[@]}\""
      RESTORE_BACKUP_TIME_CMD="$newest; $bin info --json \"::\$a\" | $start"
      ;;
    restic)
      # restic: RESTIC_REPOSITORY and RESTIC_PASSWORD_FILE (or the like) come from the file.
      [ -n "${RESTIC_REPOSITORY:-}${RESTIC_REPOSITORY_FILE:-}" ] || { rc_missing=RESTIC_REPOSITORY; return 0; }
      [ -n "${RESTIC_DUMP_PATH:-}" ] || { rc_missing=RESTIC_DUMP_PATH; return 0; }
      bin=$(printf %q "${RESTIC_BIN:-restic}")
      tool=""
      [ -z "${RESTIC_SNAPSHOT_HOST:-}" ] || tool="--host $(printf %q "$RESTIC_SNAPSHOT_HOST")"
      local dump_tool=$tool files_tool=$tool
      [ -z "${RESTIC_DUMP_TAG:-}" ] || dump_tool="$tool --tag $(printf %q "$RESTIC_DUMP_TAG")"
      [ -z "${RESTIC_FILES_TAG:-}" ] || files_tool="$tool --tag $(printf %q "$RESTIC_FILES_TAG")"
      path=$(printf %q "$RESTIC_DUMP_PATH")
      RESTORE_DB_CMD="$bin dump $dump_tool latest $path > \"\$RESTORE_DUMP\""
      RESTORE_FILES_CMD="args=(); for p in \"\$@\"; do args+=(--include \"\$p\"); done; $bin restore $files_tool latest --target \"\$RESTORE_TARGET\" \"\${args[@]}\""
      RESTORE_BACKUP_TIME_CMD="$bin snapshots $files_tool latest --json | $start"
      ;;
  esac
}

# SQL on the throwaway database (or "postgres" to make or drop it) as the database's superuser.
rc_super() { superuser_psql "$rc_container" "$1" -c "$2" 2>/dev/null; }

# The check's own role. A dump is SQL from outside: restored or
# read as the superuser, a crafted one gets a shell as postgres and every database. So the dump goes
# in, and the copy is read, as a role with no right beyond its throwaway database: no superuser, no
# roles, no databases, no replication, no server programs or files. It logs in over TCP to 127.0.0.1
# with a password made for this run, which is dropped again afterwards (it can't log in then). A
# `SET ROLE` would not do: the dump could reset it.
rc_role=academy_restore_check
rc_pass_file=""
rc_port=5432

rc_role_ready() {
  local work=$1 pw
  pw=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')
  # On stdin, so the password is on no command line.
  printf '%s\n' \
    "do \$\$ begin if not exists (select from pg_roles where rolname = '$rc_role') then create role $rc_role; end if; end \$\$;" \
    "alter role $rc_role login nosuperuser nocreatedb nocreaterole noreplication nobypassrls noinherit connection limit 3 password '$pw';" \
    | superuser_psql "$rc_container" postgres > /dev/null || return 1
  rc_pass_file=$work/pgpass
  ( umask 077; printf '127.0.0.1:*:*:%s:%s\n' "$rc_role" "$pw" > "$rc_pass_file" )
  if [ -n "$rc_container" ]; then
    docker exec -i "$rc_container" sh -c 'umask 077; cat > /tmp/academy-restore-check.pgpass' < "$rc_pass_file" 9>&- || return 1
  fi
}

rc_role_done() {
  printf '%s\n' "alter role $rc_role nologin password null;" | superuser_psql "$rc_container" postgres > /dev/null 2>&1 || true
  [ -z "$rc_container" ] || docker exec "$rc_container" rm -f /tmp/academy-restore-check.pgpass 9>&- 2>/dev/null || true
}

# SQL on the throwaway database as the check's role: the copy is read the way it came in.
rc_check() {
  if [ -n "$rc_container" ]; then
    docker exec -i -e PGPASSFILE=/tmp/academy-restore-check.pgpass "$rc_container" psql -X -qtA -v ON_ERROR_STOP=1 -h 127.0.0.1 -U "$rc_role" -d "$1" -c "$2" 9>&- 2>/dev/null
  else
    PGPASSFILE=$rc_pass_file psql -X -qtA -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$rc_port" -U "$rc_role" -d "$1" -c "$2" 9>&- 2>/dev/null
  fi
}

# Restores the dump into the throwaway database as the check's role and prints its error lines. Only
# a dump in PostgreSQL's custom format, which the backup writes (deploy/maintenance.sh, pg_dump -Fc):
# a plain dump is a script for psql, and no filter makes running one safe. A dump of the whole
# database may say again what an empty one has already (the schema public, an extension made
# beforehand): those don't count. Fails when any other error is left.
rc_restore_dump() {
  local dump=$1 scratch=$2 log=$3
  if [ "$(head -c 5 "$dump")" != PGDMP ]; then
    echo "error: not a dump in PostgreSQL's custom format (pg_dump -Fc): plain SQL dumps are not restored" > "$log"
    return 1
  fi
  if [ -n "$rc_container" ]; then
    docker exec -i -e PGPASSFILE=/tmp/academy-restore-check.pgpass "$rc_container" pg_restore --no-owner --no-privileges -h 127.0.0.1 -U "$rc_role" -d "$scratch" < "$dump" > "$log" 2>&1 9>&- || true
  else
    PGPASSFILE=$rc_pass_file pg_restore --no-owner --no-privileges -h 127.0.0.1 -p "$rc_port" -U "$rc_role" -d "$scratch" < "$dump" > "$log" 2>&1 9>&- || true
  fi
  # Into a variable: a pipe ending in grep -q could take a broken pipe upstream for success.
  local left
  left=$(grep -i 'error' "$log" | grep -viE 'schema "public" already exists|extension "[a-z_]+" already exists|must be owner of extension|errors ignored on restore|^\s*Command was:' || true)
  [ -z "$left" ]
}

# The schemas besides the portal's `public`: each that runs here must be in the backup, with tables in it
# (a backup may have fewer tables than the running one: migrations since). Counts only. It needs
# nothing of the portal but rc_sql (the running database as its own role), rc_check (the copy as the
# check's role) and rc_note, so it moves unchanged with the check into the console's installer
# (ADR 0007).
rc_schema_checks() {
  local scratch=$1 schema live back missing="" parts=""
  for schema in platform admin site; do
    [ "$(rc_sql "select to_regnamespace('$schema') is not null" || true)" = t ] || continue
    if [ "$(rc_check "$scratch" "select to_regnamespace('$schema') is not null" || true)" != t ]; then
      missing="$missing $schema"
      continue
    fi
    live=$(rc_sql "select count(*) from pg_tables where schemaname = '$schema'") || live=0
    back=$(rc_check "$scratch" "select count(*) from pg_tables where schemaname = '$schema'") || back=0
    if [ "${back:-0}" -gt 0 ] || [ "${live:-0}" = 0 ]; then
      parts="$parts, $schema ${back:-0} of ${live:-0} tables"
    else
      missing="$missing $schema(no tables)"
    fi
  done
  if [ -z "$missing" ]; then
    rc_note schemas true "the operator's, the console's and the website's schemas where they run${parts}"
  else
    rc_note schemas false "missing:$missing"
  fi
}

restore_check() {
  local trigger=${1:-manual} config work scratch id status mode
  [ -n "$env_file" ] || fail "no settings file: the database isn't known here"
  rc_url=$(setting DATABASE_URL)
  [ -n "$rc_url" ] || fail "no DATABASE_URL in $env_file"
  rc_db=${rc_url##*/}
  rc_db=${rc_db%%\?*}
  local port
  port=$(printf '%s' "$rc_url" | sed -n 's|.*@[^/]*:\([0-9][0-9]*\)/.*|\1|p')
  rc_container=$(postgres_container "${port:-5432}")
  rc_port=${port:-5432}

  # Switched off in the console, the installation checks its backups its own way: the timer does nothing.
  rc_system=$(rc_switch)
  if [ "$rc_system" = off ]; then
    [ "$trigger" = timer ] && { log "Restore check: switched off in the admin console (Operations → Server)"; return 0; }
    fail "the restore check is switched off: switch it on in the admin console (Operations → Server) first"
  fi
  config=$(restore_check_config)
  [ -f "$config" ] || fail "no $config: the restore check needs to know how to reach the backups (docs/backups.md, Checking a restore)"
  mode=$(stat -c '%U %a' "$config")
  [ "$mode" = "root 600" ] || fail "$config must belong to root with mode 600 (it is $mode)"
  exec 8>"${ACADEMY_RESTORE_CHECK_LOCK:-/run/academy-restore-check.lock}"
  ! command -v flock >/dev/null || flock -n 8 || fail "a restore check is already running"
  log "Backup system: $rc_system"
  rc_checks=()
  rc_failed=""

  id=$(rc_sql "insert into restore_checks (trigger, portal_commit) values ('$trigger', '$(running_commit)') returning id") ||
    fail "the check can't be noted in the database (migration 0420)"
  log "Restore check $id ($trigger)"
  work=$(mktemp -d "${ACADEMY_RESTORE_CHECK_TMP:-/var/tmp}/academy-restore-check-XXXXXX")
  chmod 700 "$work"
  scratch="academy_restore_check_${id//-/}"
  scratch=${scratch:0:63}
  # Whatever happens, nothing brought back stays.
  ui_on_exit 'rc_super postgres "drop database if exists \"'"$scratch"'\" with (force)" >/dev/null || true; rc_role_done; rm -rf "'"$work"'"'

  # The operator's commands see only what they need.
  local cmd_env=(env -i PATH="$PATH" HOME=/root RESTORE_DUMP="$work/database.dump" RESTORE_TARGET="$work/files")
  mkdir "$work/files"
  local rc=0
  (
    RESTORE_DUMP=$work/database.dump RESTORE_TARGET=$work/files
    # shellcheck disable=SC1090
    . "$config"
    rc_system_commands
    [ -n "${RESTORE_DB_CMD:-}" ] || { echo "${rc_missing:-RESTORE_DB_CMD} is not set"; exit 3; }
    "${cmd_env[@]}" "${rc_pass[@]}" bash -c "$RESTORE_DB_CMD" 9>&- 8>&-
  ) > "$work/db.log" 2>&1 || rc=$?
  case $rc in
    0) if [ -s "$work/database.dump" ]; then rc_note dump true "$(du -h "$work/database.dump" | cut -f1)"; else rc_note dump false "the command wrote no dump"; fi ;;
    3) rc_note dump false "$(tail -1 "$work/db.log" | tr -cd '[:alnum:] ._:/-' | cut -c1-200) in $(restore_check_config)" ;;
    *) rc_note dump false "the command failed: $(tail -1 "$work/db.log" | tr -cd '[:alnum:] ._:/-' | cut -c1-200)" ;;
  esac

  if [ -s "$work/database.dump" ]; then
    if [ "$(head -c 2 "$work/database.dump" | od -An -tx1 | tr -d ' ')" = 1f8b ]; then
      gunzip -c "$work/database.dump" > "$work/database.raw" && mv "$work/database.raw" "$work/database.dump"
    fi
    local ext ok_db=""
    if rc_role_ready "$work" && rc_super postgres "create database \"$scratch\" template template0 owner $rc_role" >/dev/null; then
      ok_db=1
      # Extensions only a superuser may make, as the running database has them: the names come from there, not from the dump.
      for ext in $(rc_sql "select string_agg(extname, ' ') from pg_extension where extname <> 'plpgsql'" || true); do
        [[ $ext =~ ^[a-z0-9_]+$ ]] && rc_super "$scratch" "create extension if not exists \"$ext\"" > /dev/null || true
      done
    fi
    if [ -n "$ok_db" ] && rc_restore_dump "$work/database.dump" "$scratch" "$work/restore.log"; then
      rc_note database true "restored into a throwaway database"
      local live_mig back_mig live_tables back_tables t live_n back_n empty=""
      live_mig=$(rc_sql "select max(name) from schema_migrations") || live_mig=""
      back_mig=$(rc_check "$scratch" "select max(name) from public.schema_migrations") || back_mig=""
      if [ -n "$back_mig" ] && [[ ! "$back_mig" > "$live_mig" ]]; then
        rc_note schema true "backup at ${back_mig%%_*}, running ${live_mig%%_*}"
      else
        rc_note schema false "backup at ${back_mig:-none}, running $live_mig"
      fi
      live_tables=$(rc_sql "select count(*) from pg_tables where schemaname = 'public'") || live_tables=0
      back_tables=$(rc_check "$scratch" "select count(*) from pg_tables where schemaname = 'public'") || back_tables=0
      if [ "$back_mig" = "$live_mig" ] && [ "$back_tables" = "$live_tables" ] || { [ "$back_mig" != "$live_mig" ] && [ "${back_tables:-0}" -gt 0 ]; }; then
        rc_note tables true "$back_tables of $live_tables tables"
      else
        rc_note tables false "$back_tables of $live_tables tables"
      fi
      # The portal's main tables, and the operator's (platform): where the running one has rows, the backup's has.
      # A table the running database can't read or doesn't have there (not moved yet) is skipped.
      for t in public.tenants public.users public.accounts public.courses public.schema_migrations platform.platform_settings platform.pricing_plans; do
        live_n=$(rc_sql "select case when to_regclass('$t') is null then -1 else (select count(*) from $t) end") || live_n=-1
        [ "$live_n" -gt 0 ] || continue
        back_n=$(rc_check "$scratch" "select case when to_regclass('$t') is null then 0 else (select count(*) from $t) end") || back_n=0
        [ "${back_n:-0}" -gt 0 ] || empty="$empty ${t#public.}"
      done
      if [ -z "$empty" ]; then rc_note rows true "the main tables have rows"; else rc_note rows false "empty in the backup:$empty"; fi
      rc_schema_checks "$scratch"
    else
      rc_note database false "the dump didn't restore: $(grep -i error "$work/restore.log" | grep -viE 'already exists|errors ignored' | head -1 | tr -cd '[:alnum:] ._:/-' | cut -c1-200)"
    fi
  fi

  # Files: up to five of the storage and one of the Git area, unchanged for two days (so in the backup).
  local storage samples=() f erasure_file
  storage=$(setting STORAGE_DIR)
  if [ -n "$storage" ] && [ -d "$storage" ]; then
    while IFS= read -r f; do samples+=("$f"); done < <(find "$storage" -type f -mtime +2 2>/dev/null | shuf -n 5)
  fi
  if [ -d /srv/academy-git ]; then
    while IFS= read -r f; do samples+=("$f"); done < <(find /srv/academy-git -type f -mtime +2 2>/dev/null | shuf -n 1)
  fi
  erasure_file=$(erasure_log_path 2>/dev/null || true)
  [ -n "$erasure_file" ] && [ -f "$erasure_file" ] && samples+=("$erasure_file")
  if [ ${#samples[@]} -gt 0 ]; then
    local result=0 same=0 differ=0 total=0
    (
      RESTORE_DUMP=$work/database.dump RESTORE_TARGET=$work/files
      # shellcheck disable=SC1090
      . "$config"
      rc_system_commands
      [ -n "${RESTORE_FILES_CMD:-}" ] || { echo "${rc_missing:-RESTORE_FILES_CMD} is not set"; exit 3; }
      "${cmd_env[@]}" "${rc_pass[@]}" bash -c "$RESTORE_FILES_CMD" restore-check "${samples[@]}" 9>&- 8>&-
    ) > "$work/files.log" 2>&1 || result=$?
    if [ "$result" = 3 ]; then
      rc_note files false "$(tail -1 "$work/files.log" | tr -cd '[:alnum:] ._:/-' | cut -c1-200) in $(restore_check_config)"
    else
      for f in "${samples[@]}"; do
        [ "$f" = "$erasure_file" ] && continue
        total=$((total + 1))
        if [ -f "$work/files$f" ] && cmp -s "$f" "$work/files$f"; then same=$((same + 1)); else differ=$((differ + 1)); fi
      done
      if [ "$total" -gt 0 ] && [ "$differ" = 0 ]; then rc_note files true "$same of $total sample files identical"; else rc_note files false "$same of $total sample files identical"; fi
      if [ -n "$erasure_file" ] && [ -f "$erasure_file" ]; then
        if [ -f "$work/files$erasure_file" ] && [ "$(wc -l < "$work/files$erasure_file")" -le "$(wc -l < "$erasure_file")" ]; then
          rc_note erasures true "the erasure log's file is in the backup"
        else
          rc_note erasures false "the erasure log's file did not come back"
        fi
      fi
    fi
  else
    rc_note files true "no files here to compare"
  fi

  # How old the backup is, where the service can say.
  local taken="" at="" age
  taken=$(
    # shellcheck disable=SC1090
    . "$config"
    rc_system_commands
    [ -z "${RESTORE_BACKUP_TIME_CMD:-}" ] || "${cmd_env[@]}" "${rc_pass[@]}" bash -c "$RESTORE_BACKUP_TIME_CMD" 2>/dev/null 9>&- 8>&- | head -1
  ) || taken=""
  [ -n "$taken" ] && at=$(date -u -d "$taken" +%s 2>/dev/null) || at=""
  if [ -n "$at" ]; then
    age=$(( ($(date -u +%s) - at) / 3600 ))
    if [ "$age" -le 48 ]; then rc_note age true "$age hours old"; else rc_note age false "$age hours old"; fi
    taken="'$(date -u -d "@$at" +%FT%TZ)'"
  else
    [ -z "$taken" ] || rc_note age false "the backup's time could not be read"
    taken=null
  fi

  # Nothing brought back stays: the throwaway database and the files go now, and the trap checks again.
  rc_super postgres "drop database if exists \"$scratch\" with (force)" >/dev/null || true
  rm -rf "$work/files" "$work/database.dump"
  if [ "$(rc_super postgres "select count(*) from pg_database where datname = '$scratch'")" = 0 ] && [ ! -e "$work/files" ]; then
    rc_note cleanup true "the copy brought back is deleted"
  else
    rc_note cleanup false "the throwaway database or the files could not be deleted"
  fi

  status=passed
  [ -z "$rc_failed" ] || status=failed
  local list
  list=$(IFS=,; printf '%s' "${rc_checks[*]}")
  rc_sql "update restore_checks set status = '$status', finished_at = now(), backup_taken_at = $taken, checks = jsonb_build_array($list) where id = '$id'" >/dev/null ||
    fail "restore check $id: $status, but the result couldn't be saved"
  log "Restore check $id: $status"
  [ "$status" = passed ]
}

# The monthly timer, where the settings file is there; without it none. Switched off in the console, the
# timer's run ends at once (restore_check), so the switch works without a deploy.
restore_check_timer() {
  local dir=$1 unit=/etc/systemd/system/academy-restore-check
  if [ -f "$(restore_check_config)" ]; then
    sed "s#__ACADEMY_DIR__#$dir#g" "$dir/deploy/academy-restore-check.service" > "$unit.service.new"
    cp "$dir/deploy/academy-restore-check.timer" "$unit.timer.new"
    local changed=""
    for f in service timer; do
      if cmp -s "$unit.$f.new" "$unit.$f"; then rm -f "$unit.$f.new"; else mv "$unit.$f.new" "$unit.$f"; changed=1; fi
    done
    [ -z "$changed" ] || systemctl daemon-reload
    systemctl enable --quiet --now academy-restore-check.timer 9>&- || warn "the restore check's timer could not be enabled" 2>&1
    echo "restore check: monthly, next $(systemctl show -p NextElapseUSecRealtime --value academy-restore-check.timer 2>/dev/null)"
  elif [ -f "$unit.timer" ]; then
    systemctl disable --now --quiet academy-restore-check.timer 9>&- || true
    rm -f "$unit.service" "$unit.timer"
    systemctl daemon-reload
    echo "restore check: off ($(restore_check_config) is gone)"
  else
    echo "restore check: no timer (no $(restore_check_config), docs/backups.md)"
  fi
}
