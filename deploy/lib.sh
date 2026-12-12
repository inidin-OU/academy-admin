# What deploy/update.sh and install.sh both need (sourced, never run): reading the portal's settings,
# SQL as the database's superuser (roles and grants only: never a query on the portal's tables, whose
# triggers and views would run as the superuser), the console's two database roles, and copying the
# settings the console shares with the portal. The shared keys are deploy/keys.sh's (one file each under
# /etc/academy/keys), sourced here.
# shellcheck shell=bash

# Status lines and the run's verdict (log, say, ok, warn, err, fail): deploy/ui.sh, ADR 0626.
# shellcheck source=deploy/ui.sh
declare -F ui_end >/dev/null || . "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/ui.sh"

# shellcheck source=deploy/keys.sh
. "$(dirname "${BASH_SOURCE[0]}")/keys.sh"

# The last value of a setting in an env file ("" when it isn't there or the file is missing).
setting() { [ -f "$1" ] || return 0; sed -n "s/^$2=//p" "$1" | tail -1; }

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

# Where the portal's database is, as seen from here: ACADEMY_PORTAL_DATABASE_URL when the portal's
# settings were copied from another server (their DATABASE_URL then names that server's 127.0.0.1),
# else the portal's own DATABASE_URL.
portal_database_url() { if [ -n "${ACADEMY_PORTAL_DATABASE_URL:-}" ]; then printf '%s' "$ACADEMY_PORTAL_DATABASE_URL"; else setting "$1" DATABASE_URL; fi; }

# The oldest portal migration the console works with (CORE_SCHEMA_MIN's default in apps/api/src/config.ts).
core_schema_min() { sed -nE 's/^ *CORE_SCHEMA_MIN: z\.string\(\)\.default\("([^"]+)"\).*/\1/p' "$1/apps/api/src/config.ts" | head -1; }

# SQL on stdin as the database's superuser: ACADEMY_DB_SUPERUSER_URL (a database on another server),
# else in its Docker container, else as the postgres user. superuser_psql <port> <database>.
superuser_psql() {
  local port=$1 db=$2 container
  if [ -n "${ACADEMY_DB_SUPERUSER_URL:-}" ]; then
    command -v psql >/dev/null || return 1
    psql -v ON_ERROR_STOP=1 -qtA "$ACADEMY_DB_SUPERUSER_URL" 9>&-
    return
  fi
  container=$(postgres_container "$port")
  if [ -n "$container" ]; then
    docker exec -i "$container" sh -c 'psql -v ON_ERROR_STOP=1 -qtA -U "${POSTGRES_USER:-postgres}" -d "$1"' sh "$db" 9>&-
  elif id postgres >/dev/null 2>&1 && command -v psql >/dev/null; then
    runuser -u postgres -- psql -v ON_ERROR_STOP=1 -qtA -d "$db" 9>&-
  else
    return 1
  fi
}

postgres_container() {
  local port=$1
  command -v docker >/dev/null || return 0
  docker ps --format '{{.Names}}|{{.Image}}|{{.Ports}}' 9>&- 2>/dev/null | awk -F'|' -v p=":$port->" '
    $2 ~ /postgres|pgvector/ { n++; only = $1; if (index($3, p)) { print $1; found = 1; exit } }
    END { if (!found && n == 1) print only }'
}

# The first port from $1 on on which nothing listens, on any address.
free_port() {
  local p
  for p in $(seq "$1" $(( $1 + 98 ))); do
    if command -v ss >/dev/null; then ss -Hltn "( sport = :$p )" 2>/dev/null | grep -q . || { echo "$p"; return; }
    else (exec 3<>"/dev/tcp/127.0.0.1/$p") 2>/dev/null || { echo "$p"; return; }; fi
  done
}

# What the console shares with the portal, copied from the portal's settings in an explicit step: the
# platform's name (MAIL_FROM), the portal API's public address
# (its PUBLIC_API_URL, here PORTAL_API_URL), its door for lab nodes in the private network (its
# LAB_DOOR_URL with its lab CA, here PORTAL_LAB_DOOR_URL), whether its lab tunnel is set up
# (PORTAL_LAB_TUNNEL) and its cell (its CELL_ID, here PORTAL_CELL_ID: whose academy is the platform's own).
# sync_portal_settings <the portal's settings> <the console's settings>; returns 0 when the console's changed.
sync_portal_settings() {
  local portal_env=$1 env_file=$2 key value tunnel="false" wanted="" tmp
  [ -f "$portal_env" ] || { err "the portal's settings ($portal_env) are missing: the shared settings stay as they are" 2>&1; return 1; }
  # Never the portal's master key: a KMS_MASTER_KEY an older deploy copied goes below (the console
  # refuses to start with it in production).
  # CONSOLE_KMS_KEY is the console's own since the portal's ADR 0449, in its file under KEYS_DIR (deploy/keys.sh):
  # made by the console, or taken over once from a portal installed before it, and never from the portal again.
  # The platform's mail is set in the console itself since its ADR 0002 (mail_settings, and the mail
  # server's state the portal's root job writes): no MAIL_RELAY_AVAILABLE or MAIL_REPLY_DOMAIN any more;
  # copies of them an older deploy made go below. MAIL_FROM only names the platform in the console.
  # The organisations' default AI budget is the console's setting (Settings → Defaults):
  # AI_DAILY_TOKEN_BUDGET is no longer copied; an older copy goes below.
  value=$(setting "$portal_env" MAIL_FROM)
  [ -n "$value" ] && wanted+="MAIL_FROM=$value"$'\n'
  value=$(setting "$portal_env" PUBLIC_API_URL)
  [ -n "$value" ] && wanted+="PORTAL_API_URL=$value"$'\n'
  value=$(setting "$portal_env" CELL_ID)
  [ -n "$value" ] && wanted+="PORTAL_CELL_ID=$value"$'\n'
  [ -n "$(setting "$portal_env" LAB_TUNNEL_ENDPOINT)" ] && [ -n "$(setting "$portal_env" LAB_TUNNEL_HUB_KEY)" ] && tunnel="true"
  wanted+="PORTAL_LAB_TUNNEL=$tunnel"$'\n'
  # The door only as https://<private IPv4>:<port> and with its CA (the portal's lab_door writes both).
  value=$(setting "$portal_env" LAB_DOOR_URL)
  if [[ $value =~ ^https://[0-9]{1,3}(\.[0-9]{1,3}){3}:[0-9]{1,5}$ ]] && [ -n "$(setting "$portal_env" LAB_DOOR_CA_FILE)" ]; then
    wanted+="PORTAL_LAB_DOOR_URL=$value"$'\n'
    # Its CA certificate (no key), which a lab node pairing with the console gets (portal ADR 0492).
    wanted+="PORTAL_LAB_DOOR_CA_FILE=$(setting "$portal_env" LAB_DOOR_CA_FILE)"$'\n'
  fi
  # Once, on an older installation without a key file yet: the portal's copy, while the console has none of its
  # own. A native console's install.sh and deploy/update.sh take it into its file at once (and drop this copy); a
  # Docker console keeps it in its settings, as before.
  if ! keys_ready CONSOLE_KMS_KEY && [ -z "$(setting "$env_file" CONSOLE_KMS_KEY)" ] && [ -n "$(setting "$portal_env" CONSOLE_KMS_KEY)" ]; then
    wanted+="CONSOLE_KMS_KEY=$(setting "$portal_env" CONSOLE_KMS_KEY)"$'\n'
  fi
  tmp=$(umask 077; mktemp "$env_file.XXXXXX")
  {
    grep -vE '^(# Copied from the portal |(KMS_MASTER_KEY|MAIL_REPLY_DOMAIN|MAIL_FROM|AI_DAILY_TOKEN_BUDGET|MAIL_RELAY_AVAILABLE|PORTAL_API_URL|PORTAL_LAB_TUNNEL|PORTAL_LAB_DOOR_URL|PORTAL_LAB_DOOR_CA_FILE|PORTAL_CELL_ID)=)' "$env_file" || true
    printf '# Copied from the portal by every deploy (%s): change them there.\n%s' "$portal_env" "$wanted"
  } > "$tmp"
  if cmp -s "$tmp" "$env_file"; then rm -f "$tmp"; return 1; fi
  chmod 600 "$tmp" && mv "$tmp" "$env_file"
  echo "the portal's shared settings were copied into $env_file"
  return 0
}

# The shared keys (deploy/keys.sh), made only by the console: CONSOLE_KMS_KEY (the portal's ADR 0442) seals what
# the console manages for the portal, MAIL_SETTINGS_KEY (the console's ADR 0003) the platform's mail secrets alone.
# The one-time take-over first: a copy in the console's settings (an installation from before the key files), then
# the portal's CONSOLE_KMS_KEY where the console has none (a portal installed before the console). Then whatever is
# still missing is made with key_set, and the copies in the settings go. A key in the settings that differs from
# its file stops it (returns 2): one of them opens what was sealed, the other doesn't, and nothing guesses which.
# make_keys <the console's settings> [<the portal's settings>]; returns 0 when it made a key, 1 when none was
# needed, 2 when it stopped.
make_keys() {
  local env_file=$1 portal_env=${2:-} name made=1
  # shellcheck disable=SC2086 # the names, one word each
  keys_take_over "$env_file" $KEYS_SHARED || {
    warn "a shared key in $env_file differs from its file in $KEYS_DIR (above): the copies stay in $env_file. Find out which one opens the sealed settings (the console's Mail and Settings say what they can't open), keep that one in $KEYS_DIR and remove the other from $env_file, then run this again"
    return 2
  }
  if [ -z "$(key_get CONSOLE_KMS_KEY)" ] && [ -n "$portal_env" ] && [ -r "$portal_env" ]; then
    keys_take_over "$portal_env" CONSOLE_KMS_KEY || { warn "CONSOLE_KMS_KEY of $portal_env couldn't be taken over"; return 2; }
  fi
  # A value that isn't a key, in its file or in the settings, is never replaced: what it sealed would be lost.
  for name in $KEYS_SHARED; do
    key_valid "$(key_get "$name")" && continue
    if [ -n "$(key_get "$name")" ] || [ -n "$(key_from "$env_file" "$name")" ]; then
      warn "$name in $(key_file "$name") or $env_file isn't 32 bytes in base64: put the right one into $(key_file "$name"), then run this again"
      return 2
    fi
  done
  for name in $KEYS_SHARED; do
    key_valid "$(key_get "$name")" && continue
    key_set "$name" "$(head -c 32 /dev/urandom | base64)" || return 2
    echo "$name: made in $(key_file "$name") (root only; keep a copy elsewhere: what it seals can't be opened without it)"
    made=0
  done
  keys_drop_copies "$env_file"
  # The notes the console's older deploys wrote above their copies, once those are gone.
  if [ -f "$env_file" ] && [ -z "$(key_from "$env_file" CONSOLE_KMS_KEY)$(key_from "$env_file" MAIL_SETTINGS_KEY)" ]; then
    sed -i -e "/^# The console's key for the secrets it seals for the portal/d" -e "/^# The key of the platform's mail secrets (ADR 0003)/d" "$env_file"
  fi
  return "$made"
}

# node's --env-file arguments, one per line: the console's settings, then the shared keys' files (deploy/keys.sh),
# which win over the settings. Whatever the console's deploy starts with node reads the keys from their files
# (one source per key). node_env_files <the console's settings>.
node_env_files() {
  local name
  printf -- '--env-file=%s\n' "$1"
  for name in $KEYS_SHARED; do printf -- '--env-file-if-exists=%s\n' "$(key_file "$name")"; done
}

# The console's database roles' SQL (deploy/database-role.sql or deploy/database-role-split.sql) with
# its parts filled in, on stdout: role_sql <repository> <file> <password> <the core role's password>
# <database> <the portal's role>. Passwords made here are letters and digits only, so they need no
# quoting in SQL; database_roles refuses others.
role_sql() {
  sed -e "s/{{core_role}}/academy_admin_core/g" -e "s/{{role}}/academy_admin/g" -e "s/{{core_password}}/$4/g" -e "s/{{password}}/$3/g" \
    -e "s/{{database}}/$5/g" -e "s/{{owner}}/$6/g" "$1/deploy/$2"
}

# A password of 40 letters and digits.
new_password() { head -c 48 /dev/urandom | base64 | tr -d '/+=\n' | head -c 40; }

# The console's two database roles (deploy/database-role.sql), on every deploy: the core role
# academy_admin_core where it is missing (its password made here), its grants on the portal's tables
# as they are now, and CORE_DATABASE_URL in the console's settings (the same host and database as
# DATABASE_URL). It takes nothing from academy_admin that the API uses while its settings lack
# CORE_DATABASE_URL (then it reads the portal's tables with academy_admin too): that is
# split_database_roles, once the API runs with both roles.
# database_roles <repository> <the console's settings> <the portal's role> <command running SQL on
# stdin as the database's superuser…>. Returns 0 when it wrote CORE_DATABASE_URL (restart the API
# before the split), 1 when the settings stayed as they were, 2 when the roles couldn't be set up.
database_roles() {
  local repo=$1 env_file=$2 owner=$3 url core password core_password db tmp
  shift 3
  url=$(setting "$env_file" DATABASE_URL)
  core=$(setting "$env_file" CORE_DATABASE_URL)
  password=$(url_part password "$url")
  db=$(url_part db "$url")
  [ -n "$url" ] && [ -n "$db" ] || { warn "no DATABASE_URL in $env_file: the console's database roles stay as they are" 2>&1; return 2; }
  [ -n "$owner" ] || { warn "the portal's database role isn't known (its DATABASE_URL): the console's database roles stay as they are" 2>&1; return 2; }
  if [ -n "$core" ]; then core_password=$(url_part password "$core"); else core_password=$(new_password); fi
  [[ $password =~ ^[A-Za-z0-9]+$ && $core_password =~ ^[A-Za-z0-9]+$ && $db =~ ^[A-Za-z0-9_-]+$ && $owner =~ ^[A-Za-z0-9_-]+$ ]] ||
    { warn "the database passwords or names in $env_file aren't letters and digits only: set up the roles by hand (deploy/database-role.sql)" 2>&1; return 2; }
  role_sql "$repo" database-role.sql "$password" "$core_password" "$db" "$owner" | "$@" >/dev/null ||
    { warn "the console's database roles could not be set up as the database's superuser (above)" 2>&1; return 2; }
  [ -z "$core" ] || return 1
  core=$(printf '%s' "$url" | sed -E "s#^([a-z]+://)[^@]*@#\1academy_admin_core:$core_password@#")
  tmp=$(umask 077; mktemp "$env_file.XXXXXX")
  { cat "$env_file"
    printf "# The role for the portal's tables (deploy/database-role.sql), made by the deploy; DATABASE_URL is for the console's own schema.\nCORE_DATABASE_URL=%s\n" "$core"
  } > "$tmp"
  chmod 600 "$tmp" && mv "$tmp" "$env_file"
  echo "the database role academy_admin_core is set up; CORE_DATABASE_URL is in $env_file"
  return 0
}

# The facts the split changes about academy_admin, as one line (from the catalog only: no table of the
# portal's is read): BYPASSRLS, usage and create on public, its rights on tables and sequences there,
# the default privileges there for it, its settings.
role_state_sql() {
  cat <<'SQL'
select r.rolbypassrls, has_schema_privilege(r.oid, 'public', 'usage'), has_schema_privilege(r.oid, 'public', 'create'),
  (select count(*) from pg_class c, aclexplode(c.relacl) a where c.relnamespace = 'public'::regnamespace and a.grantee = r.oid),
  (select count(*) from pg_default_acl d, aclexplode(d.defaclacl) a where d.defaclnamespace = 'public'::regnamespace and a.grantee = r.oid),
  (select coalesce(string_agg(array_to_string(s.setconfig, ','), ';'), '') from pg_db_role_setting s where s.setrole = r.oid)
from pg_roles r where r.rolname = 'academy_admin';
SQL
}

# Takes academy_admin out of the portal's schema (deploy/database-role-split.sql), on every deploy
# once the console's settings name CORE_DATABASE_URL and the API runs with both roles.
# split_database_roles <repository> <the console's settings> <the portal's role> <superuser command…>.
# Returns 0 when that changed academy_admin (restart the API: its connections take the new
# search_path), 1 when it was split already, 2 when it couldn't be.
split_database_roles() {
  local repo=$1 env_file=$2 owner=$3 db before after
  shift 3
  [ -n "$(setting "$env_file" CORE_DATABASE_URL)" ] || { warn "no CORE_DATABASE_URL in $env_file: academy_admin keeps its rights on the portal's tables" 2>&1; return 2; }
  db=$(url_part db "$(setting "$env_file" DATABASE_URL)")
  [[ $db =~ ^[A-Za-z0-9_-]+$ && $owner =~ ^[A-Za-z0-9_-]+$ ]] || { warn "the database or the portal's role isn't known: academy_admin keeps its rights on the portal's tables" 2>&1; return 2; }
  before=$(role_state_sql | "$@") || return 2
  role_sql "$repo" database-role-split.sql "" "" "$db" "$owner" | "$@" >/dev/null ||
    { warn "academy_admin could not be taken out of the portal's schema (above)" 2>&1; return 2; }
  after=$(role_state_sql | "$@") || return 2
  [ "$before" != "$after" ] || return 1
  echo "academy_admin has no rights on the portal's schema any more"
  return 0
}

# /etc/academy/roles.env, which academy-network makes this machine's firewall from and the console's
# update reads its list of servers from (ADR 0001). Written by whichever installer runs on the
# machine, the console's first (the portal's ADR 0449): what is set now wins, what the file had stays,
# this machine's roles are added to its ACADEMY_ROLES. write_roles_env <file> <this machine's roles…>.
ROLES_KEYS="THIS_ADDR PORTAL_ADDRS ADMIN_ADDRS WEB_ADDRS DB_ADDRS LAB_ADDRS LIVE_ADDRS MONITOR_SERVERS ADMIN_SSH_FROM SSH_PORT LAB_NODES RTC_ADDRS RTC_TCP_PORTS RTC_UDP_PORTS RTC_REDIS_PORT TURN_TCP_PORTS TURN_UDP_PORTS"
write_roles_env() {
  local file=$1 key old roles r
  shift
  for key in $ROLES_KEYS; do
    [ -z "${!key:-}" ] || continue
    old=$(setting "$file" "$key" | tr -d "\"'")
    printf -v "$key" '%s' "$old"
  done
  roles=$(setting "$file" ACADEMY_ROLES | tr -d "\"'")
  for r in "$@"; do case " $roles " in *" $r "*) ;; *) roles="${roles:+$roles }$r" ;; esac; done
  install -d -m 755 "$(dirname "$file")"
  (
    umask 077
    cat > "$file.new" <<ROLES
# Written by the installers (the console's first): the private addresses; academy-network makes this
# machine's firewall from it. Root only. Spaces between addresses.
ACADEMY_ROLES="$roles"
THIS_ADDR=$THIS_ADDR
PORTAL_ADDRS="$PORTAL_ADDRS"
ADMIN_ADDRS="$ADMIN_ADDRS"
WEB_ADDRS="$WEB_ADDRS"
DB_ADDRS="$DB_ADDRS"
LAB_ADDRS="$LAB_ADDRS"
# Only for the server status (the console's ADR 0001): live servers, and any other server as role[,role]@address.
LIVE_ADDRS="$LIVE_ADDRS"
MONITOR_SERVERS="$MONITOR_SERVERS"
ADMIN_SSH_FROM="$ADMIN_SSH_FROM"
SSH_PORT=${SSH_PORT:-22}
# How lab nodes reach the portal (the portal's ADR 0213): internal (the private network, its door with TLS) or wireguard.
LAB_NODES=${LAB_NODES:-internal}
# Media servers (the portal's ADR 0480): their ports when not LiveKit's defaults, and a media cluster's own
# Redis on the database server (RTC_REDIS_PORT, open to RTC_ADDRS only).
RTC_ADDRS="${RTC_ADDRS:-}"
RTC_TCP_PORTS="${RTC_TCP_PORTS:-}"
RTC_UDP_PORTS="${RTC_UDP_PORTS:-}"
RTC_REDIS_PORT=${RTC_REDIS_PORT:-}
# A TURN server's ports when not coturn's defaults (the portal's ADR 0484).
TURN_TCP_PORTS="${TURN_TCP_PORTS:-}"
TURN_UDP_PORTS="${TURN_UDP_PORTS:-}"
ROLES
  )
  mv "$file.new" "$file"
}

# academy-network into /usr/local/sbin (this repository's copy is the source for the console's hosts, the portal's
# for lab nodes, ADR 0007; the portal's update only checks the version): the one with the higher
# ACADEMY_NETWORK_VERSION stays. network_tool <this checkout's copy>.
network_tool() {
  local src=$1 have want
  want=$(bash "$src" version 2>/dev/null || echo 0)
  have=$( [ -x /usr/local/sbin/academy-network ] && /usr/local/sbin/academy-network version 2>/dev/null || echo 0)
  [[ $have =~ ^[0-9]+$ ]] || have=0
  if [ "$want" -gt "$have" ]; then
    install -m 0755 "$src" /usr/local/sbin/academy-network
    echo "academy-network $want in /usr/local/sbin: sudo academy-network check, then apply, then confirm from a new SSH session"
  fi
}

# What academy-network says of this machine's firewall (version 6 on): whether it is the only one, else what
# to do. Only shown; the update never loads rules (apply and confirm are by hand, from a new SSH session).
network_status() {
  local tool=${ACADEMY_NETWORK_TOOL:-/usr/local/sbin/academy-network} have
  [ -x "$tool" ] || return 0
  have=$("$tool" version 2>/dev/null || echo 0)
  [[ $have =~ ^[0-9]+$ ]] && [ "$have" -ge 6 ] || return 0
  "$tool" status 2>&1 | sed 's/^/firewall: /' || true
}
