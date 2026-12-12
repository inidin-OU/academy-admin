#!/usr/bin/env bash
# The console's part of the database (each repository installs from its own checkout):
# its two roles academy_admin (the schema `admin`, no rights on the portal's schema) and
# academy_admin_core (the portal's tables the console's code names, no BYPASSRLS, its policies: the
# portal's ADR 0442), from deploy/database-role.sql and deploy/database-role-split.sql of this
# checkout. Run by `install.sh` and `install.sh --db-setup`; idempotent. The console is installed
# first (the portal's ADR 0449): this makes the database DB_NAME with its extensions (btree_gist,
# vector) when it isn't there, the console's schemas `admin` and `platform`, and the roles the portal
# reads `platform` with. On an installation made before it, it moves the operator's tables from the
# portal's schema into `platform` (deploy/db/platform-move.sql) once the portal's new version is in,
# then gives the rights on them (apps/api/sql/platform-grants.sql). After a portal update that adds
# tables the console uses, run it again (install.sh --db-setup).
#
#   deploy/db/setup.sh <the console's settings file>
#
# The database server's admin user (DB_ADMIN_USER, default postgres) is asked for its password,
# hidden, or it is read from DB_ADMIN_PASSWORD_FILE (a file only root reads; delete it afterwards).
# The password is never stored: not in a file, not in a log, not as an argument (psql gets it in
# its environment only). The admin sets up roles and grants and reads the catalog, never a table of
# the portal's. DB_HOST, DB_PORT (5432), DB_NAME (academy), DB_SSLMODE (verify-full; require or disable on this machine only) and DB_SSL_CA_FILE
# (the database server's CA, used with verify-full only) say where the database is; TLS is DB_SSLMODE as
# given, never stricter because a CA file is there. The roles' passwords are
# made here once and written into the settings file (DATABASE_URL, CORE_DATABASE_URL); a second run
# keeps them. The portal's role, the owner of its tables, is PORTAL_DB_ROLE (academy_portal).
set -euo pipefail

here=$(cd "$(dirname "$(readlink -f "$0")")/../.." && pwd)
# shellcheck source=deploy/lib.sh
. "$here/deploy/lib.sh"

# Status lines and the run's verdict (log, say, ok, warn, err, fail): deploy/ui.sh, ADR 0626.
# shellcheck source=deploy/ui.sh
declare -F ui_end >/dev/null || . "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/../ui.sh"

env_file=${1:?usage: deploy/db/setup.sh <the console settings file>}
[ -f "$env_file" ] || fail "no settings file $env_file"
: "${DB_HOST:?DB_HOST is needed}"
DB_PORT=${DB_PORT:-5432} DB_NAME=${DB_NAME:-academy} DB_SSLMODE=${DB_SSLMODE:-verify-full}
DB_ADMIN_USER=${DB_ADMIN_USER:-postgres} PORTAL_DB_ROLE=${PORTAL_DB_ROLE:-academy_portal}
[[ $DB_NAME =~ ^[a-z_][a-z0-9_]{0,62}$ && $PORTAL_DB_ROLE =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || fail "DB_NAME and PORTAL_DB_ROLE are names (letters, digits, _)"
[[ $DB_PORT =~ ^[0-9]{1,5}$ ]] || fail "DB_PORT is a number"
case $DB_SSLMODE in require | verify-full | disable) ;; *) fail "DB_SSLMODE is require, verify-full or disable" ;; esac
# Past this machine only with the certificate checked (portal ADR 0615): the API refuses any other sslmode there.
case $DB_HOST in
  localhost | 127.* | ::1) ;;
  *) [ "$DB_SSLMODE" = verify-full ] || fail "DB_SSLMODE=$DB_SSLMODE: the database server $DB_HOST is another machine, so only verify-full (TLS with its certificate checked; DB_SSL_CA_FILE, its CA)" ;;
esac
# The CA counts with verify-full only: DB_SSLMODE is taken as given.
[ "$DB_SSLMODE" = verify-full ] || DB_SSL_CA_FILE=""
[ "$DB_SSLMODE" != verify-full ] || [ -r "${DB_SSL_CA_FILE:-}" ] || fail "DB_SSLMODE=verify-full needs the database server's CA: DB_SSL_CA_FILE ${DB_SSL_CA_FILE:-is empty} can't be read"
command -v psql > /dev/null || fail "psql is needed (the package postgresql-client)"

admin_password=""
if [ -n "${DB_ADMIN_PASSWORD_FILE:-}" ]; then
  [ -r "$DB_ADMIN_PASSWORD_FILE" ] || fail "DB_ADMIN_PASSWORD_FILE $DB_ADMIN_PASSWORD_FILE can't be read"
  admin_password=$(head -n 1 "$DB_ADMIN_PASSWORD_FILE" | tr -d '\r')
elif [ -t 0 ]; then
  read -r -s -p "The admin user's password (hidden, kept nowhere): " admin_password
  echo
fi
[ -n "$admin_password" ] || fail "no password for $DB_ADMIN_USER: give DB_ADMIN_PASSWORD_FILE, or run it on a terminal"

# SQL on stdin as the admin user. The connection's parts come from the environment (libpq's PG*),
# the password too: nothing of it is in an argument.
admin_sql() {
  (
    # Exported in this subshell only: an argument of env or psql would show in ps.
    export PGPASSWORD=$admin_password PGHOST=$DB_HOST PGPORT=$DB_PORT PGDATABASE=$DB_NAME PGUSER=$DB_ADMIN_USER
    export PGSSLMODE=$DB_SSLMODE PGCONNECT_TIMEOUT=10 PGAPPNAME=academy-admin-setup
    [ -z "${DB_SSL_CA_FILE:-}" ] || export PGSSLROOTCERT=$DB_SSL_CA_FILE
    exec psql -X -v ON_ERROR_STOP=1 -qtA 9>&-
  )
}

echo "the database $DB_NAME on $DB_HOST:$DB_PORT as $DB_ADMIN_USER"
# The database itself, where the console comes first (the portal's ADR 0449).
there=$(echo "select count(*) from pg_database where datname = '$DB_NAME'" | DB_NAME=postgres admin_sql) ||
  fail "the database server doesn't let $DB_ADMIN_USER in (address, port, password, TLS: DB_SSLMODE=$DB_SSLMODE)"
if [ "$there" != 1 ]; then
  echo "create database \"$DB_NAME\"" | DB_NAME=postgres admin_sql > /dev/null || fail "the database $DB_NAME could not be made (may $DB_ADMIN_USER create databases?)"
  echo "database $DB_NAME: made"
fi
# The extensions the portal's tables need, which only the server's admin may make (pgvector where installed).
admin_sql > /dev/null <<'SQL' || fail "the extensions btree_gist and vector could not be made (above)"
create extension if not exists btree_gist schema public;
do $$ begin
  if exists (select from pg_available_extensions where name = 'vector') then
    create extension if not exists vector schema public;
  end if;
end $$;
SQL
state=$(admin_sql <<SQL
select 'portal:' || (to_regclass('public.schema_migrations') is not null);
select 'owner:' || coalesce((select case when rolsuper then 'superuser' else 'ok' end from pg_roles where rolname = '$PORTAL_DB_ROLE'), 'missing');
SQL
) || fail "the database doesn't answer as $DB_ADMIN_USER (above)"
if printf '%s\n' "$state" | grep -qx 'portal:true'; then echo "the portal's tables are there"
else echo "no portal in $DB_NAME yet: the console is set up alone (the portal comes after it)"; fi
case $(printf '%s\n' "$state" | sed -n 's/^owner://p') in
  superuser) fail "the portal's role $PORTAL_DB_ROLE is a superuser and could read the console's schema: give the portal a role without (its ADR 0263)" ;;
esac

# The roles' passwords: those in the settings, else new ones (letters and digits only, no quoting in SQL).
url=$(setting "$env_file" DATABASE_URL)
core=$(setting "$env_file" CORE_DATABASE_URL)
password=$(url_part password "$url")
core_password=$(url_part password "$core")
[ -n "$password" ] || password=$(new_password)
[ -n "$core_password" ] || core_password=$(new_password)
[[ $password =~ ^[A-Za-z0-9]{24,64}$ && $core_password =~ ^[A-Za-z0-9]{24,64}$ ]] ||
  fail "the database passwords in $env_file aren't 24 to 64 letters and digits: set up the roles by hand (deploy/database-role.sql)"

echo "the roles academy_admin and academy_admin_core (deploy/database-role.sql, deploy/database-role-split.sql)"
{ role_sql "$here" database-role.sql "$password" "$core_password" "$DB_NAME" "$PORTAL_DB_ROLE"
  role_sql "$here" database-role-split.sql "" "" "$DB_NAME" "$PORTAL_DB_ROLE"; } | admin_sql > /dev/null ||
  fail "the console's database roles could not be set up (above)"
# The operator's tables of an installation made before the schema `platform`: moved once the portal's
# new version is in (the file says so itself when it waits), then the rights on `platform`.
echo "the operator's tables (deploy/db/platform-move.sql, apps/api/sql/platform-grants.sql)"
moved=$({ role_sql "$here" db/platform-move.sql "" "" "$DB_NAME" "$PORTAL_DB_ROLE"
  sed -e "s/{{core_role}}/academy_admin_core/g" "$here/apps/api/sql/platform-grants.sql"; } | admin_sql 2>&1 > /dev/null) ||
  { printf '%s\n' "$moved" >&2; fail "the operator's tables could not be moved or given their rights (above)"; }
printf '%s\n' "$moved" | sed -n 's/^.*NOTICE: *//p'
# The console's API adds its own columns to the moved tables and gives its rights at its start (the
# portal's ADR 0451): after a move it starts again, where it runs on this machine.
if printf '%s\n' "$moved" | grep -q 'platform: moved ' && systemctl is-active --quiet academy-admin-api.service 2>/dev/null; then
  echo "restarting academy-admin-api.service (the moved tables)"
  systemctl restart academy-admin-api.service || warn "academy-admin-api.service didn't restart: sudo systemctl restart academy-admin-api" 2>&1
fi
admin_password=""

# The role files' hash on the schema admin, noted as academy_admin (its owner): deploy/update.sh
# compares it with its own files and asks for this setup when they differ.
hash=$(cat "$here/deploy/database-role.sql" "$here/deploy/database-role-split.sql" "$here/deploy/db/platform-move.sql" | sha256sum | cut -d' ' -f1)
(
  export PGPASSWORD=$password PGHOST=$DB_HOST PGPORT=$DB_PORT PGDATABASE=$DB_NAME PGUSER=academy_admin
  export PGSSLMODE=$DB_SSLMODE PGCONNECT_TIMEOUT=10 PGAPPNAME=academy-admin-setup
  [ -z "${DB_SSL_CA_FILE:-}" ] || export PGSSLROOTCERT=$DB_SSL_CA_FILE
  exec psql -X -v ON_ERROR_STOP=1 -qtA -c "comment on schema admin is 'academy-admin db-setup $hash'" 9>&-
) || fail "the role files' hash could not be noted on the schema admin"

# The addresses the console connects with, in its settings (their passwords are the roles' own).
query="sslmode=$DB_SSLMODE"
want_url="postgres://academy_admin:$password@$DB_HOST:$DB_PORT/$DB_NAME?$query"
want_core="postgres://academy_admin_core:$core_password@$DB_HOST:$DB_PORT/$DB_NAME?$query"
if [ "$url" != "$want_url" ] || [ "$core" != "$want_core" ] || [ "$(setting "$env_file" DATABASE_SSL_CA_FILE)" != "${DB_SSL_CA_FILE:-}" ]; then
  tmp=$(umask 077; mktemp "$env_file.XXXXXX")
  { grep -vE '^(DATABASE_URL|CORE_DATABASE_URL|DATABASE_SSL_CA_FILE)=' "$env_file" || true
    printf 'DATABASE_URL=%s\nCORE_DATABASE_URL=%s\n' "$want_url" "$want_core"
    [ -z "${DB_SSL_CA_FILE:-}" ] || printf 'DATABASE_SSL_CA_FILE=%s\n' "$DB_SSL_CA_FILE"
  } > "$tmp"
  chmod 600 "$tmp" && mv "$tmp" "$env_file"
  echo "DATABASE_URL and CORE_DATABASE_URL are in $env_file"
fi
echo "the console's database part is set up"
