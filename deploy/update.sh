#!/usr/bin/env bash
# Updates the Academy admin console from this checkout (each repository installs from its own
# checkout): build here while the running version keeps serving, deliver only the
# runtime into APP_DIR, back up the console's schema, migrate, switch, check, and go back to the
# version before when anything fails.
#
#   sudo git -C <checkout> pull --ff-only && sudo <checkout>/deploy/update.sh
#                                    the checkout's HEAD, which must be origin/main's
#   sudo deploy/update.sh <commit>   that commit (on origin/main); the checkout stays on its branch
#   sudo deploy/update.sh rollback   back to the version before, which stays in APP_DIR
#   sudo deploy/update.sh portal-settings   copy the settings shared with the portal again (run by
#                                    install.sh and install.sh --portal-settings; an update doesn't),
#                                    the portal's mail into the console's Mail once (ADR 0002),
#                                    and its operator settings into platform_settings once
#
# install.sh set the installation up and runs this for the first version. Its settings:
# /etc/academy/admin/deploy.env (ACADEMY_ADMIN_DEPLOY), root only: APP_DIR, CONFIG_DIR, BACKUP_DIR,
# ADMIN_HOST, ADMIN_WEB_PORT, ADMIN_API_PORT, PORTAL_ENV, CERT_EMAIL, ADMIN_FIRST_EMAIL; ACADEMY_LEGACY_HOSTS, the old
# names that go to ADMIN_HOST for good (legacy_nginx), when set; ACADEMY_OFFICIAL_TIME=off (or on), which wins over
# deploy/time.conf (official_time).
#
# APP_DIR holds releases/<commit>/ (built code, production dependencies, static files: no source,
# tests, docs, Git or settings) and the links current and previous; two versions before the
# current one stay. The units run from current. Before each migration pg_dump saves the schemas
# `admin` and `platform` over the network, as the console's own role, into BACKUP_DIR (the last 5 stay). This
# script never connects as the database server's admin: the roles and their grants on the portal's
# tables are install.sh --db-setup's. That setup notes a hash of the role files it ran (deploy/
# database-role.sql, database-role-split.sql and db/platform-move.sql) on the schema admin; an update whose role files
# differ stops before it builds and asks for install.sh --db-setup first. New portal tables the
# console doesn't use need nothing. It doesn't read the portal's settings either: what the console
# shares with the portal comes over in an explicit step (portal-settings); only the portal's CONSOLE_KMS_KEY is
# taken over once, while the console has none (an installation whose portal came first).
#
# Git (the same in the portal's and the website's update.sh, the portal's ADR 0481): the operator pulls by hand,
# this never pulls, never fetches and never moves the branch, so it never asks for Git credentials. It compares
# with origin/main as the operator's git pull left it: it stops when the checkout is behind it ("git pull first")
# or has commits it hasn't, and builds a <commit> that is on it, then puts the checkout back on its branch. The shared keys (deploy/keys.sh) are made here and in install.sh only: one file each
# under /etc/academy/keys, read by the unit after admin.env; copies in admin.env are taken over once, then removed.

set -euo pipefail

# Status lines and the run's verdict (log, say, ok, warn, err, fail): deploy/ui.sh, ADR 0626.
# shellcheck source=deploy/ui.sh
declare -F ui_end >/dev/null || . "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/ui.sh"

# What a release holds: the build's output and what it needs to run, nothing else.
RUNTIME=(
  package.json pnpm-lock.yaml pnpm-workspace.yaml LICENSE
  apps/api/package.json apps/api/dist apps/api/migrations apps/api/sql
  apps/web/package.json apps/web/next.config.mjs apps/web/.next apps/web/public
)

main() {
  [ "$(id -u)" -eq 0 ] || fail "run as root (sudo)"
  config=${ACADEMY_ADMIN_DEPLOY:-/etc/academy/admin/deploy.env}
  [ -f "$config" ] || fail "no $config: install.sh sets the console up first"
  # shellcheck disable=SC1090
  . "$config"
  : "${APP_DIR:?APP_DIR in $config}" "${CONFIG_DIR:?CONFIG_DIR in $config}" "${BACKUP_DIR:?BACKUP_DIR in $config}"
  : "${ADMIN_HOST:?ADMIN_HOST in $config}" "${ADMIN_WEB_PORT:?}" "${ADMIN_API_PORT:?}"
  export PATH="${ACADEMY_PATH:+$ACADEMY_PATH:}$PATH:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
  command -v node > /dev/null || fail "node not found; set ACADEMY_PATH in $config"

  dir=$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)
  # shellcheck source=deploy/lib.sh
  . "$dir/deploy/lib.sh"
  env_file=$CONFIG_DIR/admin.env
  # Every node this deploy starts reads the settings and the shared keys' files (deploy/lib.sh node_env_files).
  mapfile -t node_env < <(node_env_files "$env_file")
  portal_env=${PORTAL_ENV:-}
  settings_changed=""
  api_url=http://127.0.0.1:$ADMIN_API_PORT
  web_url=http://127.0.0.1:$ADMIN_WEB_PORT
  [ -f "$env_file" ] || fail "no $env_file: install.sh sets the console up first"

  # One deploy at a time on this server (the portal's and the website's use the same lock).
  exec 9> /run/academy-deploy.lock
  flock -n 9 || fail "another deploy is running"
  # TLS 1.3 with the post-quantum key exchange at the edge (ADR 0030): a warning without OpenSSL 3.5.
  openssl_pq_notice
  # New folders onto the data folder before anything writes into them (the portal's ADR 0447); a
  # folder that still holds data on the system disk is named, it moves only with deploy/data-dir.sh move.
  bash "$dir/deploy/data-dir.sh" apply 9>&- || warn "the data folder couldn't take every folder (above; sudo deploy/data-dir.sh status)" 2>&1

  local request=${1:-}
  if [ "$request" = rollback ]; then rollback; exit $?; fi
  if [ "$request" = portal-settings ]; then portal_settings; exit $?; fi
  [ -z "$request" ] || [[ $request =~ ^[0-9a-f]{7,40}$ ]] || fail "usage: deploy/update.sh [commit|rollback|portal-settings]"

  cd "$dir"
  # git in the checkout, owned by whoever cloned it (safe.directory), also where its path has spaces.
  repo_git() { git -c safe.directory="$dir" "$@"; }
  [ -e .git ] || fail "$dir is not a git checkout"
  [ -z "$(repo_git status --porcelain --untracked-files=no)" ] || fail "the checkout has changes to tracked files: commit or reset them first"
  local current=""
  deploy_target "$request"
  [ -L "$APP_DIR/current" ] && current=$(basename "$(readlink "$APP_DIR/current")")
  log "Deploying $(repo_git log -1 --format='%h %s' "$commit")"
  [ -z "$current" ] || echo "running: ${current:0:12}"

  grants_current || fail "the console's database grants changed in this version (deploy/database-role*.sql): run sudo ./install.sh --db-setup first (the database server's admin), then this again"
  # The shared keys (deploy/keys.sh): the unit reads their files first; then the copies in admin.env are taken
  # over, what is missing is made, and the copies go. The API re-seals the mail settings with a new mail key at its start.
  local key_made="" keys=0
  log "The shared keys (${KEYS_DIR})"
  unit_key_files || fail "academy-admin-api.service can't read the key files (above): nothing was changed in the keys"
  make_keys "$env_file" "$portal_env" || keys=$?
  case $keys in
    0) key_made=1 ;;
    1) echo "CONSOLE_KMS_KEY and MAIL_SETTINGS_KEY: in their files in $KEYS_DIR" ;;
    *) fail "the shared keys (above): the update stops before it changes anything" ;;
  esac
  # The maintenance backup's script of this checkout, on every run (also when the version already runs).
  maintenance_tool "$dir/deploy/maintenance.sh" || warn "academy-maintenance could not be put in place (above): the maintenance backup runs from the checkout's deploy/maintenance.sh meanwhile" 2>&1
  # The server-wide settings of every update: the clock and the logs (ADR 0007). The logs' retention is the script
  # every server runs (deploy/host-probe/log-retention.sh, the portal's ADR 0666); it reads ACADEMY_LOG_RETENTION and
  # ACADEMY_LOG_DAYS from the settings above, else from the portal's or the website's deploy settings on this machine.
  official_time "$dir"
  log_retention || warn "the logs' retention could not be set (above)" 2>&1
  # The log shipper beside this machine's host probe (ADR 0052, the portal's ADR 0670), renewed where it is.
  [ ! -f "$dir/deploy/host-probe/log-ship.sh" ] || bash "$dir/deploy/host-probe/log-ship.sh" --install ||
    warn "the log shipper could not be renewed (above)" 2>&1
  move_tool "$dir" || warn "academy-move could not be put in place (above)" 2>&1
  sizing_tools "$dir" || warn "the sizing tools could not be put in place (above)" 2>&1
  restore_check_tool "$dir" || warn "the restore check could not be put in place (above): it stays as it was" 2>&1
  if [ "$current" = "$commit" ] && [ -z "${ACADEMY_FORCE:-}" ] && healthy; then
    echo "already running and healthy"
    nginx_site "$ADMIN_HOST" "$ADMIN_WEB_PORT" "$ADMIN_API_PORT"
    legacy_nginx "$ADMIN_HOST"
    admin_pq_tls "$ADMIN_HOST"
    maintenance_page "$ADMIN_HOST"
    maintenance_state || warn "the maintenance page's state writer could not be set up (above)" 2>&1
    if host_probe || [ -n "$key_made" ]; then
      log "Restarting academy-admin-api.service (host probes or a new shared key)"
      systemctl restart academy-admin-api.service 9>&-
      healthy || fail "the API doesn't answer after the restart"
    fi
    inventory
    first_staff
    exit 0
  fi
  # The dump before the migration needs a pg_dump as new as the database server: checked before the build.
  pg_client || fail "no PostgreSQL client for the database server here (above): nothing was changed"
  # Node stays as it is: install.sh laid it out once, keeping it current is the server operation's, and an
  # update deploys only code (the portal's ADR 0565, ADR 0025 here).
  pnpm=$(find_pnpm) || fail "pnpm not found (corepack enable)"
  build || fail "the build failed; the running version is untouched"
  # The database past this machine only with its certificate checked (portal ADR 0615): the new API refuses
  # anything else. A URL beside the server's CA is set to sslmode=verify-full; any other stops here.
  node "$dir/apps/api/dist/db-tls-cli.js" "$env_file" 9>&- ||
    fail "the database settings (above) would stop the new API; the running version is untouched"
  deliver "$commit" || fail "the release could not be put into $APP_DIR; the running version is untouched"
  backup "$commit" || fail "the backup of the schemas admin and platform failed (above); nothing was migrated"
  migrate "$commit" || fail "the migration failed; the running version is untouched (the backup: $last_backup)"
  # The servers it reads and its probe client certificate, before the switch restarts the API.
  host_probe || true
  # The firewall tool, where this machine has one: the newest copy of the console's and the portal's
  # stays (it is loaded by hand: academy-network apply, then confirm).
  [ ! -x /usr/local/sbin/academy-network ] || network_tool "$dir/deploy/academy-network"
  network_status
  # nginx for the host, its certificate and the maintenance page of the version about to run, before
  # the switch (on a first run the server block comes first, so the page's include has a place).
  nginx_site "$ADMIN_HOST" "$ADMIN_WEB_PORT" "$ADMIN_API_PORT"
  legacy_nginx "$ADMIN_HOST"
  admin_pq_tls "$ADMIN_HOST"
  maintenance_page "$ADMIN_HOST"
  if switch_to "$commit" && healthy; then
    log "Running $(repo_git log --oneline -1 "$commit")"
    maintenance_state || warn "the maintenance page's state writer could not be set up (above)" 2>&1
    prune
    inventory
    first_staff
    exit 0
  fi
  log "The new version doesn't answer"
  if [ -n "$current" ] && [ -d "$APP_DIR/releases/$current" ]; then
    switch_to "$current" && healthy && fail "$commit failed; $current runs again (the schema stays migrated; its backup: $last_backup)"
  fi
  fail "$commit failed; look at: journalctl -u academy-admin-api -u academy-admin"
}

# The steps of main live in deploy/update/, one file per part of the update, in the order they were in this file.
# They are read here, before main runs, so the whole update is parsed before it starts (as when it was one file:
# see the last line); the path comes from this file's own place, never from the working directory.
# shellcheck source=deploy/update/target-settings.sh
. "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/update/target-settings.sh"

# shellcheck source=deploy/update/build-tools.sh
. "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/update/build-tools.sh"

# shellcheck source=deploy/update/release.sh
. "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/update/release.sh"

# shellcheck source=deploy/update/sites-staff.sh
. "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/update/sites-staff.sh"

# The logs' retention, the same file on every server of the installation (the portal's ADR 0666).
# shellcheck source=deploy/host-probe/log-retention.sh
. "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/host-probe/log-retention.sh"

# Parsed in full before it runs, so a deploy that updates this file can't change it mid-run.
main "$@"; exit $?
