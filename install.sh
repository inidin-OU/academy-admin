#!/usr/bin/env bash
# Installs the Academy admin console from this checkout (read docs/install.md first; each
# repository installs from its own checkout). The console is installed first, before the portal (the
# portal's ADR 0449): it makes the database, its own schemas `admin` and `platform` with the operator's
# tables, and the console's key CONSOLE_KMS_KEY the portal takes over. A portal installed before it
# (an older installation) is found and its shared settings are copied.
#
#   sudo ./install.sh                          asks every question
#   sudo ./install.sh --answers install.env    unattended (install.env.example describes the answers; may be
#                                              given more than once, a later file wins)
#   sudo ./install.sh --check [--answers …]    only the checks before an installation
#   sudo ./install.sh --db-setup [--answers …] only the database part (roles, schema, grants), idempotent; asks
#                                              the database questions only (deploy/db/ask.sh)
#   sudo ./install.sh --portal-settings        copy the settings shared with the portal again (and its mail, once)
#   sudo ./install.sh --docker …               Docker Compose beside the portal's Docker installation,
#   sudo ./install.sh --update                 updates it from this checkout as it is: git pull --ff-only first, --update
#                                              never pulls (docs/install.md, "With Docker")
#
# It checks the server, sets up the console's part of the database (deploy/db/setup.sh: with the
# database server's admin user, whose password is asked for and never stored), writes the console's
# settings into CONFIG_DIR (root only: its roles' passwords, the key for the team's authenticator
# secrets), the shared keys into /etc/academy/keys (deploy/keys.sh: the console makes them), builds
# here, delivers only the runtime into APP_DIR (releases/<commit>, current), and sets up systemd,
# nginx and its certificate. Every question goes through deploy/answers.sh: a second run (of this or
# another installer on the machine) shows the answers of the first. Updates:
# sudo git -C <checkout> pull --ff-only && sudo <checkout>/deploy/update.sh. An installation that
# exists is never overwritten.
set -euo pipefail

here=$(cd "$(dirname "$(readlink -f "$0")")" && pwd)
# shellcheck source=deploy/lib.sh
. "$here/deploy/lib.sh"
# answer and maybe, and what this machine's installers were told before (deploy/answers.sh, byte for byte the same
# in the portal's and the website's repositories).
# shellcheck source=deploy/answers.sh
. "$here/deploy/answers.sh"
# The questions of --db-setup and of the full installation, the same in both installers (deploy/db/ask.sh, byte for
# byte). Loaded when asked: this stub is replaced by the real one, which then runs.
db_questions() {
  # shellcheck source=deploy/db/ask.sh
  . "$here/deploy/db/ask.sh"
  db_questions
}
# Status lines and the run's verdict (log, say, ok, warn, err, fail): deploy/ui.sh, ADR 0626.
# shellcheck source=deploy/ui.sh
declare -F ui_end >/dev/null || . "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/deploy/ui.sh"

START_PASSWORDS=/root/academy-admin-start-passwords.txt
ENV_FILE=/etc/academy/admin/admin.env
# The Docker installation (as before the contract).
DOCKER_DIR=$here/docker
DOCKER_ENV=$DOCKER_DIR/.env
ADMIN_ENV=$DOCKER_DIR/admin.env
PSQL_IMAGE=pgvector/pgvector:0.8.7-pg18-trixie@sha256:ab49524d18df7200b74ac9a475e1db6297fc1eb57da4c214c63d10ecc4b754fa
# The PostgreSQL client installed here: the platform's database server runs PostgreSQL 18 (the portal's installer
# and Docker image set it up, PSQL_IMAGE above), and pg_dump refuses a server newer than itself. The server isn't
# asked here (its admin's password comes later, in deploy/db/setup.sh): deploy/update.sh pg_client compares the
# client with the version the server says before every build, and names the package when it doesn't fit.
PG_CLIENT_MAJOR=${PG_CLIENT_MAJOR:-18}

main() {
  local answers=() check="" db_only="" portal_settings="" update="" file
  while [ $# -gt 0 ]; do
    case $1 in
      --answers) answers+=("${2:?--answers needs a file}"); shift ;;
      --check) check=1 ;;
      --db-setup) db_only=1 ;;
      --portal-settings) portal_settings=1 ;;
      --docker) INSTALL_MODE=docker ;;
      --native) INSTALL_MODE=native ;;
      --update) update=1 ;;
      -h | --help) sed -n '2,26p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
      *) fail "unknown option $1 (--help)" ;;
    esac
    shift
  done
  [ "$(id -u)" -eq 0 ] || fail "run as root (sudo)"
  # sudo on RHEL keeps a PATH without /usr/local/bin, where Node from nodejs.org and npm's global
  # tools (corepack) go; deploy/update.sh adds it the same way.
  export PATH="$PATH:/usr/local/sbin:/usr/local/bin"
  cd "$here"
  if [ -n "$update" ]; then docker_update; exit 0; fi
  if [ ${#answers[@]} -gt 0 ]; then
    local mode=${INSTALL_MODE:-}
    for file in "${answers[@]}"; do
      [ -f "$file" ] || fail "no answers file $file"
      # shellcheck disable=SC1090
      set -a; . "$file"; set +a
    done
    # --docker or --native on the command line wins over the files.
    INSTALL_MODE=${mode:-${INSTALL_MODE:-}}
  fi
  ci_test_guard
  # Docker beside the portal's Docker installation: as before the contract. Looked for only for an installation
  # (--db-setup and --portal-settings are the native console's).
  if [ -z "$db_only$portal_settings" ]; then
    local given=${PORTAL_DIR:-}
    find_portal_dir
    if [ -z "${INSTALL_MODE:-}" ] && portal_docker; then INSTALL_MODE=docker; fi
    if [ -z "${INSTALL_MODE:-}" ] && [ "$PORTAL_DIR" != none ]; then
      if [ -n "$given" ]; then
        warn "PORTAL_DIR=$given holds no Docker installation of the portal (no deploy/docker/.env there): the console installs natively. For Docker: the portal's checkout in PORTAL_DIR, and --docker"
      else
        echo "no Docker installation of the portal found (no Docker Compose project of it on this machine, nothing in $PORTAL_DIR): the native installation. With the portal's Docker installation elsewhere: PORTAL_DIR=<its checkout> sudo ./install.sh --docker"
      fi
    fi
  fi
  if [ "${INSTALL_MODE:-native}" = docker ]; then
    docker_ask_everything
    docker_checks
    [ -z "$check" ] || { log "The checks passed: the server is ready for the admin console"; exit 0; }
    docker_install
    docker_summary
    exit 0
  fi
  INSTALL_MODE=native
  if [ -n "$portal_settings" ]; then
    local deploy_config=${CONFIG_DIR:-/etc/academy/admin}/deploy.env
    [ -f "$deploy_config" ] || fail "no $deploy_config: install the console first (sudo ./install.sh)"
    ACADEMY_ADMIN_DEPLOY=$deploy_config "$here/deploy/update.sh" portal-settings
    exit $?
  fi
  # --db-setup is the database setup and asks about the database only (deploy/db/ask.sh).
  if [ -n "$db_only" ]; then db_setup_only; exit 0; fi
  ask_everything
  checks
  [ -z "$check" ] || { log "The checks passed: the server is ready for the admin console"; exit 0; }
  install_native
  summary
}

# The steps of main live in deploy/install/, one file per part of the installation, in the order they were in
# this file. They are read here, before main runs, so the whole installer is parsed before it starts (as when it
# was one file); the path comes from this file's own place, never from the working directory.
# shellcheck source=deploy/install/questions.sh
. "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/deploy/install/questions.sh"

# shellcheck source=deploy/install/native.sh
. "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/deploy/install/native.sh"

# shellcheck source=deploy/install/docker-checks.sh
. "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/deploy/install/docker-checks.sh"

# shellcheck source=deploy/install/docker-install.sh
. "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/deploy/install/docker-install.sh"

# shellcheck source=deploy/install/helpers.sh
. "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/deploy/install/helpers.sh"


main "$@"
