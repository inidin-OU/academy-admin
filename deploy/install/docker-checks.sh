# shellcheck shell=bash
# The Docker installation beside the portal's Docker installation, its first half (install.sh --docker, read
# before its main runs): finding the portal's checkout, the database through the portal's Compose project, the
# questions and the checks before it. The second half, the installation itself, is docker-install.sh.

# ── Docker (as before the contract: nothing new; docs/install.md) ───────

# The portal's Docker installation on this server: its checkout, where deploy/docker/.env is.
portal_docker() { [ "$PORTAL_DIR" != none ] && [ -f "$PORTAL_DIR/deploy/docker/.env" ]; }

# Where the portal's Docker installation is, into PORTAL_DIR: as given (the environment or the answers), else the
# checkout of the Docker Compose project the portal's install.sh started there (its containers carry the folder they
# were started from, <checkout>/deploy/docker, in the label com.docker.compose.project.working_dir; the project
# academy-portal first, then any other whose folder has the portal's .env and api.env), else /srv/Academy-portal,
# the portal installer's default. The portal's installer notes its checkout nowhere else.
find_portal_dir() {
  [ -z "${PORTAL_DIR:-}" ] || return 0
  local wd
  if command -v docker >/dev/null 2>&1; then
    while IFS= read -r wd; do
      case $wd in */deploy/docker) ;; *) continue ;; esac
      [ -f "$wd/.env" ] && [ -f "$wd/api.env" ] || continue
      PORTAL_DIR=${wd%/deploy/docker}
      echo "the portal's Docker installation: $PORTAL_DIR (its Docker Compose project)"
      return 0
    done < <({
      docker ps -a --filter label=com.docker.compose.project=academy-portal --format '{{.Label "com.docker.compose.project.working_dir"}}'
      docker ps -a --filter label=com.docker.compose.project.working_dir --format '{{.Label "com.docker.compose.project.working_dir"}}'
    } 2>/dev/null | awk 'NF && !seen[$0]++')
  fi
  PORTAL_DIR=/srv/Academy-portal
}

# The portal's own names count there, not the console's answers of the same name.
portal_compose() { (unset CERT_EMAIL COMPOSE_FILE COMPOSE_PROJECT_NAME; docker compose --project-directory "$PORTAL_DIR/deploy/docker" -f "$PORTAL_DIR/deploy/docker/compose.yml" "$@"); }

# SQL on stdin as the superuser of the portal's database.
db_sql() {
  local db
  db=$(url_part db "$PORTAL_DATABASE_URL")
  if [ "$INSTALL_MODE" = docker ] && portal_docker; then
    portal_compose exec -T postgres psql -v ON_ERROR_STOP=1 -qtA -U postgres -d "$db"
  elif [ -n "$DB_SUPERUSER_URL" ]; then
    if command -v psql >/dev/null; then psql -v ON_ERROR_STOP=1 -qtA "$DB_SUPERUSER_URL"
    elif command -v docker >/dev/null; then docker run --rm -i --network host "$PSQL_IMAGE" psql -v ON_ERROR_STOP=1 -qtA "$DB_SUPERUSER_URL"
    else echo "psql is needed for a database on another server: install the package postgresql-client (postgresql on RHEL) first" >&2; return 1; fi
  else
    superuser_psql "$(url_part port "$PORTAL_DATABASE_URL")" "$db"
  fi
}

# The portal's Caddy takes further sites from deploy/docker/sites/*.caddy (a portal from 2026-11 on).
portal_caddy_sites() {
  grep -qE '^[[:space:]]*import[[:space:]]+sites/' "$PORTAL_DIR/deploy/docker/Caddyfile" 2>/dev/null &&
    grep -qE '\./sites:/etc/caddy/sites' "$PORTAL_DIR/deploy/docker/compose.yml" 2>/dev/null
}

docker_ask_everything() {
  local default_mode=native base
  find_portal_dir
  ! portal_docker || default_mode=docker
  answer INSTALL_MODE "Installation: native or docker" "$default_mode"
  case $INSTALL_MODE in native | docker) ;; *) fail "INSTALL_MODE is native or docker" ;; esac
  if [ "$INSTALL_MODE" = docker ]; then
    answer PORTAL_DIR "The portal's checkout with its Docker installation (none: the portal is on another server)" "$PORTAL_DIR"
    portal_docker || [ "$PORTAL_DIR" = none ] || fail "$PORTAL_DIR/deploy/docker/.env is missing: no Docker installation of the portal there. Install the portal first (its install.sh with INSTALL_MODE=docker), then name its checkout in PORTAL_DIR=<checkout>, or PORTAL_DIR=none when it is on another server"
  fi
  if [ "$INSTALL_MODE" = docker ] && portal_docker; then
    answer PORTAL_ENV "The portal API's settings" "$PORTAL_DIR/deploy/docker/api.env"
  else
    answer PORTAL_ENV "The portal API's settings (a copy of them, root only, when the portal is on another server)" /etc/Academy-api.env
  fi
  [ -r "$PORTAL_ENV" ] || fail "the portal's settings $PORTAL_ENV can't be read: install the portal first, or copy its settings here"
  # Where the portal's database is, and how to reach it as its superuser.
  if [ "$INSTALL_MODE" = docker ] && portal_docker; then
    DB_SUPERUSER_URL=""
  elif [ -z "${DB_SUPERUSER_URL:-}" ] && { [ "$INSTALL_MODE" = docker ] || ! superuser_psql "$(url_part port "$(setting "$PORTAL_ENV" DATABASE_URL)")" postgres <<<'select 1' >/dev/null 2>&1; }; then
    answer DB_SUPERUSER_URL "The portal's database isn't on this server (or not in reach as its superuser): its superuser's address, postgres://postgres:…@host:5432/academy"
  fi
  DB_SUPERUSER_URL=${DB_SUPERUSER_URL:-}
  if [ -n "$DB_SUPERUSER_URL" ]; then
    # The database as seen from here, without the superuser's name and password.
    PORTAL_DATABASE_URL="postgres://$(url_part host "$DB_SUPERUSER_URL"):$(url_part port "$DB_SUPERUSER_URL")/$(url_part db "$DB_SUPERUSER_URL")"
  else
    PORTAL_DATABASE_URL=$(setting "$PORTAL_ENV" DATABASE_URL)
  fi
  [ -n "$PORTAL_DATABASE_URL" ] || fail "no DATABASE_URL in $PORTAL_ENV"
  base=$(setting /etc/academy-portal-deploy.env ACADEMY_DOMAIN)
  [ -n "$base" ] || base=$(setting "$PORTAL_ENV" PUBLIC_WEB_URL | sed -E 's#^https?://##; s#[:/].*$##; s#^portal\.##')
  # The console's address as the portal knows it: the link in its support mails (ADMIN_CONSOLE_URL in its settings,
  # which its install.sh writes as https://admin.<base> unless told another). An earlier answer on this machine
  # (deploy/answers.sh) comes before it.
  local console_url
  console_url=$(setting "$PORTAL_ENV" ADMIN_CONSOLE_URL | tr -d "\"'" | sed -E 's#^https?://##; s#[:/].*$##')
  answer ADMIN_HOST "The admin console's address (DNS name of this server)" "${console_url:-${base:+admin.$base}}"
  answer CERT_EMAIL "Email for Let's Encrypt (expiry notices)" "$(portal_cert_email)"
  answer AUTO_UPDATES "Apply the system's security updates automatically every day (yes or no)" yes
  # A new portal has no platform team yet, so the console would start without anyone who can sign in.
  answer ADMIN_FIRST_EMAIL "Email of the console's first administrator (signs in with a start password, then sets up a second step)"
  ask_platform_zone
  if [ "$INSTALL_MODE" = native ]; then
    answer INSTALL_DIR "Where the admin console goes" /srv/Academy-admin
  else
    local proxy=caddy
    ! portal_docker || proxy=portal
    answer ADMIN_PROXY "HTTPS for $ADMIN_HOST: portal (the portal's Caddy), caddy (one of its own on 80/443) or none (ports on 127.0.0.1 for a proxy of yours)" "$proxy"
    case $ADMIN_PROXY in
      portal) portal_docker || fail "ADMIN_PROXY=portal needs the portal's Docker installation on this server (PORTAL_DIR)" ;;
      caddy | none) ;;
      *) fail "ADMIN_PROXY is portal, caddy or none" ;;
    esac
    ADMIN_WEB_PORT=${ADMIN_WEB_PORT:-3002}
    ADMIN_API_PORT=${ADMIN_API_PORT:-4100}
  fi
}

docker_checks() {
  log "Checking the server"
  local family mem disk failed="" addresses mine p outgoing db_host db_port min out owner
  family=$(os_family)
  if [ "$INSTALL_MODE" = native ]; then
    case $family in unsupported:*) fail "native installation on ${family#unsupported:}: supported are AlmaLinux/Rocky/RHEL 9 and 10, Debian 12 and 13 and Ubuntu 24.04 (or use --docker)" ;; esac
    echo "system: $family"
  else
    command -v docker >/dev/null && docker compose version >/dev/null 2>&1 || fail "docker with the compose plugin is needed for INSTALL_MODE=docker"
    echo "system: $(docker compose version | head -1)"
  fi
  mem=$(awk '/^MemTotal:/ {print int($2 / 1024)}' /proc/meminfo)
  if [ "$mem" -lt 1800 ]; then failed=1; warn "memory: ${mem} MB; building the console needs at least 2 GB"; else echo "memory: ${mem} MB"; fi
  p=${INSTALL_DIR:-$here}
  mkdir -p "$(dirname "$p")"
  disk=$(df -Pm "$(dirname "$p")" | awk 'NR == 2 {print int($4 / 1024)}')
  if [ "$disk" -lt 4 ]; then failed=1; warn "disk: ${disk} GB free; at least 4 GB are needed"; else echo "disk: ${disk} GB free"; fi

  # Ports: the web's (80, 443) as the HTTPS chosen needs them; the console's own on 127.0.0.1.
  if [ "$INSTALL_MODE" = native ]; then
    for p in 80 443; do
      if ! port_used "$p"; then echo "port $p: free (nginx is installed and serves it)"
      elif port_owner "$p" | grep -q nginx; then echo "port $p: nginx (the site is added to it)"
      else failed=1; warn "port $p is in use, not by nginx: $(port_owner "$p")"; fi
    done
    echo "ports of the console: web $(free_port 3002), API $(free_port 4100) on 127.0.0.1 (the first free from 3002 and 4100)"
  else
    case $ADMIN_PROXY in
      portal)
        if portal_caddy_sites; then echo "HTTPS: the portal's Caddy ($PORTAL_DIR/deploy/docker/sites/admin.caddy)"
        else failed=1; warn "the portal's Caddy takes no further sites yet ($PORTAL_DIR/deploy/docker/Caddyfile has no \"import sites/*.caddy\", compose.yml no ./sites volume): update the portal, or set ADMIN_PROXY=none and serve $ADMIN_HOST yourself"; fi ;;
      caddy)
        for p in 80 443; do
          if port_used "$p"; then failed=1; warn "port $p is in use, the console's Caddy needs it: $(port_owner "$p")"; else echo "port $p: free"; fi
        done ;;
      none)
        for p in "$ADMIN_WEB_PORT" "$ADMIN_API_PORT"; do
          if port_used "$p"; then failed=1; warn "port $p is in use: $(port_owner "$p") (ADMIN_WEB_PORT, ADMIN_API_PORT)"; else echo "port $p: free"; fi
        done ;;
    esac
  fi

  # DNS: the admin host points at this server (certificates need it).
  mine=" $(hostname -I 2>/dev/null) "
  [ -z "${PUBLIC_IP:-}" ] || mine="$mine$PUBLIC_IP "
  addresses=$(getent ahosts "$ADMIN_HOST" | awk '{print $1}' | sort -u | paste -sd ' ')
  if [ -z "$addresses" ]; then
    if [ "${ADMIN_PROXY:-}" = none ]; then warn "DNS: $ADMIN_HOST has no address yet"; else failed=1; warn "DNS: $ADMIN_HOST has no address; point it at this server"; fi
  elif ! (for a in $addresses; do case "$mine" in *" $a "*) exit 0 ;; esac; done; exit 1); then
    warn "DNS: $ADMIN_HOST points at $addresses, not at an address of this server ($mine); certificates need it (set PUBLIC_IP when the server is behind NAT)"
  else echo "DNS: $ADMIN_HOST → $addresses"; fi

  # Outgoing: packages and images, and Let's Encrypt.
  outgoing="registry.npmjs.org:443 acme-v02.api.letsencrypt.org:443"
  [ "$INSTALL_MODE" = native ] || outgoing+=" registry-1.docker.io:443"
  for p in $outgoing; do
    if reachable "${p%:*}" "${p#*:}"; then echo "outgoing: ${p%:*} answers"; else failed=1; warn "outgoing: ${p%:*} on port ${p#*:} can't be reached"; fi
  done

  # The portal: its settings, its database, its core schema.
  echo "the portal's settings: $PORTAL_ENV"
  # The shared keys go into the console's settings from the portal's (or this machine's key files); one neither has
  # is made, and the portal then needs a copy (docker_keys).
  for p in $KEYS_SHARED; do
    if [ -n "$(setting "$PORTAL_ENV" "$p")" ]; then echo "$p: the portal's ($PORTAL_ENV)"
    elif keys_ready "$p"; then echo "$p: from $(key_file "$p")"
    else warn "no $p in $PORTAL_ENV or $(key_file "$p"): the installation makes one, and the portal needs the same one (it says how)"; fi
  done
  [ -n "$(setting "$PORTAL_ENV" PUBLIC_API_URL)" ] || warn "no PUBLIC_API_URL in $PORTAL_ENV: Slack and new lab nodes won't know the portal API's address"
  owner=$(url_part user "$(setting "$PORTAL_ENV" DATABASE_URL)")
  [ -n "$owner" ] || { failed=1; warn "no user in the portal's DATABASE_URL ($PORTAL_ENV)"; }
  db_host=$(url_part host "$PORTAL_DATABASE_URL")
  db_port=$(url_part port "$PORTAL_DATABASE_URL")
  if [ "$INSTALL_MODE" = docker ] && ! portal_docker; then
    case $db_host in 127.* | localhost | ::1) failed=1; warn "the database is at $db_host, which the console's containers can't reach: install natively beside a native portal" ;; esac
  fi
  if [ "$INSTALL_MODE" = docker ] && portal_docker; then
    echo "database: the portal's container postgres ($PORTAL_DIR/deploy/docker)"
  elif reachable "$db_host" "$db_port"; then echo "database: $db_host:$db_port answers"
  else failed=1; warn "database: $db_host:$db_port can't be reached"; fi
  min=$(core_schema_min "$here")
  [ -n "$min" ] || fail "no CORE_SCHEMA_MIN in $here/apps/api/src/config.ts"
  # The catalog only: as the superuser no table of the portal's is read (its triggers, views and
  # policies would run with the superuser's rights). Whether the core schema has $min, the console's
  # migration asks as academy_admin_core, and refuses to go on without it.
  if ! out=$(db_sql 2>&1 <<SQL
select 'core:' || (to_regclass('public.schema_migrations') is not null and to_regclass('public.platform_jobs') is not null);
select 'superuser:' || coalesce((select rolsuper::text from pg_roles where rolname = '$owner'), 'missing');
select 'console:' || exists (select from pg_namespace where nspname = 'admin');
SQL
  ); then
    failed=1; warn "the portal's database doesn't answer as its superuser: $(printf '%s' "$out" | tail -2 | paste -sd ' ')"
  else
    if printf '%s\n' "$out" | grep -qx 'core:true'; then echo "core schema: migrated, with platform jobs (the console's migration checks for $min)"
    else failed=1; warn "the portal's core schema has no platform jobs yet (it needs $min, CORE_SCHEMA_MIN): update the portal first"; fi
    case $(printf '%s\n' "$out" | sed -n 's/^superuser://p') in
      true) warn "the portal's role $owner is a superuser and could read the console's schema: the portal's deploy/update.sh gives it a role without (its ADR 0263)" ;;
      missing) failed=1; warn "the portal's role $owner isn't in the database" ;;
    esac
    ! printf '%s\n' "$out" | grep -qx 'console:true' || warn "the schema admin exists already (an earlier console): it is kept, and the roles academy_admin and academy_admin_core get new passwords"
  fi
  [ ! -e "$ENV_FILE" ] || fail "$ENV_FILE exists: the admin console is installed already. Updates: sudo git -C ${INSTALL_DIR:-/srv/Academy-admin} pull --ff-only && sudo ${INSTALL_DIR:-/srv/Academy-admin}/deploy/update.sh"
  [ ! -e "$DOCKER_ENV" ] || fail "$DOCKER_ENV exists: installed with Docker already. Updates: sudo git -C $here pull --ff-only && sudo $here/install.sh --update"
  [ -z "$failed" ] || fail "the server isn't ready (above); fix it and run again (--check checks only)"
}
