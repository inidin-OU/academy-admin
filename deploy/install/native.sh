# shellcheck shell=bash
# The native installation (install.sh, read before its main runs): the checks before it, the packages and the
# first version, the console's settings files, the database part (--db-setup), the systemd units and the summary.
# Its own file so install.sh keeps only the order of the steps; the functions are as they were there.

# ── Checks before ───────────────────────────────────────────────────────

checks() {
  log "Checking the server"
  local family mem disk failed="" addresses mine p
  family=$(os_family)
  case $family in unsupported:*) fail "installation on ${family#unsupported:}: supported are AlmaLinux/Rocky/RHEL 9 and 10, Debian 12 and 13 and Ubuntu 24.04" ;; esac
  echo "system: $family"
  mem=$(awk '/^MemTotal:/ {print int($2 / 1024)}' /proc/meminfo)
  if [ "$mem" -lt 1800 ]; then failed=1; warn "memory: ${mem} MB; building the console needs at least 2 GB"; else echo "memory: ${mem} MB"; fi
  for p in "$here" "$APP_DIR"; do
    mkdir -p "$(dirname "$p")"
    disk=$(df -Pm "$(dirname "$p")" | awk 'NR == 2 {print int($4 / 1024)}')
    if [ "$disk" -lt 3 ]; then failed=1; warn "disk: ${disk} GB free under $(dirname "$p"); at least 3 GB are needed"; else echo "disk: ${disk} GB free under $(dirname "$p")"; fi
  done
  if [ -n "${DATA_DIR:-}" ]; then
    if [ -d "$DATA_DIR" ]; then echo "data folder: $(df -Pm "$DATA_DIR" | awk 'NR == 2 {print int($4 / 1024)}') GB free in $DATA_DIR"
    else failed=1; warn "data folder: $DATA_DIR doesn't exist; mount the data disk there first"; fi
  fi

  # The post-quantum TLS at the edge needs OpenSSL 3.5 (ADR 0030); an older one goes without the hybrid.
  local ossl
  ossl=$(openssl version 2>/dev/null | awk '{print $2}')
  if [ -z "$ossl" ]; then echo "OpenSSL: not there yet (comes with the packages)"
  elif [[ $ossl =~ ^([0-9]+)\.([0-9]+) ]] && ((BASH_REMATCH[1] > 3 || (BASH_REMATCH[1] == 3 && BASH_REMATCH[2] >= 5))); then echo "OpenSSL: $ossl"
  else warn "OpenSSL $ossl is older than 3.5: nginx uses TLS 1.3 with the classic key exchange here, not the post-quantum one (X25519MLKEM768)"; fi

  # Ports: the web's (80, 443) for nginx; the console's own on 127.0.0.1.
  for p in 80 443; do
    if ! port_used "$p"; then echo "port $p: free (nginx is installed and serves it)"
    elif port_owner "$p" | grep -q nginx; then echo "port $p: nginx (the site is added to it)"
    else failed=1; warn "port $p is in use, not by nginx: $(port_owner "$p")"; fi
  done
  echo "ports of the console: web $(free_port 3002), API $(free_port 4100) on 127.0.0.1 (the first free from 3002 and 4100)"

  # DNS: the admin host points at this server (certificates need it); outgoing: packages, Let's Encrypt.
  if [ -n "$CI_TEST" ]; then
    echo "CI TEST: DNS and outgoing checks skipped"
  else
  mine=" $(hostname -I 2>/dev/null) "
  [ -z "${PUBLIC_IP:-}" ] || mine="$mine$PUBLIC_IP "
  addresses=$(getent ahosts "$ADMIN_HOST" | awk '{print $1}' | sort -u | paste -sd ' ' || true)
  if [ -z "$addresses" ]; then
    failed=1; warn "DNS: $ADMIN_HOST has no address; point it at this server"
  elif ! (for a in $addresses; do case "$mine" in *" $a "*) exit 0 ;; esac; done; exit 1); then
    warn "DNS: $ADMIN_HOST points at $addresses, not at an address of this server ($mine); certificates need it (set PUBLIC_IP when the server is behind NAT)"
  else echo "DNS: $ADMIN_HOST → $addresses"; fi

  # Outgoing: packages and Let's Encrypt.
  for p in registry.npmjs.org:443 acme-v02.api.letsencrypt.org:443; do
    if reachable "${p%:*}" "${p#*:}"; then echo "outgoing: ${p%:*} answers"; else failed=1; warn "outgoing: ${p%:*} on port ${p#*:} can't be reached"; fi
  done
  fi

  # The portal's settings, where a portal came before the console, and the database.
  if [ -n "$PORTAL_ENV" ]; then
    echo "the portal's settings: $PORTAL_ENV"
    [ -n "$(setting "$PORTAL_ENV" PUBLIC_API_URL)" ] || warn "no PUBLIC_API_URL in $PORTAL_ENV: Slack and new lab nodes won't know the portal API's address"
  else
    echo "the portal comes after the console: its API's address will be https://$PORTAL_API_HOST (API_HOST)"
  fi
  if reachable "$DB_HOST" "$DB_PORT"; then echo "database: $DB_HOST:$DB_PORT answers"; else failed=1; warn "database: $DB_HOST:$DB_PORT can't be reached"; fi
  [[ $PG_CLIENT_MAJOR =~ ^[0-9]{2}$ ]] || fail "PG_CLIENT_MAJOR is the database server's PostgreSQL major version (18), not $PG_CLIENT_MAJOR"
  echo "PostgreSQL client: $PG_CLIENT_MAJOR (deploy/update.sh checks it against the server's version before each build)"
  [ -z "$DB_SSL_CA_FILE" ] || [ -r "$DB_SSL_CA_FILE" ] || { failed=1; warn "the database server's CA $DB_SSL_CA_FILE can't be read"; }
  [ -n "$(core_schema_min "$here")" ] || fail "no CORE_SCHEMA_MIN in $here/apps/api/src/config.ts"
  [ ! -e "$ENV_FILE" ] || fail "$ENV_FILE exists: the admin console is installed already. Updates: sudo git -C $here pull --ff-only && sudo $here/deploy/update.sh"
  [ -z "$failed" ] || fail "the server isn't ready (above); fix it and run again (--check checks only)"
}

# ── The installation ────────────────────────────────────────────────────

# The limits of this machine's services (deploy/sizing.sh, deploy/provision.sh; they were the portal's installer's
# before, the console's ADR 0007): /etc/academy/sizing.env from the memory, the CPUs and the roles,
# academy.slice and the console's unit within it, systemd-oomd stopping a unit of the slice first. The console
# usually runs beside the portal and the website, whose installers size again with the same tools (the console puts
# them in /usr/local/lib/academy); their share stays free here. SIZING_ROLES names other neighbours.
limits() {
  log "Limits from this machine (deploy/sizing.sh → $SIZING_FILE)"
  local roles=${SIZING_ROLES:-portal,admin,web} known
  known=$(setting "$ROLES_FILE" ACADEMY_ROLES | tr -d "\"'" | tr ' ' ',')
  case ",$known," in *,lab,* | *,db,*) roles=${known:-$roles} ;; esac
  "$here/deploy/sizing.sh" --roles "$roles" --modules "${MODULES:-}" --out "$SIZING_FILE" || { warn "the limits couldn't be worked out (deploy/sizing.sh): the units run without them"; return 0; }
  UNIT_SIZING="academy-admin-api.service=CONSOLE" SIZING_FILE=$SIZING_FILE bash "$here/deploy/provision.sh" || warn "the console's limits could not be set (deploy/provision.sh)"
}

install_native() {
  local family
  family=$(os_family)
  data_folders
  log "System packages ($family)"
  case $family in
    debian | ubuntu) packages_apt ;;
    rhel) packages_dnf ;;
  esac
  bash "$here/deploy/nginx-catch-all.sh"
  auto_updates
  node_runtime
  # The system user both services run as.
  id academy-admin > /dev/null 2>&1 || useradd --system --home-dir /nonexistent --no-create-home --shell /usr/sbin/nologin academy-admin
  log "Settings ($CONFIG_DIR, root only)"
  settings
  network_settings
  db_setup
  units
  limits
  log "The first version (deploy/update.sh: build, release into $APP_DIR, backup, migration, start, nginx, certificate, the team's accounts)"
  ACADEMY_FORCE=1 ACADEMY_ADMIN_DEPLOY=$DEPLOY_CONFIG "$here/deploy/update.sh" || fail "the first version failed (above); fix it and run sudo $here/deploy/update.sh again"
  host_probe_here
}

# The console's settings (the API's, read by systemd) and deploy/update.sh's. The roles' passwords
# come from the database setup; the key for the team's authenticator secrets is made here once.
settings() {
  local web api node_bin
  # Root only, except that the console's user may pass through to its probe certificate in host-probe/
  # (deploy/update.sh host_probe): 0710, so it can neither list the folder nor read its root-only files.
  install -d -m 710 -o root -g academy-admin "$CONFIG_DIR"
  web=$(free_port 3002)
  api=$(free_port 4100)
  [ -n "$web" ] && [ -n "$api" ] && [ "$web" != "$api" ] || fail "no free ports for the console"
  (
    umask 077
    cat > "$ENV_FILE" <<EOF
# The admin console's settings (its ADR 0261), written by install.sh on $(date -u +%F). Not shared
# with the portal; keep a copy of ADMIN_DATA_KEY: the team's authenticator secrets can't be read
# without it. DATABASE_URL and CORE_DATABASE_URL: deploy/db/setup.sh.
NODE_ENV=production
ADMIN_ORIGIN=https://$ADMIN_HOST
ADMIN_DATA_KEY=$(head -c 32 /dev/urandom | base64)
HOST=127.0.0.1
PORT=$api
# The platform's time zone (the portal's ADR 0535), set by the console itself for Node and its database sessions.
PLATFORM_TIME_ZONE=${PLATFORM_TIME_ZONE:-Europe/Paris}
EOF
    node_bin=$(command -v node)
    cat > "$DEPLOY_CONFIG" <<EOF
# deploy/update.sh's settings for this installation (install.sh, $(date -u +%F); docs/install.md).
APP_DIR=$(printf '%q' "$APP_DIR")
CONFIG_DIR=$(printf '%q' "$CONFIG_DIR")
BACKUP_DIR=$(printf '%q' "$BACKUP_DIR")
ADMIN_HOST=$ADMIN_HOST
ADMIN_WEB_PORT=$web
ADMIN_API_PORT=$api
PORTAL_ENV=$(printf '%q' "$PORTAL_ENV")
CERT_EMAIL=$(printf '%q' "$CERT_EMAIL")
ADMIN_FIRST_EMAIL=$(printf '%q' "$ADMIN_FIRST_EMAIL")
ACADEMY_PATH=$(printf '%q' "$(dirname "$node_bin")")
EOF
    # Old names that go to the console for good (deploy/update.sh legacy_nginx), only when the answers name them.
    [ -z "${ACADEMY_LEGACY_HOSTS:-}" ] || echo "ACADEMY_LEGACY_HOSTS=\"$(echo $ACADEMY_LEGACY_HOSTS)\"" >> "$DEPLOY_CONFIG"
    # The official time sources in chrony (deploy/update.sh official_time), only when the answers say on or off.
    case ${ACADEMY_OFFICIAL_TIME:-} in on | off) echo "ACADEMY_OFFICIAL_TIME=$ACADEMY_OFFICIAL_TIME" >> "$DEPLOY_CONFIG" ;; esac
  )
  # What the console shares with a portal installed before it (mail, addresses, and its copy of
  # CONSOLE_KMS_KEY on an older installation): copied once, here. Updates don't read the portal's
  # settings; install.sh --portal-settings copies them again (after the portal's install, too).
  [ -z "$PORTAL_ENV" ] || sync_portal_settings "$PORTAL_ENV" "$ENV_FILE" || true
  # The shared keys, each in its file under /etc/academy/keys (deploy/keys.sh, deploy/lib.sh make_keys): an older
  # portal's CONSOLE_KMS_KEY taken over, the rest made here. The portal and the website read them from there.
  local keys=0
  make_keys "$ENV_FILE" "$PORTAL_ENV" || keys=$?
  [ "$keys" -lt 2 ] || fail "the shared keys (above)"
  if [ -z "$(setting "$ENV_FILE" PORTAL_API_URL)" ]; then
    printf '# The portal API, which comes after the console (install.sh --portal-settings copies its settings).\nPORTAL_API_URL=https://%s\n' "$PORTAL_API_HOST" >> "$ENV_FILE"
  fi
  echo "$ENV_FILE, $DEPLOY_CONFIG"
}

db_setup() {
  log "The console's part of the database (deploy/db/setup.sh)"
  "$here/deploy/db/setup.sh" "$ENV_FILE" || fail "the database setup failed (above)"
}

# `install.sh --db-setup`: the database setup, and the questions about the database only (deploy/db/ask.sh, the
# same in every installer), then the admin's password (deploy/db/setup.sh, hidden). Nothing else is asked or
# needed. Its mail goes into the console's Mail with --portal-settings, not here.
db_setup_only() {
  local portal_env
  CONFIG_DIR=${CONFIG_DIR:-/etc/academy/admin}
  ENV_FILE=$CONFIG_DIR/admin.env
  [ -f "$ENV_FILE" ] || fail "no $ENV_FILE: install the console first (sudo ./install.sh)"
  portal_env=${PORTAL_ENV:-$(setting "$CONFIG_DIR/deploy.env" PORTAL_ENV | tr -d "\"'")}
  portal_env=${portal_env:-$(default_portal_env)}
  db_defaults "$portal_env"
  db_questions
  db_setup
}

# What the installer knows about the database beforehand, the defaults of deploy/db/ask.sh's questions after what an
# installer on this machine was told before (/etc/academy/answers.env, through answer): the console's own settings
# first (its DATABASE_URL and CA), then the portal's on this machine (its deploy/db/setup.sh's database.env, else its
# API's settings). The portal's database role, which owns its tables, isn't asked: the
# environment or an answers file may name it in PORTAL_DB_ROLE, else the portal's DATABASE_URL here says it, else it
# is academy_portal. db_defaults <the portal's API settings>.
db_defaults() {
  local portal_env=$1 portal_db=${ACADEMY_PORTAL_DB_ENV:-/etc/academy/portal/database.env} from url="" ca="" mode portal_url=""
  for from in "$ENV_FILE" "$portal_db" "$portal_env"; do
    [ -n "$from" ] && [ -r "$from" ] || continue
    url=$(setting "$from" DATABASE_URL)
    [ -n "$url" ] || continue
    ca=$(setting "$from" DATABASE_SSL_CA_FILE)
    # The portal's database.env names no CA: its API's settings do.
    [ "$from" != "$portal_db" ] || [ -z "$portal_env" ] || ca=$(setting "$portal_env" DATABASE_SSL_CA_FILE)
    break
  done
  if [ -n "$url" ]; then
    DB_DEFAULT_HOST=$(url_part host "$url") DB_DEFAULT_PORT=$(url_part port "$url") DB_DEFAULT_NAME=$(url_part db "$url")
    DB_DEFAULT_CA_FILE=$ca
    # The TLS the settings use: their sslmode, verify-full where a CA came with it (as an older setup checked it).
    mode=$(printf '%s' "$url" | sed -nE 's#.*[?&]sslmode=([a-z-]+).*#\1#p')
    [ -z "$ca" ] || mode=verify-full
    case $mode in require | verify-full | disable) DB_DEFAULT_SSLMODE=$mode ;; esac
  fi
  for from in "$portal_env" "$portal_db"; do
    [ -z "$portal_url" ] && [ -n "$from" ] && [ -r "$from" ] || continue
    portal_url=$(setting "$from" DATABASE_URL)
  done
  PORTAL_DB_ROLE=${PORTAL_DB_ROLE:-$(url_part user "$portal_url")}
  PORTAL_DB_ROLE=${PORTAL_DB_ROLE:-academy_portal}
  export PORTAL_DB_ROLE
}

# systemd: both services run from APP_DIR/current; the web app's cache is the only place they write.
units() {
  local node_bin web api
  node_bin=$(command -v node)
  web=$(setting "$DEPLOY_CONFIG" ADMIN_WEB_PORT)
  api=$(setting "$DEPLOY_CONFIG" ADMIN_API_PORT)
  install -d -o academy-admin -g academy-admin -m 750 /var/cache/academy/admin/next
  cat > /etc/systemd/system/academy-admin-api.service <<UNIT
[Unit]
Description=Academy admin console API
After=network-online.target
Wants=network-online.target

[Service]
User=academy-admin
Group=academy-admin
WorkingDirectory=$APP_DIR/current/apps/api
EnvironmentFile=$ENV_FILE
EnvironmentFile=$(key_file CONSOLE_KMS_KEY)
EnvironmentFile=$(key_file MAIL_SETTINGS_KEY)
ExecStart=$node_bin dist/main.js
Restart=always
RestartSec=3
KillSignal=SIGTERM
TimeoutStopSec=30
NoNewPrivileges=true
PrivateTmp=true
PrivateDevices=true
ProtectSystem=strict
ProtectHome=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictNamespaces=true
LockPersonality=true

[Install]
WantedBy=multi-user.target
UNIT
  cat > /etc/systemd/system/academy-admin.service <<UNIT
[Unit]
Description=Academy admin console web app
After=network-online.target academy-admin-api.service
Wants=network-online.target

[Service]
User=academy-admin
Group=academy-admin
WorkingDirectory=$APP_DIR/current/apps/web
Environment=NODE_ENV=production
Environment=NEXT_TELEMETRY_DISABLED=1
ExecStart=$node_bin $APP_DIR/current/apps/web/node_modules/next/dist/bin/next start -H 127.0.0.1 -p $web
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
PrivateDevices=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/cache/academy/admin/next
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictNamespaces=true
LockPersonality=true

[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload
  systemctl enable --quiet academy-admin-api.service academy-admin.service
}

summary() {
  log "The admin console is installed"
  cat <<EOF
Console:     https://$ADMIN_HOST
Runtime:     $APP_DIR/current (releases/<commit>; the checkout $here may go elsewhere later, updates run from a checkout)
Settings:    $ENV_FILE and $DEPLOY_CONFIG (root only); keep a copy of ADMIN_DATA_KEY
Updates:     sudo git -C $here pull --ff-only && sudo $here/deploy/update.sh   (back: sudo $here/deploy/update.sh rollback)
Keys:        $KEYS_DIR (CONSOLE_KMS_KEY, MAIL_SETTINGS_KEY; root only, the portal and the website read them): keep a copy elsewhere
Database:    sudo ./install.sh --db-setup when deploy/update.sh says the console's grants changed
Portal:      sudo ./install.sh --portal-settings after a change of the settings shared with the portal
Backups:     $BACKUP_DIR (pg_dump of the schemas admin and platform before each migration, the last 5)
Network:     $ROLES_FILE; the firewall: sudo academy-network check, then apply, then confirm from a new SSH session
Data:        ${DATA_DIR:-on the system disk (no DATA_DIR)}$( [ -z "${DATA_DIR:-}" ] || echo "; sudo academy-data-dir status" )
Logs:        journalctl -u academy-admin-api -u academy-admin
EOF
  [ -z "$CI_TEST" ] || warn "CI TEST installation: the DNS and outgoing checks were skipped" 2>&1
  [ ! -s "$START_PASSWORDS" ] || echo "Start passwords: $START_PASSWORDS (root only): each is replaced at the first sign-in, then delete the file"
}
