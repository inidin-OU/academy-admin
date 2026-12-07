# shellcheck shell=bash
# The Docker installation beside the portal's Docker installation, its second half (install.sh --docker and
# --update, read before its main runs): the containers, the keys, the mail and the gateway taken over from the
# portal, its proxy, the first staff account, the health check, the update from the checkout and the summary.

# From the project's own folder: docker/.env names its files in COMPOSE_FILE relative to it, and
# Compose 5 reads those against the working directory, not --project-directory.
admin_compose() { (cd "$DOCKER_DIR" && docker compose --project-directory "$DOCKER_DIR" "$@"); }

docker_install() {
  local password core_password key db_host db_port db_name owner files=compose.yml network="" trust
  db_host=$(url_part host "$PORTAL_DATABASE_URL")
  db_port=$(url_part port "$PORTAL_DATABASE_URL")
  db_name=$(url_part db "$PORTAL_DATABASE_URL")
  owner=$(url_part user "$(setting "$PORTAL_ENV" DATABASE_URL)")
  password=$(new_password)
  core_password=$(new_password)
  key=$(head -c 32 /dev/urandom | base64)
  if portal_docker; then
    files+=:compose.portal.yml
    network="$(setting "$PORTAL_DIR/deploy/docker/.env" COMPOSE_PROJECT_NAME | tr -d "\"'")"
    network="${network:-academy-portal}_default"
  fi
  case $ADMIN_PROXY in caddy) files+=:compose.caddy.yml ;; none) files+=:compose.ports.yml ;; esac
  # Whose X-Forwarded-For the API takes: only the one proxy in front of it, by its service name (the
  # API looks the address up), never every container on the networks it shares, the portal's among
  # them. With ports for a proxy of yours: the console network's gateway, set once it exists.
  case $ADMIN_PROXY in
    portal) trust=proxy ;;
    caddy) trust=admin-proxy ;;
    none) trust=127.0.0.1 ;;
  esac

  log "Settings ($ADMIN_ENV, $DOCKER_ENV)"
  (
    umask 077
    cat > "$ADMIN_ENV" <<EOF
# The admin console's settings (ADR 0261), written by install.sh on $(date -u +%F). Not shared with the
# portal; keep a copy of ADMIN_DATA_KEY: the team's authenticator secrets can't be read without it.
NODE_ENV=production
DATABASE_URL=postgres://academy_admin:$password@$db_host:$db_port/$db_name
CORE_DATABASE_URL=postgres://academy_admin_core:$core_password@$db_host:$db_port/$db_name
ADMIN_ORIGIN=https://$ADMIN_HOST
ADMIN_DATA_KEY=$key
HOST=0.0.0.0
PORT=4100
TRUST_PROXY=$trust
# The platform's time zone (the portal's ADR 0535), set by the console itself for Node and its database sessions.
PLATFORM_TIME_ZONE=${PLATFORM_TIME_ZONE:-Europe/Paris}
EOF
    cat > "$DOCKER_ENV" <<EOF
# Docker Compose settings of this installation (install.sh, $(date -u +%F)); install.sh --update reads them too.
COMPOSE_PROJECT_NAME=academy-admin
COMPOSE_FILE=$files
ADMIN_HOST=$ADMIN_HOST
CERT_EMAIL=$CERT_EMAIL
ADMIN_PROXY=$ADMIN_PROXY
ADMIN_WEB_PORT=$ADMIN_WEB_PORT
ADMIN_API_PORT=$ADMIN_API_PORT
PORTAL_NETWORK=$network
PORTAL_DIR=$PORTAL_DIR
PORTAL_ENV=$PORTAL_ENV
ADMIN_FIRST_EMAIL=$ADMIN_FIRST_EMAIL
EOF
  )
  sync_portal_settings "$PORTAL_ENV" "$ADMIN_ENV" >/dev/null || true
  log "The shared keys (in $ADMIN_ENV, as the portal's in its settings)"
  docker_keys || true

  log "Database roles academy_admin (the schema admin) and academy_admin_core (the portal's tables)"
  { role_sql "$here" database-role.sql "$password" "$core_password" "$db_name" "$owner" &&
    role_sql "$here" database-role-split.sql "" "" "$db_name" "$owner"; } | db_sql >/dev/null ||
    { rm -f "$ADMIN_ENV" "$DOCKER_ENV"; fail "the console's database roles could not be set up (above)"; }

  # From here on the installation exists: what fails is finished by install.sh --update.
  log "Building the images"
  auto_updates
  admin_compose build --pull || fail "the build failed (above); fix it and run sudo ./install.sh --update"
  log "Migrating the console's schema"
  admin_compose run --rm --no-deps admin-api node dist/migrate-cli.js || fail "the migration failed (above); fix it and run sudo ./install.sh --update"
  docker_import_mail
  log "Starting"
  admin_compose up -d --wait || fail "the console didn't start (docker compose --project-directory $DOCKER_DIR logs); then sudo ./install.sh --update"
  docker_trust_gateway
  docker_proxy
  docker_first_staff
  docker_health
}

# The shared keys (deploy/keys.sh) of a Docker console: in its admin.env, which the containers read, as the portal's
# Docker installation keeps them in its api.env (Docker has no key files). The console and the portal need the same
# CONSOLE_KMS_KEY and MAIL_SETTINGS_KEY, so each comes from where it is already: admin.env, the portal's settings
# (its install.sh makes both for its api.env), or the key files on this machine (copies of a native console's).
# Only a key none of them has is made, and the portal must then get it too: said, never written into the portal's
# settings. A key that differs between admin.env and the portal stays as it is in admin.env, with a warning: one of
# them opens what was sealed, the other doesn't. Returns 0 when it changed admin.env.
docker_keys() {
  local name ours theirs here_key changed=1 made=""
  for name in $KEYS_SHARED; do
    ours=$(key_from "$ADMIN_ENV" "$name")
    theirs=$(key_from "$PORTAL_ENV" "$name")
    here_key=$(key_get "$name")
    if [ -n "$ours" ]; then
      key_valid "$ours" || warn "$name in $ADMIN_ENV isn't 32 bytes in base64: the console can't use it; put the portal's into $ADMIN_ENV"
      [ -z "$theirs" ] || [ "$theirs" = "$ours" ] ||
        warn "$name in $ADMIN_ENV differs from the portal's ($PORTAL_ENV): one of them opens what was sealed, the other doesn't. Keep the right one in both, then sudo ./install.sh --update"
      [ -n "$theirs" ] || ! portal_docker ||
        warn "$name isn't in the portal's settings ($PORTAL_ENV): copy its line from $ADMIN_ENV there, then restart the portal's API"
      continue
    fi
    if key_valid "$theirs"; then ours=$theirs; echo "$name: the portal's ($PORTAL_ENV)"
    elif key_valid "$here_key"; then ours=$here_key; echo "$name: from $(key_file "$name")"
    else
      ours=$(head -c 32 /dev/urandom | base64)
      made="$made $name"
    fi
    (umask 077; printf '# %s, shared with the portal (deploy/keys.sh; keep a copy elsewhere): the same value in its settings.\n%s=%s\n' "$name" "$name" "$ours" >> "$ADMIN_ENV")
    changed=0
  done
  [ -z "$made" ] ||
    warn "made${made} in $ADMIN_ENV: the portal has none. It needs the same:$(for name in $made; do printf ' the line %s=… of %s into %s,' "$name" "$ADMIN_ENV" "$PORTAL_ENV"; done) then restart the portal's API; on another server natively, into its key files in $KEYS_DIR (deploy/keys.sh)"
  return "$changed"
}

# The portal's mail settings into the console's Mail, once, while it has none saved (ADR 0002), and its
# operator settings into platform_settings, once each; its settings file goes in on stdin.
docker_import_mail() {
  [ -r "${PORTAL_ENV:-}" ] || return 0
  admin_compose run --rm --no-deps -T admin-api node dist/mail-import-cli.js < "$PORTAL_ENV" ||
    warn "the portal's mail settings weren't imported (above): set them under Mail in the console"
  admin_compose run --rm --no-deps -T admin-api node dist/settings-import-cli.js < "$PORTAL_ENV" ||
    warn "some of the portal's operator settings weren't imported (above): set them in the console"
}

# ADMIN_PROXY=none: the proxy of yours reaches the API through the published port, so from the
# gateway of the console's own network; that address is the one trusted (once, when it is known).
docker_trust_gateway() {
  [ "${ADMIN_PROXY:-}" = none ] || return 0
  local gateway
  gateway=$(docker network inspect academy-admin_default -f '{{range .IPAM.Config}}{{.Gateway}} {{end}}' 2>/dev/null | awk '{print $1}')
  [ -n "$gateway" ] || { warn "the console's network has no gateway address: X-Forwarded-For isn't trusted (TRUST_PROXY in $ADMIN_ENV)"; return 0; }
  [ "$(setting "$ADMIN_ENV" TRUST_PROXY)" != "$gateway" ] || return 0
  sed -i "s/^TRUST_PROXY=.*/TRUST_PROXY=$gateway/" "$ADMIN_ENV"
  admin_compose up -d --wait admin-api >/dev/null || warn "the API didn't restart with TRUST_PROXY=$gateway"
  echo "the API trusts X-Forwarded-For from $gateway only (the console network's gateway)"
}

# HTTPS through the portal's Caddy: the console's site in its sites folder, then a reload. Its HTTPS
# ends in the portal's Caddy container: the console's traffic (passwords, sessions) passes that
# container in the clear, so that container is as trusted as the console itself (docs/install.md).
docker_proxy() {
  [ "${ADMIN_PROXY:-}" = portal ] || return 0
  local sites=$PORTAL_DIR/deploy/docker/sites tmp
  mkdir -p "$sites"
  tmp=$(mktemp)
  { echo "# The admin console's site, written by $here/install.sh: change it there (docker/site.caddy)."
    sed "s/{\$ADMIN_HOST}/$ADMIN_HOST/g" "$DOCKER_DIR/site.caddy"; } > "$tmp"
  if cmp -s "$tmp" "$sites/admin.caddy"; then rm -f "$tmp"; return 0; fi
  install -m 644 "$tmp" "$sites/admin.caddy" && rm -f "$tmp"
  portal_compose exec -T proxy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile </dev/null ||
    warn "the portal's Caddy didn't take $sites/admin.caddy (above): docker compose logs proxy in $PORTAL_DIR/deploy/docker"
  echo "the portal's Caddy serves $ADMIN_HOST"
}

# Accounts for the portal's platform team, once, while the console has none (as deploy/update.sh does);
# the team is read with academy_admin_core, inside the API's container.
docker_first_staff() {
  local count email name roles out made=0
  count=$(admin_compose exec -T admin-api node dist/staff-cli.js count </dev/null 2>/dev/null) || return 0
  [ "$count" = 0 ] || return 0
  log "The platform team's accounts"
  (umask 077; : > "$START_PASSWORDS")
  while IFS='|' read -r email name roles; do
    [ -n "$email" ] || continue
    out=$(admin_compose exec -T admin-api node dist/staff-cli.js add "$email" "${name:-$email}" "$roles" </dev/null 2>&1) || { warn "$email: $out"; continue; }
    printf '%s\t%s\n' "$email" "${out#START_PASSWORD=}" >> "$START_PASSWORDS"
    made=$((made + 1))
  done < <(admin_compose exec -T admin-api node dist/staff-cli.js portal-team </dev/null 2>/dev/null || true)
  # Nobody in the portal's team (a new portal): the first administrator from the answers, or on
  # --update from the console's Docker settings.
  if [ "$made" = 0 ] && [ -n "${ADMIN_FIRST_EMAIL:-}" ]; then
    if out=$(admin_compose exec -T admin-api node dist/staff-cli.js add "$ADMIN_FIRST_EMAIL" "$ADMIN_FIRST_EMAIL" admin </dev/null 2>&1); then
      printf '%s\t%s\n' "$ADMIN_FIRST_EMAIL" "${out#START_PASSWORD=}" >> "$START_PASSWORDS"; made=1
    else warn "$ADMIN_FIRST_EMAIL: $out"; fi
  fi
  echo "$made account(s) made; their start passwords are in $START_PASSWORDS (root only)"
}

docker_health() {
  local i base=https://$ADMIN_HOST
  [ "${ADMIN_PROXY:-}" != none ] || base=""
  for i in $(seq 1 30); do
    if [ -n "$base" ]; then
      curl -fsS -o /dev/null --max-time 5 "$base/api/healthz" && curl -fsS -o /dev/null --max-time 10 "$base/login" && { echo "$base answers"; return 0; }
    else
      curl -fsS -o /dev/null --max-time 5 "http://127.0.0.1:$ADMIN_API_PORT/api/healthz" && curl -fsS -o /dev/null --max-time 10 "http://127.0.0.1:$ADMIN_WEB_PORT/login" &&
        { echo "the API (127.0.0.1:$ADMIN_API_PORT) and the web app (127.0.0.1:$ADMIN_WEB_PORT) answer"; return 0; }
    fi
    sleep 4
  done
  warn "the admin console doesn't answer yet (certificates? docker compose --project-directory $DOCKER_DIR logs)"
}

# What --update deploys: this checkout's HEAD. The operator pulls by hand (sudo git -C <checkout> pull --ff-only);
# --update never pulls and never fetches, so it never reaches the Git server and never asks for Git credentials
# (the portal's ADR 0481, the same in deploy/update.sh). It knows origin/main only as the last pull or fetch left it,
# never newer, and says so: a checkout behind that, with commits that aren't on it, or on no branch stops before
# anything changes. No origin/main in the checkout: a warning, and the checkout as it is.
docker_checkout() {
  local git=(git -c "safe.directory=$here" -C "$here") behind
  "${git[@]}" symbolic-ref --quiet HEAD > /dev/null ||
    fail "the checkout is on no branch, so git pull takes nothing: sudo git -C $here checkout main && sudo git -C $here pull --ff-only, then sudo ./install.sh --update again"
  if "${git[@]}" rev-parse --verify --quiet 'refs/remotes/origin/main^{commit}' > /dev/null; then
    behind=$("${git[@]}" rev-list --count HEAD..origin/main)
    [ "$behind" = 0 ] || fail "this checkout is $behind commits behind origin/main as the last git pull or fetch saw it: sudo git -C $here pull --ff-only, then sudo ./install.sh --update again"
    "${git[@]}" merge-base --is-ancestor HEAD origin/main || fail "HEAD isn't on origin/main (as the last git pull or fetch saw it)"
  else
    warn "no origin/main in this checkout to compare with: deploying the checkout as it is"
  fi
  log "Deploying $("${git[@]}" log -1 --format='%h %s')"
  echo "the checkout as your last git pull left it; --update never pulls or fetches, so anything newer on the Git server comes only with sudo git -C $here pull --ff-only first"
}

docker_update() {
  [ -f "$DOCKER_ENV" ] || fail "no Docker installation here ($DOCKER_ENV); a native one updates with deploy/update.sh"
  docker_checkout
  # Not exported: the portal's compose calls mustn't see the console's project name.
  # shellcheck disable=SC1090
  . "$DOCKER_ENV"
  INSTALL_MODE=docker
  # The superuser of a database on another server only when given (DB_SUPERUSER_URL=… ./install.sh --update).
  DB_SUPERUSER_URL=${DB_SUPERUSER_URL:-}
  PORTAL_DATABASE_URL=$(setting "$PORTAL_ENV" DATABASE_URL)
  local owner roles=0 split=0 trust
  owner=$(url_part user "$PORTAL_DATABASE_URL")
  sync_portal_settings "$PORTAL_ENV" "$ADMIN_ENV" || true
  # The shared keys the containers read; an older installation had no MAIL_SETTINGS_KEY (compose up then recreates the API).
  docker_keys || true
  # Both database roles, and CORE_DATABASE_URL where an older installation had one role only.
  if portal_docker || [ -n "$DB_SUPERUSER_URL" ]; then
    log "The console's database roles"
    database_roles "$here" "$ADMIN_ENV" "$owner" db_sql || roles=$?
  else
    roles=2
    warn "the database is on another server: its roles are set up again with DB_SUPERUSER_URL=postgres://postgres:…@host:5432/academy sudo ./install.sh --update"
  fi
  # An older installation trusted every container on its networks.
  if [ "$(setting "$ADMIN_ENV" TRUST_PROXY)" = loopback,uniquelocal ]; then
    case $ADMIN_PROXY in portal) trust=proxy ;; caddy) trust=admin-proxy ;; *) trust=127.0.0.1 ;; esac
    sed -i "s/^TRUST_PROXY=.*/TRUST_PROXY=$trust/" "$ADMIN_ENV"
    echo "the API trusts X-Forwarded-For only from its proxy now (TRUST_PROXY=$trust)"
  fi
  # Newer patch releases of the images pulled by tag (Caddy); the build's base image is pinned by its digest in
  # docker/Dockerfile, so its security fixes come with the checkout.
  admin_compose pull --quiet --ignore-buildable || true
  admin_compose build --pull
  log "Migrating the console's schema"
  admin_compose run --rm --no-deps admin-api node dist/migrate-cli.js
  docker_import_mail
  admin_compose up -d --wait
  # Once the API runs with both roles: academy_admin apart from the portal's schema, then a restart.
  if [ "$roles" -lt 2 ]; then
    split_database_roles "$here" "$ADMIN_ENV" "$owner" db_sql || split=$?
    [ "$split" != 0 ] || admin_compose restart admin-api
  fi
  docker_trust_gateway
  docker_proxy
  portal_docker && docker_first_staff
  docker_health
}

docker_summary() {
  local address=https://$ADMIN_HOST
  [ "${ADMIN_PROXY:-}" != none ] || address="http://127.0.0.1:$ADMIN_WEB_PORT (/api: 127.0.0.1:$ADMIN_API_PORT), for https://$ADMIN_HOST through your proxy"
  log "Installed"
  cat <<EOF
Admin console: $address
$( if [ "$INSTALL_MODE" = native ]; then
     printf 'Settings:      %s (root only)\nServices:      academy-admin-api.service, academy-admin.service\nUpdates:       sudo git -C %s pull --ff-only && sudo %s/deploy/update.sh\nLogs:          journalctl -u academy-admin-api -u academy-admin' "$ENV_FILE" "$INSTALL_DIR" "$INSTALL_DIR"
   else
     printf 'Settings:      %s and %s (root only)\nUpdates:       sudo git -C %s pull --ff-only && sudo %s/install.sh --update\nLogs:          docker compose --project-directory %s logs' "$ADMIN_ENV" "$DOCKER_ENV" "$here" "$here" "$DOCKER_DIR"
   fi )

Keep a copy of ADMIN_DATA_KEY from the settings: the team's authenticator secrets can't be read without it.

The platform team's accounts (the portal's platform administrators) have start passwords in
$START_PASSWORDS (root only). Each signs in at https://$ADMIN_HOST, chooses a new password
and sets up an authenticator app; nobody skips that step. Then delete the file.
EOF
}
