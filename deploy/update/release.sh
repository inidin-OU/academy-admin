# shellcheck shell=bash
# The switch to a release (deploy/update.sh, read before its main runs): the database commands with libpq's
# settings, the migrations, waiting for the platform's tables, switching current, rollback, pruning old releases
# and the health check.

# A command with libpq's connection settings from a postgres:// address (the password in its
# environment, never an argument), and the database server's CA from the settings when there is one.
db_env() {
  local url=$1 ca
  shift
  ca=$(setting "$env_file" DATABASE_SSL_CA_FILE)
  (
    export PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD PGSSLMODE
    PGHOST=$(url_part host "$url") PGPORT=$(url_part port "$url") PGUSER=$(url_part user "$url") PGPASSWORD=$(url_part password "$url")
    PGDATABASE=$(printf '%s' "$url" | sed -E 's#^.*/([^/?]+)(\?.*)?$#\1#')
    PGSSLMODE=$(printf '%s' "$url" | sed -nE 's#.*[?&]sslmode=([a-z-]+).*#\1#p')
    PGSSLMODE=${PGSSLMODE:-require}
    if [ -n "$ca" ]; then export PGSSLMODE=verify-full PGSSLROOTCERT=$ca; fi
    exec "$@"
  )
}

migrate() {
  log "Migrating the console's schemas (admin, platform) and giving the rights on platform"
  (cd "$APP_DIR/releases/$1/apps/api" && node "${node_env[@]}" dist/migrate-cli.js) 9>&- || return 1
  platform_waiting
}

# The operator's tables of an installation made before the schema platform (the portal's ADR 0449):
# while they are still in the portal's schema, say how they move. Read from the catalog as the console's role.
platform_waiting() {
  local wave tables note left
  # Wave 1 (the portal's migration 0491) and wave 2a (0496, ADR 0459): some of its tables still in `public`, and whether the portal's note for it is there.
  for wave in "platform_settings,platform_jobs,lab_nodes,beta_codes,maintenance_windows|academy-portal platform-schema" "platform_stripe,platform_deepl,platform_slack,course_features,companion_models|platform-schema-2a"; do
    tables=${wave%%|*}
    note=${wave#*|}
    left=$(db_env "$(setting "$env_file" DATABASE_URL)" psql -X -qtA -c "select count(*) || ':' || coalesce((select obj_description(c.oid, 'pg_class') ~ '$note' from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'schema_migrations'), false) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and c.relname in ('${tables//,/','}')" 9>&-) || continue
    case $left in
      0:*) ;;
      *:true) warn "the operator's tables are still in the portal's schema, and the portal's new version is in: run sudo ./install.sh --db-setup here now (it moves them into platform)" 2>&1 ;;
      *) echo "the operator's tables are still in the portal's schema: they move with sudo ./install.sh --db-setup here once the portal is updated (the portal's ADRs 0449 and 0459)" ;;
    esac
  done
}

# current (and previous) to a release, then the services restart from it.
switch_to() {
  local commit=$1 was=""
  [ -L "$APP_DIR/current" ] && was=$(readlink "$APP_DIR/current")
  ln -sfn "releases/$commit" "$APP_DIR/current.new" && mv -T "$APP_DIR/current.new" "$APP_DIR/current" || return 1
  if [ -n "$was" ] && [ "$was" != "releases/$commit" ]; then
    ln -sfn "$was" "$APP_DIR/previous.new" && mv -T "$APP_DIR/previous.new" "$APP_DIR/previous"
  fi
  log "Restarting academy-admin-api.service academy-admin.service (${commit:0:12})"
  systemctl restart academy-admin-api.service academy-admin.service 9>&-
}

rollback() {
  [ -L "$APP_DIR/previous" ] || fail "no version before in $APP_DIR (no link previous)"
  local commit
  commit=$(basename "$(readlink "$APP_DIR/previous")")
  [ -d "$APP_DIR/releases/$commit" ] || fail "the version before ($commit) isn't in $APP_DIR/releases any more"
  dir=$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)
  log "Back to $commit"
  switch_to "$commit" && healthy || fail "$commit doesn't answer either; look at: journalctl -u academy-admin-api -u academy-admin"
  echo "running $commit again; the schema stays as it is (the backups: $BACKUP_DIR)"
}

# The current and previous release and the newest other one stay; every older one goes.
prune() {
  local keep r
  keep=" $(basename "$(readlink "$APP_DIR/current")") $( [ ! -L "$APP_DIR/previous" ] || basename "$(readlink "$APP_DIR/previous")") "
  # shellcheck disable=SC2012
  for r in $(ls -1t "$APP_DIR/releases" | grep -vE '\.new$'); do
    case $keep in *" $r "*) continue ;; esac
    if [ "$(wc -w <<< "$keep")" -lt 3 ]; then keep="$keep$r "; continue; fi
    rm -rf "${APP_DIR:?}/releases/$r"
  done
}

healthy() {
  local i
  log "Health check"
  for i in $(seq 1 30); do
    if curl -fsS -o /dev/null --max-time 5 "$api_url/api/healthz" && curl -fsS -o /dev/null --max-time 10 "$web_url/login"; then
      echo "API and web app answer"
      return 0
    fi
    sleep 2
  done
  echo "no answer from $api_url/api/healthz or $web_url/login after 60 s"
  systemctl --no-pager --lines=15 status academy-admin-api.service academy-admin.service 2>&1 | sed 's/^/  /' || true
  return 1
}
