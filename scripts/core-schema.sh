#!/usr/bin/env bash
# Makes db/core-schema.sql, the portal's core schema (public) as the console's tests see it (ADR 0261),
# from the portal's own migrations: a fresh scratch database, every migration of the portal's
# checkout run in one transaction exactly as the portal's migrate.ts runs them (lexical order, each
# with its schema_migrations row), then pg_dump. Nothing is added by hand.
# The file's head names the portal commit it was made from. With --check it compares instead of
# writing and fails on any difference: run it so after a portal migration.
#
#   scripts/core-schema.sh <portal checkout> [--check]
#
# PostgreSQL's tools run through PG_EXEC, so that their version is the server's: locally
#   PG_EXEC="podman exec -i academy-test-pg" scripts/core-schema.sh ../Academy-portal
# in CI "docker exec -i <container>". Without PG_EXEC: psql and pg_dump of this machine (PGHOST etc.).
# PG_USER (default academy) must be a superuser there; SCRATCH_DB (default academy_core_schema) is
# dropped and made anew. A migration that fails stops it, and no file is written.
# Then raise CORE_SCHEMA_MIN (apps/api/src/config.ts) to the newest migration if the console needs it.
set -euo pipefail
portal=${1:?usage: core-schema.sh <portal checkout> [--check]}
check=${2:-}
[ -z "$check" ] || [ "$check" = --check ] || { echo "usage: core-schema.sh <portal checkout> [--check]" >&2; exit 2; }
here=$(cd "$(dirname "$0")/.." && pwd)
out=$here/db/core-schema.sql
migrations=$portal/apps/api/migrations
[ -f "$migrations/0001_init.sql" ] || { echo "no portal migrations in $migrations" >&2; exit 1; }
user=${PG_USER:-academy}
db=${SCRATCH_DB:-academy_core_schema}
[[ $db =~ ^[a-z_][a-z0-9_]*$ ]] || { echo "SCRATCH_DB must be a plain name" >&2; exit 2; }
# shellcheck disable=SC2206
runner=(${PG_EXEC:-})
pg() { "${runner[@]}" "$@"; }

# The checkout's commit; PORTAL_COMMIT for a portal unpacked from its archive (CI).
commit=${PORTAL_COMMIT:-$(git -C "$portal" rev-parse HEAD 2>/dev/null || true)}
[[ $commit =~ ^[0-9a-f]{40}$ ]] || { echo "the portal checkout has no commit: the file must name the one it comes from" >&2; exit 1; }
mapfile -t files < <(cd "$migrations" && ls -1 -- *.sql | LC_ALL=C sort)
newest=${files[-1]}

pg psql -X -q -v ON_ERROR_STOP=1 -U "$user" -d postgres -c "drop database if exists $db with (force)" -c "create database $db" > /dev/null
# As migrate.ts: schema_migrations first, then every file and its row, all in one transaction. Each
# file is followed by an empty statement, so a last statement without its semicolon ends there.
{
  printf 'create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now());\n'
  for f in "${files[@]}"; do
    printf '\n-- %s\n' "$f"
    tr -d '\r' < "$migrations/$f"
    printf "\n;\ninsert into schema_migrations (name) values ('%s');\n" "$f"
  done
} | pg psql -X -q -v ON_ERROR_STOP=1 --single-transaction -U "$user" -d "$db" > /dev/null

tmp=$(mktemp)
trap 'rm -f "$tmp" "$tmp.diff"' EXIT
{
  printf -- "-- The portal's core schema (public), as the admin console's tests see it (ADR 0261).\n"
  printf -- "-- Made by scripts/core-schema.sh from the portal's migrations up to %s; never edit it by hand.\n" "$newest"
  printf -- "-- CI makes it again from the same commit and fails on any difference.\n"
  printf -- "-- Portal commit: %s\n\n" "$commit"
  printf 'CREATE EXTENSION IF NOT EXISTS btree_gist;\nCREATE EXTENSION IF NOT EXISTS vector;\n'
  # Without what differs from one PostgreSQL build to the next: its version, and newer pg_dump's
  # random \restrict key.
  pg pg_dump -U "$user" -d "$db" --schema-only --no-owner --no-privileges --schema=public \
    | tr -d '\r' \
    | grep -vE '^\\(restrict|unrestrict) |^-- Dumped (from|by) ' \
    | sed 's/^CREATE SCHEMA public;$/CREATE SCHEMA IF NOT EXISTS public;/'
  printf '\n-- The migrations this schema has.\n'
  for f in "${files[@]}"; do printf "INSERT INTO public.schema_migrations (name) VALUES ('%s') ON CONFLICT DO NOTHING;\n" "$f"; done
} > "$tmp"
pg psql -X -q -U "$user" -d postgres -c "drop database if exists $db with (force)" > /dev/null || true

if [ "$check" = --check ]; then
  if ! diff -u "$out" "$tmp" > "$tmp.diff"; then
    head -80 "$tmp.diff" >&2
    echo "db/core-schema.sql is not what the portal's migrations at $commit make: run scripts/core-schema.sh <portal checkout> and commit it" >&2
    exit 1
  fi
  echo "db/core-schema.sql is the portal's at ${commit:0:12} ($newest)"
else
  cp "$tmp" "$out"
  echo "written $out (portal ${commit:0:12}, $newest)"
fi
