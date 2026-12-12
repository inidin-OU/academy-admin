# shellcheck shell=bash
# The update's preparation (deploy/update.sh, read before its main runs): the host probes and their certificate,
# the commit to deploy and the way back to the checkout's branch, the key files the unit reads, the settings
# shared with the portal (portal-settings) and whether the database grants are this version's.

# The host probes (ADR 0001): the console reads every server's probe with its own client certificate.
# Makes the key and the certificate once (in $CONFIG_DIR/host-probe, the key for the console's user
# only) and writes HOST_PROBES from /etc/academy/roles.env: every server named there with its roles.
# Without roles.env (one machine for everything) it reads this machine's probe on 127.0.0.1. HOST_UPDATE_LISTEN
# (ADR 0029): where the servers' update helpers fetch their orders, THIS_ADDR (127.0.0.1 without roles.env) and
# HOST_UPDATE_PORT (9101), the port academy-network opens to the servers on the console's machine.
# Returns 0 when it changed a setting (the API then needs a restart), 1 when nothing changed.
host_probe() {
  local pdir=$CONFIG_DIR/host-probe roles_file=${ACADEMY_ROLES_FILE:-/etc/academy/roles.env} list before after
  log "Host probes"
  # The API (user academy-admin) reads the certificate below: it must pass through $CONFIG_DIR, which
  # older installations made 0700 for root. 0710 lets it pass, not list; the files there stay 0600.
  chgrp academy-admin "$CONFIG_DIR" 2>/dev/null && chmod 0710 "$CONFIG_DIR" || warn "$CONFIG_DIR: the console's user can't pass through to its probe certificate" 2>&1
  # Made once, renewed with a new key before it runs out (deploy/probe-client-cert.sh, ADR 0031), here and every day.
  bash "$dir/deploy/probe-client-cert.sh" "$pdir" || { err "the probe client certificate could not be made: the console reads no server" 2>&1; return 1; }
  probe_cert_timer "$pdir"
  chown root:academy-admin "$pdir/client.key" 2>/dev/null || true
  chmod 0640 "$pdir/client.key"
  chmod 0644 "$pdir/client.crt"
  if [ -f "$roles_file" ]; then list=$(host_probe_list "$roles_file") || list=""; else list="portal,admin,web,db,lab@127.0.0.1"; fi
  before=$(grep -E '^HOST_(PROBE(S|_CERT_FILE|_KEY_FILE)|UPDATE_LISTEN)=' "$env_file" || true)
  set_env HOST_PROBES "\"$list\""
  set_env HOST_PROBE_CERT_FILE "$pdir/client.crt"
  set_env HOST_PROBE_KEY_FILE "$pdir/client.key"
  set_env HOST_UPDATE_LISTEN "$(host_update_listen "$roles_file")"
  after=$(grep -E '^HOST_(PROBE(S|_CERT_FILE|_KEY_FILE)|UPDATE_LISTEN)=' "$env_file" || true)
  echo "servers: ${list:-none (roles.env names none)}"
  [ "$before" != "$after" ]
}

# The probe client certificate's daily rotation (ADR 0031): the script as /usr/local/sbin/academy-admin-probe-cert, and
# its timer. Nothing restarts: the probes read the files every round, the update port when they changed.
probe_cert_timer() {
  local unit=${SYSTEMD_DIR:-/etc/systemd/system}
  install -m 0755 "$dir/deploy/probe-client-cert.sh" /usr/local/sbin/academy-admin-probe-cert || return 0
  printf '%s\n' "# Written by the console's update (ADR 0031)." "[Unit]" "Description=Academy console: rotate the probe client certificate when due" \
    "" "[Service]" "Type=oneshot" "ExecStart=/usr/local/sbin/academy-admin-probe-cert $1" > "$unit/academy-admin-probe-cert.service"
  printf '%s\n' "# Written by the console's update (ADR 0031)." "[Unit]" "Description=Academy console: the probe client certificate, every day" \
    "" "[Timer]" "OnCalendar=daily" "RandomizedDelaySec=1h" "Persistent=true" "" "[Install]" "WantedBy=timers.target" > "$unit/academy-admin-probe-cert.timer"
  systemctl daemon-reload && systemctl enable --quiet --now academy-admin-probe-cert.timer ||
    warn "the probe client certificate's timer isn't on: it renews only on an update" 2>&1
}

# Where the update helpers fetch their orders: THIS_ADDR:HOST_UPDATE_PORT of roles.env, 127.0.0.1:9101 without one.
host_update_listen() (
  THIS_ADDR="" HOST_UPDATE_PORT=""
  # shellcheck disable=SC1090
  [ ! -f "$1" ] || . "$1"
  [[ $THIS_ADDR =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || THIS_ADDR=127.0.0.1
  [[ ${HOST_UPDATE_PORT:-9101} =~ ^[0-9]{2,5}$ ]] || HOST_UPDATE_PORT=9101
  printf '%s:%s' "$THIS_ADDR" "${HOST_UPDATE_PORT:-9101}"
)

# One setting in the console's settings file: replaced, or added at the end.
set_env() {
  sed -i "/^$1=/d" "$env_file"
  printf '%s=%s\n' "$1" "$2" >> "$env_file"
}

# Every server named in roles.env, once, with its roles: "portal,lab@10.0.0.1 db@10.0.0.2". The live
# servers (LiveKit, relay) are LIVE_ADDRS; MONITOR_SERVERS adds any other as role[,role]@address.
host_probe_list() (
  PORTAL_ADDRS="" ADMIN_ADDRS="" WEB_ADDRS="" DB_ADDRS="" LAB_ADDRS="" LIVE_ADDRS="" MONITOR_SERVERS=""
  # shellcheck disable=SC1090
  . "$1"
  declare -A roles=()
  local order="" r a entry
  add() { [[ $2 =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || return 0; [ -n "${roles[$2]:-}" ] || order="$order $2"; [[ ",${roles[$2]:-}," == *",$1,"* ]] || roles[$2]=${roles[$2]:+${roles[$2]},}$1; }
  for r in portal admin web db lab live; do
    eval "a=\${$(printf '%s' "$r" | tr a-z A-Z)_ADDRS:-}"
    for entry in $a; do add "$r" "$entry"; done
  done
  for entry in $MONITOR_SERVERS; do
    [[ $entry =~ ^([a-z]+(,[a-z]+)*)@(.+)$ ]] || continue
    a=${BASH_REMATCH[3]}
    for r in ${BASH_REMATCH[1]//,/ }; do add "$r" "$a"; done
  done
  local out=""
  for a in $order; do out="${out:+$out }${roles[$a]}@$a"; done
  printf '%s' "$out"
)

# What this update deploys (the operator pulls by hand; this never pulls, never fetches and never moves the
# branch, as the portal's ADR 0481). It compares with origin/main as the operator's git pull left it. Without a
# request the target is HEAD, which must be origin/main's: neither behind it nor with commits it hasn't. A <commit>
# must be on origin/main; it is checked out for the build, and the checkout goes back on its branch when this ends,
# so no detached HEAD is left for the next git pull. No origin/main in the checkout: a warning, and the checkout
# as it is. Sets commit and branch.
deploy_target() {
  local request=$1 origin="" behind ahead
  branch=$(repo_git symbolic-ref --quiet --short HEAD 9>&-) ||
    fail "the checkout is on no branch (an older deploy/update.sh left it there): sudo git -C $dir checkout main && sudo git -C $dir pull --ff-only, then this again"
  origin=$(repo_git rev-parse --verify --quiet 'refs/remotes/origin/main^{commit}' 9>&-) ||
    warn "no origin/main in this checkout to compare with: deploying the checkout as it is" 2>&1
  if [ -z "$request" ]; then
    commit=$(repo_git rev-parse HEAD)
    [ -n "$origin" ] || return 0
    behind=$(repo_git rev-list --count "HEAD..$origin")
    [ "$behind" = 0 ] || fail "this checkout is $behind commits behind origin/main: git pull first"
    ahead=$(repo_git rev-list --count "$origin..HEAD")
    [ "$ahead" = 0 ] || fail "HEAD isn't on origin/main"
    return 0
  fi
  commit=$(repo_git rev-parse --verify --quiet "$request^{commit}" 9>&-) || fail "unknown commit $request"
  repo_git merge-base --is-ancestor "$commit" "${origin:-HEAD}" 9>&- || fail "$request isn't on origin/main"
  [ "$commit" != "$(repo_git rev-parse HEAD)" ] || return 0
  ui_on_exit back_to_branch
  repo_git checkout --quiet --detach "$commit" 9>&- || fail "$request could not be checked out"
}

# The checkout back on its branch after a <commit> was built (deploy_target).
back_to_branch() {
  repo_git checkout --quiet "$branch" 9>&- 2>/dev/null || warn "the checkout is still on ${commit:0:12}: sudo git -C $dir checkout $branch" 2>&1
}

# academy-admin-api.service reads the shared keys' files after admin.env (EnvironmentFile=, read by systemd as root,
# so the files stay root only; the later file wins). A unit from before them gets the lines here, then systemd
# reloads. Returns 1 when the unit isn't there or names no admin.env to put them after. ACADEMY_SYSTEMD_DIR is for the tests.
unit_key_files() {
  local unit=${ACADEMY_SYSTEMD_DIR:-/etc/systemd/system}/academy-admin-api.service tmp
  [ -f "$unit" ] || { err "no $unit (install.sh writes it)"; return 1; }
  tmp=$(mktemp "$unit.XXXXXX") || return 1
  if ! awk -v env="$env_file" -v k1="EnvironmentFile=$(key_file CONSOLE_KMS_KEY)" -v k2="EnvironmentFile=$(key_file MAIL_SETTINGS_KEY)" '
    $0 == k1 || $0 == k2 { next }
    { print }
    !done && ($0 == "EnvironmentFile=" env || $0 == "EnvironmentFile=-" env) { print k1; print k2; done = 1 }
    END { exit !done }' "$unit" > "$tmp"; then
    rm -f "$tmp"
    warn "$unit has no EnvironmentFile=$env_file to read the key files after"
    return 1
  fi
  if cmp -s "$tmp" "$unit"; then rm -f "$tmp"; return 0; fi
  chmod 644 "$tmp" && mv -f "$tmp" "$unit" || { rm -f "$tmp"; return 1; }
  systemctl daemon-reload 9>&-
  echo "academy-admin-api.service reads the key files in $KEYS_DIR (after $env_file)"
}

# What the console shares with the portal (deploy/lib.sh sync_portal_settings), copied in an
# explicit step only; the API restarts when it changed something and a version runs.
portal_settings() {
  # A console installed before the portal (the portal's ADR 0449) has none noted yet: the portal's
  # default place, noted for the next time.
  if [ -z "$portal_env" ] && [ -r /etc/Academy-api.env ]; then
    portal_env=/etc/Academy-api.env
    sed -i '/^PORTAL_ENV=/d' "$config" && echo "PORTAL_ENV=$portal_env" >> "$config"
  fi
  [ -n "$portal_env" ] || fail "no PORTAL_ENV in $config, and no /etc/Academy-api.env: install the portal, or copy its settings here and name them there"
  log "The settings shared with the portal ($portal_env)"
  if sync_portal_settings "$portal_env" "$env_file" && [ -L "$APP_DIR/current" ]; then
    log "Restarting academy-admin-api.service"
    systemctl restart academy-admin-api.service 9>&-
    healthy || fail "the API doesn't answer after the restart"
  fi
  import_portal_mail
  import_portal_operator_settings
  return 0
}

# The portal's mail settings (SMTP_URL, M365_*, MAIL_FROM, MAIL_REPLY_DOMAIN, MAIL_INBOUND_AUTHSERV_ID)
# into the console's Mail, sealed with MAIL_SETTINGS_KEY, once, while the console has none saved (its
# ADR 0002, 0003): the only time they are read; the portal no longer sends with them. The portal's settings go in on stdin, never as arguments.
import_portal_mail() {
  [ -n "$portal_env" ] && [ -r "$portal_env" ] && [ -f "$APP_DIR/current/apps/api/dist/mail-import-cli.js" ] || return 0
  (cd "$APP_DIR/current/apps/api" && node "${node_env[@]}" dist/mail-import-cli.js < "$portal_env") 9>&- ||
    warn "the portal's mail settings weren't imported (above): set them under Mail in the console" 2>&1
}

# The operator's settings the portal read from its environment before the console kept them (the
# source agent's budgets and the rest of settings-import.ts) into
# platform_settings, once each: a value saved in the console stays. The portal's settings go in on stdin.
import_portal_operator_settings() {
  [ -n "$portal_env" ] && [ -r "$portal_env" ] && [ -f "$APP_DIR/current/apps/api/dist/settings-import-cli.js" ] || return 0
  (cd "$APP_DIR/current/apps/api" && node "${node_env[@]}" dist/settings-import-cli.js < "$portal_env") 9>&- ||
    warn "some of the portal's operator settings weren't imported (above): set them in the console" 2>&1
}

# Whether the database has the grants of this checkout's role files: deploy/db/setup.sh notes their
# hash on the schema admin (read here as the console's own role).
grants_current() {
  local want have
  want="academy-admin db-setup $(cat "$dir/deploy/database-role.sql" "$dir/deploy/database-role-split.sql" "$dir/deploy/db/platform-move.sql" | sha256sum | cut -d' ' -f1)"
  have=$(db_env "$(setting "$env_file" DATABASE_URL)" psql -X -qtA -c "select obj_description('admin'::regnamespace, 'pg_namespace')" 9>&-) || return 1
  [ "$have" = "$want" ] && echo "the console's database grants are this version's" && return 0
  echo "the database has the grants of other role files than this version's (${have:-none noted})"
  return 1
}
