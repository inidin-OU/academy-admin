# shellcheck shell=bash
# The build and the server's tools (deploy/update.sh, read before its main runs): build, deliver and back up a
# release, the PostgreSQL client that fits the server, the commands put in /usr/local (maintenance backup, sizing,
# move, restore check), the maintenance state's timer, the log retention and the official time.

build() {
  log "Building in $dir (the running version keeps serving meanwhile)"
  $pnpm install --frozen-lockfile 9>&- && $pnpm build 9>&-
}

# releases/<commit>: the runtime only, with production dependencies installed there; checked by
# loading every production dependency once (a native module built for another system fails here).
deliver() {
  local commit=$1 dest stage p
  dest=$APP_DIR/releases/$commit
  stage=$dest.new
  log "Release $commit into $APP_DIR"
  install -d -m 755 "$APP_DIR" "$APP_DIR/releases"
  rm -rf "$stage"
  mkdir -p "$stage"
  for p in "${RUNTIME[@]}"; do
    [ -e "$dir/$p" ] || continue
    mkdir -p "$stage/$(dirname "$p")"
    cp -a "$dir/$p" "$stage/$p" || return 1
  done
  rm -rf "$stage/apps/web/.next/cache"
  (cd "$stage" && CI=true $pnpm install --prod --frozen-lockfile --prefer-offline 9>&-) || { rm -rf "$stage"; return 1; }
  (cd "$stage" && node "$dir/deploy/load-check.mjs" apps/api apps/web) || { rm -rf "$stage"; return 1; }
  # The web app's cache lives outside the release, which stays root's and read-only for the services.
  install -d -o academy-admin -g academy-admin -m 750 /var/cache/academy/admin/next
  ln -s /var/cache/academy/admin/next "$stage/apps/web/.next/cache"
  printf '%s\n' "$commit" > "$stage/.commit"
  chown -R root:root "$stage"
  chmod -R go-w "$stage"
  rm -rf "$dest"
  mv "$stage" "$dest"
}

# pg_dump of the schemas admin and platform over the network, as the console's own role (its password from the
# settings, in pg_dump's environment only), into BACKUP_DIR; the last 5 stay. pg_dump's output goes through a pipe
# into the new release's dump-seal-cli.js, which seals it with the console's key (CONSOLE_KMS_KEY): nothing unsealed
# reaches the disk, with or without a portal on this server. A failed dump or seal leaves no file and returns 1, so
# nothing is migrated. $1 the release's commit.
backup() {
  local commit=$1 url file
  url=$(setting "$env_file" DATABASE_URL)
  [ -n "$url" ] || return 1
  install -d -m 700 "$BACKUP_DIR"
  file=$BACKUP_DIR/admin-$(date -u +%Y%m%dT%H%M%SZ).dump
  log "Backup of the schemas admin and platform, sealed with the console's key ($file)"
  (
    set +e
    umask 077
    db_env "$url" "${pg_bin:+$pg_bin/}pg_dump" -Fc -n admin -n platform | (cd "$APP_DIR/releases/$commit/apps/api" && node "${node_env[@]}" dist/dump-seal-cli.js seal "$file" -)
    s=("${PIPESTATUS[@]}")
    [ "${s[0]}" = 0 ] && [ "${s[1]}" = 0 ]
  ) 9>&- && [ -s "$file" ] || { rm -f "$file"; return 1; }
  last_backup=$file
  # shellcheck disable=SC2012
  ls -1t "$BACKUP_DIR"/admin-*.dump 2> /dev/null | tail -n +6 | xargs -r rm -f
}

# The PostgreSQL client for the database server: pg_dump refuses a server newer than itself, and pg_restore a dump
# of a newer pg_dump. The newest client on this machine of the server's major version or later counts. Each version
# has its tools in a folder of its own, off the PATH: /usr/lib/postgresql/<major>/bin on Debian and Ubuntu (pg_wrapper
# in /usr/bin runs one of them), /usr/pgsql-<major>/bin from the PostgreSQL project's RPMs; without one of those, the
# pg_dump on the PATH. The server's version is read from the server (as the console's role), so nothing here names
# it. Sets pg_bin (the folder; empty: the PATH); returns 1 with what to install when no client fits.
# ACADEMY_PG_DIRS (the folders to look in) is for the tests.
pg_client() {
  local url num major d m top=0 psql=psql have
  pg_bin=""
  url=$(setting "$env_file" DATABASE_URL)
  for d in ${ACADEMY_PG_DIRS:-/usr/lib/postgresql/*/bin /usr/pgsql-*/bin}; do
    [ -x "$d/pg_dump" ] || continue
    m=$(pg_major "$d/pg_dump") || continue
    [ "$m" -le "$top" ] || { top=$m; pg_bin=$d; }
  done
  [ -z "$pg_bin" ] || [ ! -x "$pg_bin/psql" ] || psql=$pg_bin/psql
  num=$(db_env "$url" "$psql" -X -qtA -c 'show server_version_num' 9>&-) ||
    { err "the database server's version couldn't be read (psql as the console's role): is the PostgreSQL client installed?" 2>&1; return 1; }
  [[ $num =~ ^[0-9]{5,6}$ ]] || { err "the database server answered no version (\"$num\")" 2>&1; return 1; }
  major=$((num / 10000))
  if [ "$top" -lt "$major" ]; then
    pg_bin=""
    have=$(pg_major pg_dump) || have=""
    if [ -z "$have" ] || [ "$have" -lt "$major" ]; then
      warn "pg_dump here: ${have:-none}; the database server runs PostgreSQL $major: pg_dump refuses a server newer than itself, so the backup before the migration would fail. Install the client of PostgreSQL $major, then run this again: postgresql-client-$major on Debian and Ubuntu (where the distribution has none, from apt.postgresql.org: sudo /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y first), postgresql$major from the PostgreSQL project's repository (PGDG) on RHEL-like systems" 2>&1
      return 1
    fi
  fi
  echo "PostgreSQL client: pg_dump $(pg_major "${pg_bin:+$pg_bin/}pg_dump")${pg_bin:+ ($pg_bin)} for the database server's PostgreSQL $major"
}

# The major version of a PostgreSQL client tool ("pg_dump (PostgreSQL) 17.5" → 17); 1 when it doesn't answer.
pg_major() {
  local v
  v=$("$1" --version 2>/dev/null | sed -nE '1s/^[^0-9]*([0-9]+).*/\1/p') || return 1
  [ -n "$v" ] && printf '%s' "$v"
}

# The maintenance backup and restore (deploy/maintenance.sh, the console's ADR 0005): the newest copy of
# this checkout's script in /usr/local/sbin/academy-maintenance, root only. The portal's update.sh
# "maintenance-backup|maintenance-restore <id>" runs it from there. ACADEMY_MAINTENANCE_TOOL is for the tests.
# The script reads parts of itself in the checkout (deploy/maintenance/*.sh); the installed command is one file
# again, put together by maintenance_assemble, so nothing else on the server changes.
maintenance_tool() {
  local src=$1 dest=${ACADEMY_MAINTENANCE_TOOL:-/usr/local/sbin/academy-maintenance} one
  one=$(mktemp) || return 1
  # The whole of it, or nothing: no line that still reads a part, and bash can parse it.
  maintenance_assemble "$src" > "$one" && ! grep -Eq '^[[:space:]]*\. .*/maintenance/[a-z-]+\.sh"$' "$one" && bash -n "$one" ||
    { rm -f "$one"; return 1; }
  cmp -s "$one" "$dest" 2>/dev/null && { rm -f "$one"; return 0; }
  install -d "$(dirname "$dest")" && install -m 0750 -o root -g root "$one" "$dest" || { rm -f "$one"; return 1; }
  rm -f "$one"
  echo "academy-maintenance: the maintenance backup and restore of the platform's schemas (sudo academy-maintenance backup <window id>)"
}

# deploy/maintenance.sh as one file, on stdout: each part it reads (its two lines "# shellcheck
# source=deploy/maintenance/<part>.sh" and ". …/maintenance/<part>.sh") gives way to the part's code, what follows the
# part's header and the blank line after it. The result is the script as it was before it was split. Fails when a
# part is missing, has no blank line after its header, or the line after the shellcheck line doesn't read that part.
maintenance_assemble() {
  local src=$1 line part next
  while IFS= read -r line || [ -n "$line" ]; do
    if [[ $line =~ ^#\ shellcheck\ source=deploy/(maintenance/[a-z-]+\.sh)$ ]]; then
      part=${BASH_REMATCH[1]}
      IFS= read -r next || return 1
      [ "$next" = ". \"\$(dirname \"\$(readlink -f \"\${BASH_SOURCE[0]}\")\")/$part\"" ] || return 1
      grep -qs '^$' "$(dirname "$src")/$part" || return 1
      sed '1,/^$/d' "$(dirname "$src")/$part" || return 1
      continue
    fi
    printf '%s\n' "$line"
  done < "$src"
}

# The tools that size the machine (ADR 0007): sizing.sh and provision.sh in /usr/local/lib/academy, which the
# portal's and the website's installers run for their roles. ACADEMY_LIB_DIR is for the tests.
sizing_tools() {
  local src=$1 lib=${ACADEMY_LIB_DIR:-/usr/local/lib/academy} f
  install -d "$lib" || return 1
  for f in sizing.sh provision.sh ui.sh; do
    cmp -s "$src/deploy/$f" "$lib/$f" 2>/dev/null || install -m 0755 -o root -g root "$src/deploy/$f" "$lib/$f" || return 1
  done
}

# The tool that moves the data of an old installation (ADR 0007; it was the portal's before): the file
# of this checkout as /usr/local/sbin/academy-move, root only, on every update, and the shared keys' functions it
# writes the keys with (deploy/keys.sh) beside the other libraries. ACADEMY_SBIN_DIR and ACADEMY_LIB_DIR are for the tests.
move_tool() {
  local src=$1 sbin=${ACADEMY_SBIN_DIR:-/usr/local/sbin} lib=${ACADEMY_LIB_DIR:-/usr/local/lib/academy}
  install -d "$sbin" "$lib" || return 1
  cmp -s "$src/deploy/keys.sh" "$lib/keys.sh" 2>/dev/null || install -m 0644 -o root -g root "$src/deploy/keys.sh" "$lib/keys.sh" || return 1
  cmp -s "$src/deploy/academy-move" "$sbin/academy-move" 2>/dev/null || install -m 0750 -o root -g root "$src/deploy/academy-move" "$sbin/academy-move"
}

# The restore check (ADR 0007; it was the portal's before): its command in /usr/local/sbin, its
# library in /usr/local/lib/academy, and the monthly timer where /etc/academy/restore-check.env is there.
# The portal's update.sh "restore-check" hands over to the command. ACADEMY_SBIN_DIR and ACADEMY_LIB_DIR
# are for the tests.
restore_check_tool() {
  local src=$1 lib=${ACADEMY_LIB_DIR:-/usr/local/lib/academy} sbin=${ACADEMY_SBIN_DIR:-/usr/local/sbin} f
  install -d "$lib" "$sbin" || return 1
  cmp -s "$src/deploy/restore-check.sh" "$lib/restore-check.sh" 2>/dev/null || install -m 0644 -o root -g root "$src/deploy/restore-check.sh" "$lib/restore-check.sh" || return 1
  cmp -s "$src/deploy/academy-restore-check" "$sbin/academy-restore-check" 2>/dev/null || install -m 0750 -o root -g root "$src/deploy/academy-restore-check" "$sbin/academy-restore-check" || return 1
  # The timer: a subshell, so the library's functions stay out of this script.
  (
    # shellcheck source=deploy/restore-check.sh
    . "$lib/restore-check.sh"
    restore_check_timer "$src"
  ) || warn "the restore check's timer could not be set up" 2>&1
}

# The writer of the maintenance window for nginx's static page (ADR 0007; it was the portal's
# before): /usr/local/sbin/academy-maintenance-state and its timer every 30 seconds, where systemd and the
# release are. The file names are the portal's old ones, so an installation that has them takes over by name.
# ACADEMY_MAINTENANCE_STATE_DIR and ACADEMY_SYSTEMD_DIR are for the tests.
maintenance_state() {
  local sbin=${ACADEMY_SBIN_DIR:-/usr/local/sbin} units=${ACADEMY_SYSTEMD_DIR:-/etc/systemd/system} www=${ACADEMY_MAINTENANCE_STATE_DIR:-/var/www/academy-maintenance}
  command -v systemctl >/dev/null || return 0
  [ -f "$APP_DIR/current/apps/api/dist/maintenance-state-cli.js" ] || return 0
  install -d -m 755 "$www" "$sbin" || return 1
  sed -e "s#__ACADEMY_APP_DIR__#$APP_DIR#" -e "s#__ACADEMY_ENV_FILE__#$env_file#" -e "s#__ACADEMY_NODE__#$(command -v node)#" "$dir/deploy/maintenance/state.sh" > "$sbin/academy-maintenance-state.new" &&
    chmod 755 "$sbin/academy-maintenance-state.new" && mv -f "$sbin/academy-maintenance-state.new" "$sbin/academy-maintenance-state" || return 1
  cp "$dir/deploy/maintenance/academy-maintenance-state.service" "$dir/deploy/maintenance/academy-maintenance-state.timer" "$units/" || return 1
  systemctl daemon-reload
  systemctl enable --quiet --now academy-maintenance-state.timer 9>&-
  systemctl start academy-maintenance-state.service 9>&- || warn "the maintenance window could not be written for the static page (journalctl -u academy-maintenance-state)" 2>&1
}

# Server and access logs are kept 30 days (the portal's ADR 0324; the console's ADR 0007): the journal and
# nginx's access and error logs. The journal starts a new file every day and drops what is older; nginx's logs
# are rotated daily, 30 kept. Set up on every update; ACADEMY_LOG_DAYS changes the days, and
# ACADEMY_LOG_RETENTION=no leaves the logs to whoever runs the server. Not set here: Docker's own container
# logs, the database's log and what the hosting provider keeps. It was the portal's deploy before (ADR 0007).
log_retention() {
  log "Log retention"
  if [ "${ACADEMY_LOG_RETENTION:-yes}" = no ]; then echo "logs: left to you (ACADEMY_LOG_RETENTION=no)"; return 0; fi
  local days=${ACADEMY_LOG_DAYS:-30} jdir=${ACADEMY_JOURNALD_DIR:-/etc/systemd/journald.conf.d} rotate=${ACADEMY_NGINX_LOGROTATE:-/etc/logrotate.d/nginx}
  case $days in ''|*[!0-9]*) warn "ACADEMY_LOG_DAYS is not a number: logs left as they are" 2>&1; return 0 ;; esac
  local want
  want=$(printf '[Journal]\nMaxRetentionSec=%sday\nMaxFileSec=1day' "$days")
  mkdir -p "$jdir"
  if [ "$(cat "$jdir/academy-retention.conf" 2>/dev/null)" != "$want" ]; then
    printf '%s\n' "$want" > "$jdir/academy-retention.conf"
    systemctl restart systemd-journald 9>&- >/dev/null 2>&1 || warn "journald did not restart: it keeps $days days from its next start" 2>&1
  fi
  echo "journal: $days days"
  if [ -f "$rotate" ]; then
    sed -i -E "s/^([[:space:]]*)(weekly|monthly|yearly)[[:space:]]*$/\1daily/; s/^([[:space:]]*)rotate[[:space:]]+[0-9]+/\1rotate $days/; s/^([[:space:]]*)maxage[[:space:]]+[0-9]+/\1maxage $days/" "$rotate"
    # What the file doesn't say yet goes right after its first opening brace.
    local add
    for add in daily "rotate $days" "maxage $days"; do
      grep -qE "^[[:space:]]*${add%% *}([[:space:]]|$)" "$rotate" || sed -i -E "0,/\{[[:space:]]*$/s//{\n    $add/" "$rotate"
    done
    echo "nginx logs: daily, $days kept ($rotate)"
  elif command -v nginx >/dev/null; then
    warn "$rotate is missing: nginx's logs are not rotated by the deploy" 2>&1
  fi
}

# The server's clock from official time sources (the portal's ADR 0300): PTB, BEV and METAS in chrony, next to the
# sources it has, while deploy/time.conf says OFFICIAL_TIME=on (deploy/install-time.sh). ACADEMY_OFFICIAL_TIME in
# the deploy settings (deploy.env: on or off) wins over the file, which is tracked and so can't be changed on a
# server. Its failure leaves the clock on its previous sources. It was the portal's deploy before (ADR 0007).
official_time() {
  local dir=$1 OFFICIAL_TIME=off
  [ -f "$dir/deploy/time.conf" ] && [ -x "$dir/deploy/install-time.sh" ] || return 0
  # shellcheck disable=SC1091
  . "$dir/deploy/time.conf"
  case ${ACADEMY_OFFICIAL_TIME:-} in
    on | off) OFFICIAL_TIME=$ACADEMY_OFFICIAL_TIME ;;
    "") ;;
    *) warn "ACADEMY_OFFICIAL_TIME is on or off, not \"$ACADEMY_OFFICIAL_TIME\": deploy/time.conf counts ($OFFICIAL_TIME)" 2>&1 ;;
  esac
  if [ "$OFFICIAL_TIME" != on ]; then
    [ "${ACADEMY_OFFICIAL_TIME:-}" = off ] || return 0
    # Switched off on a server that had them: the sources come out again, as install-time.sh takes them out when
    # none can be reached (its line in chrony.conf then points at an empty folder). ACADEMY_TIME_SOURCES is for the tests.
    local sources=${ACADEMY_TIME_SOURCES:-/etc/academy/chrony/official-time.sources}
    if [ -f "$sources" ]; then
      rm -f "$sources"
      { chronyc reload sources >/dev/null 2>&1 || systemctl restart chronyd 2>/dev/null || systemctl restart chrony 2>/dev/null; } 9>&- || true
      echo "official time: off (ACADEMY_OFFICIAL_TIME=off in the deploy settings): its sources are taken out of chrony again"
    else
      echo "official time: off (ACADEMY_OFFICIAL_TIME=off in the deploy settings)"
    fi
    return 0
  fi
  log "Official time"
  "$dir/deploy/install-time.sh" 9>&- || warn "the official time sources could not be set up: the clock stays as it was" 2>&1
}
