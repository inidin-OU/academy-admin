#!/usr/bin/env bash
# The maintenance backup and its restore: the console's (ADR 0005 of the console; ADR 0284 and 0458 of
# the portal). deploy/update.sh puts this file in /usr/local/sbin/academy-maintenance, where the
# portal's "update.sh maintenance-backup|maintenance-restore <id>" finds it too.
#
#   sudo academy-maintenance backup <window id>           the backup of a locked maintenance window
#   sudo academy-maintenance restore <backup id> [--with-admin]
#                                                         puts that backup back while the same window is locked
#   sudo academy-maintenance list                         the backups on this server
#
# Both refuse unless the window is locked in the database: while it is, nothing in the portal writes,
# so the backup is the whole state and a restore loses nothing. What a backup holds, each schema dumped
# with the database role that owns it, never with a role that can read the others (no BYPASSRLS role,
# no superuser: the console's ADR 0005, "Security review"):
#   - database.dump   the portal's schema `public`, as the portal's role (its DATABASE_URL), if a portal
#                     is installed here;
#   - platform.dump   the operator's tables, as the console's role (its DATABASE_URL);
#   - admin.dump      the console's own tables (team, sessions, audit, probes), as the console's role;
#   - git.tar.gz      the repositories of the lab and the courses (/srv/academy-git), with a portal;
#   - storage/        the files (the portal's STORAGE_DIR) as a snapshot of hard links to the one before:
#                     only what changed takes room;
#   - backup.env      each dump's SHA-256, the size, and the commits that ran (portal, console, website).
# The website's schema `site` is not part of it (it keeps running, and its own role owns it).
# The dumps and the archive are sealed like the stored files (the portal's ADR 0448): under the file
# key, through the CLI of the installed portal. Without a portal (a console installed alone), or where
# the portal's CLI can't seal, they are sealed with the console's own key (CONSOLE_KMS_KEY, the console's
# dump-seal-cli.js); a dump that neither can seal is removed and the backup fails: none stays unsealed.
# Kept under /var/backups/academy/maintenance (ACADEMY_MAINTENANCE_DIR), root only, the newest three,
# none older than 12 months (the privacy policy).
#
# A restore takes a copy of what it replaces first (<backup>/before-restore-<time>/, sealed like the
# backup), then puts the schemas back one after the other: `platform` and, only with --with-admin, `admin`
# (as the console's role), then `public` (as the portal's), each in one transaction, all of it or
# nothing. If a later schema fails, the earlier ones go back from the copy; nothing is dropped for good.
# `admin` is left alone by default: the console keeps running during a lock and its log only grows
# (the audit table refuses changes), so a restore must not turn it back. --with-admin is for a new
# server, where there is no log to keep. A restore then migrates the console forward to its running
# release, and starts it; the portal stays stopped when its code is not the backup's.
#
# Run on the server where the console is installed (its settings, /etc/academy/admin/deploy.env) and,
# if there is one, the portal (its settings named by PORTAL_ENV there, else /etc/Academy-api.env).
# For the tests: ACADEMY_MAINTENANCE_DIR, ACADEMY_ADMIN_DEPLOY, ACADEMY_ADMIN_ENV, ACADEMY_PORTAL_DIR,
# ACADEMY_PORTAL_SERVICES, ACADEMY_DEPLOY_LOCK, ACADEMY_MAINTENANCE_TEST (no root needed).

set -uo pipefail

# What a backup holds, and what it leaves out on purpose. test/maintenance-backup.test.ts fails when
# a schema of the database is in neither list.
BACKUP_SCHEMAS="public platform admin"
EXCLUDED_SCHEMAS="site"

# Status lines and the run's verdict: deploy/ui.sh (ADR 0626). Installed elsewhere without it, the plain lines.
# shellcheck source=deploy/ui.sh
if declare -F ui_end >/dev/null; then :; elif [ -r "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/ui.sh" ]; then . "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/ui.sh"; else
  log() { printf '\n== %s\n' "$*"; }; say() { printf '%s\n' "$*"; }; ok() { printf 'OK  %s\n' "$*"; }
  warn() { printf '!! %s\n' "$*" >&2; }; err() { warn "$@"; }; fail() { printf '\n!! %s\n' "$*" >&2; exit 1; }; die() { fail "$@"; }
  ui_on_exit() { trap "$1" EXIT; }; ui_end() { :; }
fi

# The last value of a setting in an env file ("" when it isn't there or the file is missing).
setting() { [ -f "$1" ] || return 0; sed -n "s/^$2=//p" "$1" | tail -1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"; }

# Parts of a postgres:// address: url_part <host|port|db|user|password> <url>.
url_part() {
  case $1 in
    host) printf '%s' "$2" | sed -E 's#^[a-z]+://([^@]*@)?([^:/?]+).*#\2#' ;;
    port) local p; p=$(printf '%s' "$2" | sed -nE 's#^[a-z]+://([^@]*@)?[^:/?]+:([0-9]+)/.*#\2#p'); printf '%s' "${p:-5432}" ;;
    db) printf '%s' "$2" | sed -E 's#^.*/([^/?]+)(\?.*)?$#\1#' ;;
    user) printf '%s' "$2" | sed -nE 's#^[a-z]+://([^:@/]+)(:[^@]*)?@.*#\1#p' ;;
    password) printf '%s' "$2" | sed -nE 's#^[a-z]+://[^:@/]+:([^@]*)@.*#\1#p' ;;
  esac
}

# The PostgreSQL container that serves a port on this machine ("" if none, or more than one and none on it).
postgres_container() {
  local port=$1
  command -v docker >/dev/null || return 0
  docker ps --format '{{.Names}}|{{.Image}}|{{.Ports}}' 9>&- 2>/dev/null | awk -F'|' -v p=":$port->" '
    $2 ~ /postgres|pgvector/ { n++; only = $1; if (index($3, p)) { print $1; found = 1; exit } }
    END { if (!found && n == 1) print only }'
}

# --- Settings ---------------------------------------------------------------------------------------

# Globals: admin_env, admin_url, admin_app (the console's release folder), portal_env, portal_url,
# portal_there, portal_dir, portal_cli, api_url, web_url.
load_settings() {
  local config=${ACADEMY_ADMIN_DEPLOY:-/etc/academy/admin/deploy.env} candidate
  [ -f "$config" ] || fail "no $config: the console isn't installed here (install.sh)"
  # The console's own settings (read, not run): APP_DIR, CONFIG_DIR, ADMIN_API_PORT, PORTAL_ENV.
  local config_dir
  admin_app=$(setting "$config" APP_DIR)
  config_dir=$(setting "$config" CONFIG_DIR)
  [ -n "$admin_app" ] && [ -n "$config_dir" ] || fail "APP_DIR and CONFIG_DIR are missing in $config"
  admin_env=${ACADEMY_ADMIN_ENV:-$config_dir/admin.env}
  admin_api_port=$(setting "$config" ADMIN_API_PORT)
  admin_api_port=${admin_api_port:-4100}
  PORTAL_ENV=$(setting "$config" PORTAL_ENV)
  admin_url=$(setting "$admin_env" DATABASE_URL)
  [ -n "$admin_url" ] || fail "no DATABASE_URL in $admin_env: the console's database isn't known here"
  admin_db_ca=$(setting "$admin_env" DATABASE_SSL_CA_FILE)

  # The portal, if it is installed: its settings (the role that owns `public`), its runtime, its services.
  portal_env=${PORTAL_ENV:-}
  [ -n "$portal_env" ] || { [ ! -r /etc/Academy-api.env ] || portal_env=/etc/Academy-api.env; }
  portal_url="" portal_there="" portal_dir="" portal_cli="" portal_db_ca=""
  if [ -n "$portal_env" ] && [ -r "$portal_env" ]; then
    # ACADEMY_PORTAL_DATABASE_URL: the portal's settings were copied from another server.
    portal_url=${ACADEMY_PORTAL_DATABASE_URL:-$(setting "$portal_env" DATABASE_URL)}
    portal_db_ca=$(setting "$portal_env" DATABASE_SSL_CA_FILE)
  fi
  if [ -n "$portal_url" ] && [ "$(q portal "select to_regclass('public.accounts') is not null" 2>/dev/null || true)" = t ]; then
    portal_there=yes
    local portal_config=${ACADEMY_PORTAL_DEPLOY:-/etc/academy-portal-deploy.env} app
    app=$(setting "$portal_config" APP_DIR)
    portal_dir=${ACADEMY_PORTAL_DIR:-}
    for candidate in "$portal_dir" "${app:+$app/current}" /opt/academy/portal/current; do
      [ -n "$candidate" ] && [ -d "$candidate" ] && { portal_dir=$candidate; break; }
    done
    [ -n "$portal_dir" ] && [ -f "$portal_dir/apps/api/dist/storage/dump-seal-cli.js" ] && portal_cli=$portal_dir/apps/api/dist/storage/dump-seal-cli.js
    api_url=$(setting "$portal_config" ACADEMY_API_URL)
    api_url=${api_url:-http://127.0.0.1:4000}
    web_url=$(setting "$portal_config" ACADEMY_WEB_URL)
    web_url=${web_url:-http://127.0.0.1:3000}
  else
    portal_url=""
  fi
}

# --- Database access: each schema as the role that owns it ------------------------------------------

role_url() { if [ "$1" = admin ]; then printf '%s' "$admin_url"; else printf '%s' "$portal_url"; fi; }

# A command with libpq's connection settings from a postgres:// address (the password in its
# environment, never an argument), and the database server's CA when the settings name one.
db_env() {
  local url=$1 ca=$2
  shift 2
  (
    export PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD PGSSLMODE
    PGHOST=$(url_part host "$url") PGPORT=$(url_part port "$url") PGUSER=$(url_part user "$url") PGPASSWORD=$(url_part password "$url")
    PGDATABASE=$(url_part db "$url")
    PGSSLMODE=$(printf '%s' "$url" | sed -nE 's#.*[?&]sslmode=([a-z-]+).*#\1#p')
    PGSSLMODE=${PGSSLMODE:-require}
    if [ -n "$ca" ]; then export PGSSLMODE=verify-full PGSSLROOTCERT=$ca; fi
    exec "$@"
  )
}

# The container of a database on this machine, "" for one on another server (or when told not to).
db_container() {
  case $(url_part host "$1") in 127.0.0.1 | localhost | ::1) ;; *) return 0 ;; esac
  [ -z "${ACADEMY_MAINTENANCE_NO_CONTAINER:-}" ] || return 0
  postgres_container "$(url_part port "$1")"
}

# A PostgreSQL client tool as the role of the address (admin: the console's, portal: the portal's),
# connected to its database: in the database's container when it runs here (the tool then has the
# server's version), else on this machine. pgx <admin|portal> <tool> <arguments…>
pgx() {
  local role=$1 tool=$2 url container ca
  shift 2
  url=$(role_url "$role")
  if [ "$role" = admin ]; then ca=$admin_db_ca; else ca=$portal_db_ca; fi
  container=$(db_container "$url")
  if [ -n "$container" ]; then
    PGPASSWORD=$(url_part password "$url") docker exec -i -e PGPASSWORD "$container" "$tool" -U "$(url_part user "$url")" -d "$(url_part db "$url")" "$@" 9>&-
  else
    pg_tool "$url" "$ca" "$tool" || return 127
    db_env "$url" "$ca" "$pg_tool_path" "$@" 9>&-
  fi
}

# A tool that doesn't connect (pg_restore writing SQL), where the connection's tools are.
pgx_offline() {
  local role=$1 tool=$2 container url ca
  shift 2
  url=$(role_url "$role")
  container=$(db_container "$url")
  if [ -n "$container" ]; then
    docker exec -i "$container" "$tool" "$@" 9>&-
  else
    if [ "$role" = admin ]; then ca=$admin_db_ca; else ca=$portal_db_ca; fi
    pg_tool "$url" "$ca" "$tool" || return 127
    "$pg_tool_path" "$@" 9>&-
  fi
}

# The client tool for a database server outside a container, into pg_tool_path. pg_dump refuses a server newer
# than itself, and pg_restore a dump of a newer pg_dump: for these two the newest client on this machine counts, and
# it must be of the server's major version or later (the server is asked once per address). Each version has its
# tools in a folder of its own, off the PATH: /usr/lib/postgresql/<major>/bin on Debian and Ubuntu,
# /usr/pgsql-<major>/bin from the PostgreSQL project's RPMs; without one of those, the tool on the PATH. psql of any
# version runs the queries. pg_tool <url> <ca> <tool>. ACADEMY_PG_DIRS (the folders to look in) is for the tests.
declare -A pg_dir_of=()
pg_tool() {
  local url=$1 ca=$2 tool=$3 key d m top=0 best="" psql=psql num major have
  for d in ${ACADEMY_PG_DIRS:-/usr/lib/postgresql/*/bin /usr/pgsql-*/bin}; do
    [ -x "$d/pg_dump" ] || continue
    m=$("$d/pg_dump" --version 2>/dev/null | sed -nE '1s/^[^0-9]*([0-9]+).*/\1/p')
    [ -n "$m" ] && [ "$m" -gt "$top" ] && { top=$m; best=$d; }
  done
  key=$(url_part host "$url"):$(url_part port "$url")
  if [ "$tool" != psql ] && [ -z "${pg_dir_of[$key]+x}" ]; then
    [ -z "$best" ] || [ ! -x "$best/psql" ] || psql=$best/psql
    num=$(db_env "$url" "$ca" "$psql" -X -qtA -c 'show server_version_num' 9>&- 2>/dev/null)
    # A server that doesn't say its version: the tools as found (the connection then says what is wrong).
    if [[ $num =~ ^[0-9]{5,6}$ ]] && [ "$top" -lt "$((num / 10000))" ]; then
      major=$((num / 10000))
      best=""
      have=$(pg_dump --version 2>/dev/null | sed -nE '1s/^[^0-9]*([0-9]+).*/\1/p')
      if [ -z "$have" ] || [ "$have" -lt "$major" ]; then
        warn "the database server runs PostgreSQL $major, and the newest pg_dump here is ${have:-none}: pg_dump refuses a newer server. Install postgresql-client-$major (Debian and Ubuntu; from apt.postgresql.org where the distribution has none) or postgresql$major (RHEL-like, from the PostgreSQL project's repository)"
        return 1
      fi
    fi
    pg_dir_of[$key]=$best
  fi
  if [ "$tool" = psql ]; then { [ -n "$best" ] && [ -x "$best/psql" ]; } || best=""; else best=${pg_dir_of[$key]}; fi
  pg_tool_path=${best:+$best/}$tool
  command -v "$pg_tool_path" >/dev/null || { err "$tool not found here: install the PostgreSQL client of the database server's version"; return 1; }
}

# One query's answer (unaligned, no headers). q <admin|portal> <sql>
q() { pgx "$1" psql -X -qtA -v ON_ERROR_STOP=1 -c "$2"; }

# --- The shared keys (the console's deploy/keys.sh) ------------------------------------------------

# CONSOLE_KMS_KEY and MAIL_SETTINGS_KEY from their files under /etc/academy/keys into the environment of what runs
# next (call it in a subshell): the portal's CLIs need them in production, and node takes the environment over a
# copy in an --env-file. Never from a settings file (one source per key). ACADEMY_KEYS_DIR is
# for the tests.
shared_keys_env() {
  local dir=${ACADEMY_KEYS_DIR:-/etc/academy/keys} v
  v=$(setting "$dir/console-kms-key.env" CONSOLE_KMS_KEY)
  [ -z "$v" ] || export CONSOLE_KMS_KEY="$v"
  v=$(setting "$dir/mail-settings-key.env" MAIL_SETTINGS_KEY)
  [ -z "$v" ] || export MAIL_SETTINGS_KEY="$v"
}

# --- Sealing (the portal's ADR 0448; without a portal the console's key) ---------------------------

seal_cli() {
  # No portal runtime, or one without the CLI (a checkout before its build): the portal seals nothing.
  [ -n "$portal_cli" ] || return 3
  (umask 077; shared_keys_env; cd "$portal_dir/apps/api" && node --env-file="$portal_env" dist/storage/dump-seal-cli.js "$@" >/dev/null) 9>&-
}
# The console's own CLI (src/dump-seal.ts, CONSOLE_KMS_KEY) from its running release: seal <file> <plain> | open <file> <out>.
console_seal_cli() {
  local api=$admin_app/current/apps/api
  [ -f "$api/dist/dump-seal-cli.js" ] || { err "the console's dump-seal-cli.js isn't in $api/dist"; return 1; }
  (umask 077; shared_keys_env; cd "$api" && node dist/dump-seal-cli.js "$@" >/dev/null) 9>&-
}
# Seals a file in place: with the portal's file key where the portal seals, else with the console's key. 1 when
# neither can: the file is removed then, and the caller stops, rather than keep an unsealed dump.
seal_file() {
  local f=$1 rc=0
  mv -f "$f" "$f.plain" || { rm -f "$f"; return 1; }
  seal_cli seal "$(dirname "$f")" "$(basename "$f")" "$f.plain" || rc=$?
  if [ "$rc" = 0 ]; then echo "$(basename "$f"): sealed (the portal's ADR 0448)"; return 0; fi
  [ "$rc" = 3 ] || warn "$(basename "$f") couldn't be sealed with the portal's file key: the console's key seals it" 2>&1
  if console_seal_cli seal "$f" "$f.plain"; then echo "$(basename "$f"): sealed with the console's key"; return 0; fi
  rm -f "$f" "$f.plain"
  warn "$(basename "$f") couldn't be sealed: removed, never kept unsealed" 2>&1
  return 1
}
# The file to read: a sealed one (AEF1 the portal's, ACD1 the console's) opened beside it (<file>.plain, root only;
# the caller removes it), or itself.
open_file() {
  local f=$1
  case $(head -c 4 "$f" 2>/dev/null) in
    AEF1) (umask 077; seal_cli open "$(dirname "$f")" "$(basename "$f")" "$f.plain") || { rm -f "$f.plain"; return 1; } ;;
    ACD1) console_seal_cli open "$f" "$f.plain" || { rm -f "$f.plain"; return 1; } ;;
    *) printf '%s' "$f"; return 0 ;;
  esac
  printf '%s' "$f.plain"
}

# --- Window and backup rows (platform.maintenance_windows, platform.maintenance_backups) ------------

# "yes" while the window is locked (begun, not ended or cancelled).
window_locked() {
  q admin "select case when exists (select 1 from platform.maintenance_windows where id = '$1' and ended_at is null and cancelled_at is null
    and least(locked_at, case when announced_at is not null then starts_at end) <= now()) then 'yes' else 'no' end"
}
# The row's change, as the console's role, which owns the table.
note() { q admin "$1" >/dev/null; }

# --- What ran ---------------------------------------------------------------------------------------

portal_commit() {
  [ -n "$portal_dir" ] || { echo none; return 0; }
  if [ -f "$portal_dir/.release/manifest.json" ]; then
    node -e 'process.stdout.write(require(process.argv[1]).commit)' "$portal_dir/.release/manifest.json" 2>/dev/null && return 0
  fi
  [ -e "$portal_dir/.git" ] && git -c safe.directory="$portal_dir" -C "$portal_dir" rev-parse HEAD 2>/dev/null && return 0
  echo unknown
}
console_commit() { cat "$admin_app/current/.commit" 2>/dev/null || echo unknown; }
# The commit of another repository on this server, if found: a setting, else the usual places
# (a release folder: its manifest; a checkout: its HEAD).
checkout_commit() {
  local d
  for d in "$@"; do
    [ -n "$d" ] || continue
    if [ -f "$d/.release/manifest.json" ]; then
      node -e 'process.stdout.write(require(process.argv[1]).commit)' "$d/.release/manifest.json" 2>/dev/null && return 0
    fi
    [ -d "$d/.git" ] || continue
    git -c safe.directory="$d" -C "$d" rev-parse HEAD 2>/dev/null && return 0
  done
  echo unknown
}

# --- The portal's services ----------------------------------------------------------------------------

# The systemd units that run from the portal's folder (API and web app, lab agent …).
portal_services() {
  if [ -n "${ACADEMY_PORTAL_SERVICES:-}" ]; then printf '%s' "$ACADEMY_PORTAL_SERVICES"; return 0; fi
  [ -n "$portal_dir" ] || return 0
  local real unit wd
  real=$(readlink -f "$portal_dir")
  systemctl list-units --type=service --all --no-legend --plain 2>/dev/null | awk '{print $1}' | while read -r unit; do
    wd=$(systemctl show -p WorkingDirectory --value "$unit" 2>/dev/null || true)
    case "$wd" in "$portal_dir" | "$portal_dir"/* | "$real" | "$real"/*) printf '%s ' "$unit" ;; esac
  done | sed 's/ $//'
}
# The API's unit: the one running from apps/api.
portal_api_unit() {
  local unit
  for unit in $1; do
    if [[ $(systemctl show -p WorkingDirectory --value "$unit" 2>/dev/null) == */apps/api ]]; then printf '%s' "$unit"; return 0; fi
  done
}

healthy() {
  local i
  for i in $(seq 1 30); do
    if curl -fsS -o /dev/null --max-time 5 "$1" && { [ -z "${2:-}" ] || curl -fsS -o /dev/null --max-time 10 "$2"; }; then return 0; fi
    sleep 2
  done
  return 1
}

# --- The backup ---------------------------------------------------------------------------------------

# One schema into a file (custom format) as the role that owns it.
dump_schema() {
  local role=$1 schema=$2 out=$3
  (umask 077; pgx "$role" pg_dump -Fc -n "$schema" > "$out") && [ -s "$out" ]
}

maintenance_backup() {
  local window=$1 root dir stamp id storage previous size portal admin site steps i schema failed="" role file
  [[ $window =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]] || fail "$window is not a maintenance window's id"
  [ "$(window_locked "$window")" = yes ] || fail "window $window isn't locked: a backup is only taken during a lock (Operations → Maintenance)"
  # The portal stops its background work when the lock begins; a course factory step cut off by it is
  # taken up again afterwards. Wait (at most ten minutes) until none is under way.
  steps=0
  if [ -n "$portal_there" ]; then
    for i in $(seq 1 40); do
      steps=$(q portal "select count(*) from kit_jobs where status = 'running' and locked_until > now()") || steps=0
      [ "$steps" = 0 ] && break
      [ "$i" = 1 ] && echo "waiting for $steps course factory steps to finish"
      sleep 15
    done
    [ "$steps" = 0 ] || warn "$steps course factory steps still marked running; they are taken up again after the maintenance" 2>&1
  else
    echo "no portal here: the backup holds the console's schemas only"
  fi
  root=$(maintenance_root)
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  dir=$root/$stamp
  install -d -m 700 "$root" "$dir"
  id=$(q admin "insert into platform.maintenance_backups (window_id, location) values ('$window', '$dir') returning id") || fail "the backup can't be noted in the database"
  log "Backup $id of window $window into $dir"

  local sums=() list=""
  for schema in $BACKUP_SCHEMAS; do
    if [ "$schema" = public ]; then
      [ -n "$portal_there" ] || continue
      role=portal file=$dir/database.dump
    else
      role=admin file=$dir/$schema.dump
    fi
    log "Database, schema $schema (as $([ "$role" = admin ] && echo the console || echo the portal)'s role)"
    dump_schema "$role" "$schema" "$file" || { failed="the dump of the schema $schema failed"; break; }
    sums+=("$schema=$(sha256sum "$file" | cut -d' ' -f1)")
    list="$list $schema"
    echo "$(basename "$file"): $(du -h "$file" | cut -f1), sha256 ${sums[-1]#*=}"
  done
  if [ -z "$failed" ] && [ -n "$portal_there" ] && [ -d /srv/academy-git ]; then
    log "Repositories (/srv/academy-git)"
    tar -C /srv -czf "$dir/git.tar.gz" academy-git || failed="the repositories couldn't be packed"
  fi
  if [ -z "$failed" ]; then
    # Sealed once the checksums (of the dumps as pg_dump wrote them) are taken.
    for schema in $list; do
      if [ "$schema" = public ]; then file=$dir/database.dump; else file=$dir/$schema.dump; fi
      seal_file "$file" || { failed="the dump of the schema $schema couldn't be sealed"; break; }
    done
    [ -n "$failed" ] || [ ! -f "$dir/git.tar.gz" ] || seal_file "$dir/git.tar.gz" || failed="the repositories' archive couldn't be sealed"
  fi
  if [ -z "$failed" ] && [ -n "$portal_there" ]; then
    storage=$(setting "$portal_env" STORAGE_DIR)
    if [ -n "$storage" ] && [ -d "$storage" ]; then
      command -v rsync >/dev/null || { dnf -y -q install rsync 9>&- 2>/dev/null || apt-get install -y -qq rsync 9>&- 2>/dev/null || true; }
      if command -v rsync >/dev/null; then
        previous=$(find "$root" -mindepth 2 -maxdepth 2 -name storage -type d ! -path "$dir/*" -printf '%T@ %p\n' 2>/dev/null | sort -n | tail -1 | cut -d' ' -f2-)
        log "Files ($storage)${previous:+, unchanged ones linked to $previous}"
        # shellcheck disable=SC2086
        rsync -a --delete ${previous:+--link-dest="$previous"} "$storage/" "$dir/storage/" 9>&- || failed="the files couldn't be copied"
      else
        failed="rsync is missing for the files"
      fi
    else
      echo "files: no local STORAGE_DIR here (an object store keeps its own); not part of the backup"
    fi
  fi
  if [ -n "$failed" ]; then
    # A failed backup keeps no unsealed dump or archive (those taken before the failure aren't sealed yet).
    for file in "$dir"/*.dump "$dir"/*.plain "$dir"/git.tar.gz; do
      [ ! -f "$file" ] || case $(head -c 4 "$file") in AEF1 | ACD1) ;; *) rm -f "$file" ;; esac
    done
    note "update platform.maintenance_backups set status = 'failed', finished_at = now(), error = '${failed//\'/}' where id = '$id'" || true
    fail "backup $id: $failed"
  fi

  portal=$(portal_commit)
  admin=$(console_commit)
  site=$(checkout_commit "${ACADEMY_SITE_DIR:-}" /opt/academy/site/current /srv/Academy /srv/academy /srv/academy-site)
  size=$(du -sb "$dir" | cut -f1)
  # What the database row says, kept beside the backup: a restore of platform writes it back.
  {
    printf 'window=%s\nschemas=%s\n' "$window" "${list# }"
    for schema in $list; do printf 'checksum_%s=%s\n' "$schema" "$(printf '%s\n' "${sums[@]}" | sed -n "s/^$schema=//p")"; done
    printf 'size=%s\nportal=%s\nadmin=%s\nsite=%s\nfinished=%s\n' "$size" "$portal" "$admin" "$site" "$(date -u +%FT%TZ)"
  } > "$dir/backup.env"
  # The row's checksum is the portal's dump's, or, without a portal, the platform dump's.
  local headline
  headline=$(sed -n 's/^checksum_public=//p' "$dir/backup.env")
  [ -n "$headline" ] || headline=$(sed -n 's/^checksum_platform=//p' "$dir/backup.env")
  note "update platform.maintenance_backups set status = 'done', finished_at = now(), size_bytes = $size, checksum = '$headline',
    commits = jsonb_build_object('portal', '$portal', 'admin', '$admin', 'site', '$site') where id = '$id'" ||
    fail "backup $id is complete in $dir, but the database row couldn't be updated"
  # The newest three stay, none older than 12 months (ADR 0316 of the portal, the privacy policy).
  find "$root" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' | sort -rn | tail -n +4 | cut -d' ' -f2- | while read -r old; do
    echo "removing the older backup $old"; rm -rf "$old"
  done
  find "$root" -mindepth 1 -maxdepth 1 -type d -mtime +365 ! -path "$dir" -print | while read -r old; do
    echo "removing the backup older than 12 months $old"; rm -rf "$old"
  done
  log "Backup $id done: $(du -sh "$dir" | cut -f1) in $dir (schemas:$list; portal $portal, console $admin, website $site)"
}

maintenance_root() { printf '%s' "${ACADEMY_MAINTENANCE_DIR:-/var/backups/academy/maintenance}"; }

# shellcheck source=deploy/maintenance/restore.sh
. "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/maintenance/restore.sh"

list_backups() {
  local root dir
  root=$(maintenance_root)
  [ -d "$root" ] || { echo "no backups in $root"; return 0; }
  for dir in $(find "$root" -mindepth 1 -maxdepth 1 -type d | sort -r); do
    [ -f "$dir/backup.env" ] || continue
    printf '%s  schemas: %s  size: %s  portal %s  console %s\n' "$dir" "$(sed -n 's/^schemas=//p' "$dir/backup.env" | sed 's/^$/public (old backup)/')" \
      "$(sed -n 's/^size=//p' "$dir/backup.env")" "$(sed -n 's/^portal=//p' "$dir/backup.env" | cut -c1-9)" "$(sed -n 's/^admin=//p' "$dir/backup.env" | cut -c1-9)"
  done
}

# The opened copies of sealed dumps: gone when this ends, whatever happens.
plain_files=()

main() {
  ui_on_exit 'for p in "${plain_files[@]:-}"; do [ -z "$p" ] || rm -f "$p"; done'
  local command=${1:-} arg=${2:-} flag=${3:-}
  case $command in
    backup | restore | list) ;;
    *) echo "usage: academy-maintenance backup <window id> | restore <backup id> [--with-admin] | list" >&2; exit 2 ;;
  esac
  [ "$(id -u)" -eq 0 ] || [ -n "${ACADEMY_MAINTENANCE_TEST:-}" ] || fail "run as root (sudo)"
  # SSH and sudo start with a minimal PATH: add the usual places.
  export PATH="${ACADEMY_PATH:+$ACADEMY_PATH:}$PATH:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
  [ -z "$flag" ] || [ "$command$flag" = restore--with-admin ] || fail "unknown option $flag"
  load_settings
  [ "$command" = list ] && { list_backups; exit 0; }
  # One deploy at a time on this server (the console's, the portal's and the website's use the same lock).
  exec 9> "${ACADEMY_DEPLOY_LOCK:-/run/academy-deploy.lock}"
  ! command -v flock >/dev/null || flock -n 9 || fail "a deploy is running: wait for it"
  if [ "$command" = backup ]; then
    maintenance_backup "$arg"
  else
    maintenance_restore "$arg" "${flag:+yes}"
  fi
}

main "$@"; exit $?
