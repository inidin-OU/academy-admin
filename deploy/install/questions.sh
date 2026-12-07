# shellcheck shell=bash
# The questions of the native installation (install.sh, read before its main runs): the platform's time zone,
# every answer of ask_everything, the data folder and the private network, and where the portal's settings are.
# Its own file so install.sh keeps only the order of the steps; the functions are as they were there.

# ── The answers ─────────────────────────────────────────────────────────

# The platform's time zone (the portal's ADR 0535): the clock of the platform's own processes, the same as the
# portal's. The console sets it itself for Node and its database sessions; nothing on this server changes. By
# default the portal's on this machine (its settings), else Europe/Paris.
ask_platform_zone() {
  local portal_zone=""
  [ -z "${PORTAL_ENV:-}" ] || portal_zone=$(setting "$PORTAL_ENV" PLATFORM_TIME_ZONE)
  answer PLATFORM_TIME_ZONE "The platform's time zone, an IANA name such as Europe/Paris (the same as the portal's)" "${portal_zone:-Europe/Paris}"
  if [ "$PLATFORM_TIME_ZONE" != UTC ] && { ! [[ $PLATFORM_TIME_ZONE =~ ^[A-Z][A-Za-z_+-]*(/[A-Za-z0-9_+-]+){1,2}$ ]] || [[ $PLATFORM_TIME_ZONE == Etc/* ]]; }; then
    fail "PLATFORM_TIME_ZONE is an IANA time zone such as Europe/Paris (no abbreviations like CET, no offsets)"
  fi
}

# The CI's end-to-end tests only (the portal's infra/ci/installer-e2e.sh on Gitea, its
# infra/ci/public-install-e2e.sh on GitHub): INSTALL_CI_TEST=yes in the answers skips what a test machine
# can't have, the internet's DNS for the hosts and direct outgoing connections (the runners go through a
# proxy). It needs both, the answer and the CI's own environment (ACADEMY_INSTALL_CI_TEST=1, and
# GITEA_ACTIONS=true or GITHUB_ACTIONS=true, the runner's own mark): one without the other stops the installation.
# It is never kept: taken out of the environment at once (so nothing started later inherits it) and
# written into no file. As in the portal's install.sh.
CI_TEST=""
ci_test_guard() {
  local answer=${INSTALL_CI_TEST:-} env=${ACADEMY_INSTALL_CI_TEST:-} runner=""
  unset INSTALL_CI_TEST ACADEMY_INSTALL_CI_TEST
  [ -n "$answer" ] || [ -n "$env" ] || return 0
  case "${GITEA_ACTIONS:-}:${GITHUB_ACTIONS:-}" in true:* | *:true) runner=true ;; esac
  if [ "$answer" != yes ] || [ "$env" != 1 ] || [ "$runner" != true ]; then
    fail "INSTALL_CI_TEST is the CI's end-to-end test only: it takes INSTALL_CI_TEST=yes in the answers and ACADEMY_INSTALL_CI_TEST=1 and GITEA_ACTIONS=true or GITHUB_ACTIONS=true in the environment together. Remove it on a real server"
  fi
  CI_TEST=1
  warn "CI TEST: the DNS and outgoing checks are skipped (never on a real server)"
}

ask_everything() {
  local base
  APP_DIR=${APP_DIR:-/opt/academy/admin}
  CONFIG_DIR=${CONFIG_DIR:-/etc/academy/admin}
  BACKUP_DIR=${BACKUP_DIR:-/var/backups/academy/admin}
  ENV_FILE=$CONFIG_DIR/admin.env
  DEPLOY_CONFIG=$CONFIG_DIR/deploy.env
  # An installed console: its own settings are the defaults (install.sh --db-setup later on).
  # shellcheck disable=SC1090
  if [ -f "$DEPLOY_CONFIG" ]; then
    local key
    for key in PORTAL_ENV ADMIN_HOST CERT_EMAIL ADMIN_FIRST_EMAIL; do
      [ -n "${!key:-}" ] || printf -v "$key" '%s' "$(setting "$DEPLOY_CONFIG" "$key" | tr -d "\"'")"
    done
  fi
  # A portal installed before the console (an older installation): its settings, where they are.
  PORTAL_ENV=${PORTAL_ENV:-$(default_portal_env)}
  if [ -r "$PORTAL_ENV" ]; then
    echo "the portal's settings: $PORTAL_ENV"
  else
    echo "no portal on this server yet ($PORTAL_ENV): the console is installed first, alone"
    PORTAL_ENV=""
  fi
  # The database: as the answers say (or where the portal's settings say it is); the same questions as --db-setup.
  db_defaults "$PORTAL_ENV"
  db_questions
  base=${BASE_DOMAIN:-$(answer_saved BASE_DOMAIN)}
  base=${base:-$( [ -z "$PORTAL_ENV" ] || setting "$PORTAL_ENV" PUBLIC_WEB_URL | sed -E 's#^https?://##; s#[:/].*$##; s#^portal\.##')}
  answer ADMIN_HOST "The admin console's address (DNS name of this server)" "${base:+admin.$base}"
  # The portal API's address, for lab nodes and Slack (the portal's PUBLIC_API_URL, once it is there).
  PORTAL_API_HOST=${API_HOST:-$(answer_saved API_HOST)}
  PORTAL_API_HOST=${PORTAL_API_HOST:-$( [ -z "$PORTAL_ENV" ] || setting "$PORTAL_ENV" PUBLIC_API_URL | sed -E 's#^https?://##; s#[:/].*$##')}
  [ -n "$PORTAL_API_HOST" ] || PORTAL_API_HOST=${base:+api.$base}
  answer CERT_EMAIL "Email for Let's Encrypt (expiry notices)" "$(portal_cert_email)"
  answer AUTO_UPDATES "Apply the system's security updates automatically every day (yes or no)" yes
  # A new portal has no platform team yet, so the console would start without anyone who can sign in.
  answer ADMIN_FIRST_EMAIL "Email of the console's first administrator (signs in with a start password, then sets up a second step)"
  ask_platform_zone
  ask_data_dir
  ask_network
  export APP_DIR CONFIG_DIR BACKUP_DIR DB_HOST DB_PORT DB_NAME DB_SSLMODE DB_SSL_CA_FILE DB_ADMIN_USER DB_ADMIN_PASSWORD_FILE PORTAL_DB_ROLE
}

# The data folder (the portal's ADR 0447): a disk of its own for what the admin console keeps (its dumps, its
# build cache), so the system disk stays small. The folders keep their paths; deploy/data-dir.sh
# binds DATA_DIR<folder> there. The default: an earlier answer on this machine (deploy/answers.sh), else the one
# this machine has already (the portal's installer writes /etc/academy/data-dir.env), else /data when a disk is
# mounted there; "none" keeps everything on the system disk. The same question in every installer.
ask_data_dir() {
  local given=""
  [ ! -f /etc/academy/data-dir.env ] || given=$(setting /etc/academy/data-dir.env DATA_DIR | tr -d "\"'")
  [ -n "$given" ] || ! mountpoint -q /data 2>/dev/null || given=/data
  maybe DATA_DIR "The data folder, a disk of its own (e.g. /data; none keeps everything on the system disk)" "$given"
  case ${DATA_DIR:-} in none | -) DATA_DIR="" ;; esac
  DATA_DIR=${DATA_DIR%/}
  export DATA_DIR
}

# The data folder on this machine: new folders there, before anything writes into them.
data_folders() {
  [ -n "${DATA_DIR:-}" ] || { echo "data folder: none, everything on the system disk"; return 0; }
  log "Data folder $DATA_DIR (deploy/data-dir.sh)"
  bash "$here/deploy/data-dir.sh" apply "$DATA_DIR" || fail "the data folder $DATA_DIR couldn't take every folder (above); fix it and run again"
}

# This machine's private address: the first private IPv4 of hostname -I, else the first address.
private_address() {
  local a first=""
  for a in $(hostname -I 2>/dev/null); do
    [ -n "$first" ] || first=$a
    case $a in 10.* | 192.168.* | 172.1[6-9].* | 172.2[0-9].* | 172.3[01].*) echo "$a"; return ;; esac
  done
  echo "$first"
}

# The private addresses for /etc/academy/roles.env (the console is installed first, the portal's ADR
# 0449): academy-network makes this machine's firewall from it, the console's update its list of
# servers for the host probes (ADR 0001). A roles.env there already (a portal installed before) gives
# the defaults; the portal's and the lab nodes' installers add their roles later.
ROLES_FILE=${ACADEMY_ROLES_FILE:-/etc/academy/roles.env}
SIZING_FILE=${ACADEMY_SIZING_FILE:-/etc/academy/sizing.env}
ask_network() {
  local key a
  for key in $ROLES_KEYS; do
    [ -n "${!key+x}" ] || [ ! -f "$ROLES_FILE" ] || printf -v "$key" '%s' "$(setting "$ROLES_FILE" "$key" | tr -d "\"'")"
  done
  answer THIS_ADDR "This machine's private address (the one the other machines reach it by)" "$(private_address)"
  ADMIN_ADDRS=${ADMIN_ADDRS:-$THIS_ADDR}
  maybe PORTAL_ADDRS "The portal servers' private addresses (spaces between them; the portal comes after the console)" "$THIS_ADDR"
  maybe WEB_ADDRS "The website's servers' private addresses" "$THIS_ADDR"
  maybe DB_ADDRS "The database server's private address" "${DB_HOST:-}"
  maybe LAB_ADDRS "The lab nodes' private addresses (spaces between them)"
  # Media and TURN servers of their own (the portal's ADR 0480, 0484): the server status reads their probes.
  maybe LIVE_ADDRS "The media and TURN servers' private addresses, for the server status (spaces between them)"
  maybe ADMIN_SSH_FROM "Where SSH may come from (addresses or networks; empty: from anywhere)"
  answer SSH_PORT "SSH's port" 22
  for a in $THIS_ADDR $ADMIN_ADDRS $PORTAL_ADDRS $WEB_ADDRS $DB_ADDRS $LAB_ADDRS $LIVE_ADDRS; do
    [[ $a =~ ^[0-9a-fA-F.:]{2,45}$ ]] || fail "$a isn't an address (roles.env takes addresses, spaces between them)"
  done
  export ADMIN_ADDRS LIVE_ADDRS MONITOR_SERVERS LAB_NODES
}

# roles.env with this machine's role "admin" and the firewall tool (the copy in deploy/, the newest
# version stays); the firewall itself is loaded by hand: academy-network check, apply, confirm.
network_settings() {
  log "Network ($ROLES_FILE, academy-network)"
  write_roles_env "$ROLES_FILE" admin
  network_tool "$here/deploy/academy-network"
  echo "network: $ROLES_FILE; the firewall: sudo academy-network check, then apply, then confirm from a new SSH session"
}

# The host probe on this machine (ADR 0001), once the first update made the console's client
# certificate: the other servers get it with the same script (the install guide's step on the probes).
host_probe_here() {
  local cert=$CONFIG_DIR/host-probe/client.crt
  [ "${HOST_PROBE:-yes}" = yes ] || { echo "host probe: not set up here (HOST_PROBE=no)"; return 0; }
  [ -s "$cert" ] || { warn "host probe: no client certificate in $cert yet: sudo bash $here/deploy/host-probe/install.sh --client-cert $cert"; return 0; }
  log "The host probe on this machine (deploy/host-probe/install.sh)"
  bash "$here/deploy/host-probe/install.sh" --listen "$THIS_ADDR" --client-cert "$cert" ||
    warn "the host probe could not be set up here (above): sudo bash $here/deploy/host-probe/install.sh --listen $THIS_ADDR --client-cert $cert"
}

# The portal API's settings: where the portal's install.sh writes them.
default_portal_env() { echo /etc/Academy-api.env; }
