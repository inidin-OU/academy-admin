# shellcheck shell=bash
# The restore of a maintenance backup (academy-maintenance restore): dropping a schema's objects, putting a schema
# back from its dump as the role that owns it, the erasure log kept across it, and maintenance_restore with its copy
# of what it replaces. Read by deploy/maintenance.sh before its main runs; its own file so that script stays under
# 500 lines. deploy/update.sh maintenance_tool puts the two together again: the installed
# /usr/local/sbin/academy-maintenance is one file, this code in place of the two lines that read it.

# --- The restore --------------------------------------------------------------------------------------

# Drops every object of the running role in the schema (a table a later migration made would otherwise
# stay); the dump then puts the schema back as it was. In one transaction with the dump's SQL.
drop_sql() {
  cat <<'SQL' | sed "s/__SCHEMA__/$1/g"
\set ON_ERROR_STOP on
set lock_timeout = '30s';
do $$
declare
  me oid := (select oid from pg_roles where rolname = current_user);
  names text[];
  n text;
begin
  -- Names first, then drops: a cascade may take later ones along (hence "if exists").
  select coalesce(array_agg(format('drop %s if exists %I.%I cascade', case c.relkind when 'v' then 'view' when 'm' then 'materialized view' when 'f' then 'foreign table' else 'table' end, ns.nspname, c.relname)), '{}') into names
    from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
    where ns.nspname = '__SCHEMA__' and c.relowner = me and c.relkind in ('r', 'p', 'v', 'm', 'f') and not c.relispartition
      and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e');
  foreach n in array names loop execute n; end loop;
  select coalesce(array_agg(format('%I.%I', ns.nspname, c.relname)), '{}') into names
    from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
    where ns.nspname = '__SCHEMA__' and c.relowner = me and c.relkind = 'S'
      and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e');
  foreach n in array names loop execute format('drop sequence if exists %s cascade', n); end loop;
  select coalesce(array_agg(format('drop %s if exists %I.%I(%s) cascade', case p.prokind when 'a' then 'aggregate' else 'routine' end, ns.nspname, p.proname, pg_get_function_identity_arguments(p.oid))), '{}') into names
    from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = '__SCHEMA__' and p.proowner = me
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e');
  foreach n in array names loop execute n; end loop;
  select coalesce(array_agg(format('%I.%I', ns.nspname, t.typname)), '{}') into names
    from pg_type t join pg_namespace ns on ns.oid = t.typnamespace
    where ns.nspname = '__SCHEMA__' and t.typowner = me and t.typtype in ('c', 'e', 'd', 'r', 'm') and t.typelem = 0
      and (t.typrelid = 0 or (select relkind from pg_class where oid = t.typrelid) = 'c')
      and not exists (select 1 from pg_depend d where d.objid = t.oid and d.deptype = 'e');
  foreach n in array names loop execute format('drop type if exists %s cascade', n); end loop;
end $$;
SQL
}

# A schema from its dump, as its owner's role, in one transaction: all of it or nothing. The schema
# itself (owned by the database's owner or the installer), its comment (which the console's grants
# note) and its rights stay as they are: only what is inside it is replaced.
restore_schema() {
  local role=$1 schema=$2 dump=$3 work sqlfile rc=0 me
  [[ $schema =~ ^[a-z_]+$ ]] || return 1
  # Default privileges the dump holds for another role are left as they are: only their owner may change them.
  me=$(url_part user "$(role_url "$role")")
  work=$(mktemp -d "${TMPDIR:-/tmp}/academy-restore-XXXXXX")
  chmod 700 "$work"
  sqlfile=$work/restore.sql
  {
    drop_sql "$schema"
    pgx_offline "$role" pg_restore --no-owner -f - < "$dump" | sed -E -e '/^(CREATE SCHEMA|ALTER SCHEMA|COMMENT ON SCHEMA|GRANT [^;]* ON SCHEMA|REVOKE [^;]* ON SCHEMA) /d' -e "/^ALTER DEFAULT PRIVILEGES FOR ROLE \"?$me\"? /!{/^ALTER DEFAULT PRIVILEGES FOR ROLE /d}"
  } > "$sqlfile" || rc=$?
  if [ "$rc" = 0 ]; then pgx "$role" psql -X -q -v ON_ERROR_STOP=1 --single-transaction -f - < "$sqlfile" > "$work/out" 2>&1 || rc=$?; fi
  [ "$rc" = 0 ] || tail -20 "$work/out" 2>/dev/null
  rm -rf "$work"
  return "$rc"
}

# The role that owns a schema.
schema_role() { if [ "$1" = public ]; then echo portal; else echo admin; fi; }

# The database's erasure log into its file (the portal's compliance/erasure-log-cli.js save), as the
# API's user who owns the file. Older code without it: nothing to save.
erasure_log_save() {
  local cli=$portal_dir/apps/api/dist/compliance/erasure-log-cli.js user api
  [ -f "$cli" ] || { echo "erasure log: this version keeps none"; return 0; }
  api=$(portal_api_unit "$1")
  user=$([ -z "$api" ] || systemctl show -p User --value "$api" 2>/dev/null)
  if [ -n "$user" ] && [ "$user" != root ]; then
    (shared_keys_env; cd "$portal_dir/apps/api" && runuser -u "$user" -- node --env-file="$portal_env" "$cli" save) 9>&-
  else
    (shared_keys_env; cd "$portal_dir/apps/api" && node --env-file="$portal_env" "$cli" save) 9>&-
  fi || warn "the erasure log's file could not be brought up to date (the API keeps it every ten minutes)" 2>&1
}

maintenance_restore() {
  local id=$1 with_admin=${2:-} row window dir status stamp storage portal_was console_was site_was services="" api_unit_name="" git_tar=""
  [[ $id =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]] || fail "$id is not a backup's id"
  row=$(q admin "select window_id || '|' || coalesce(location, '') || '|' || status from platform.maintenance_backups where id = '$id'") || fail "the database can't be asked for backup $id"
  [ -n "$row" ] || fail "no backup $id"
  IFS='|' read -r window dir status <<< "$row"
  [ -f "$dir/backup.env" ] || fail "backup $id is missing in $dir (or it never finished)"
  # backup.env is written when a backup is complete. The row says "running" in a restored copy of platform
  # (the dump was taken while it did) until this script has set it right: a restore that was cut off
  # after platform went back can be run again.
  [ "$status" = done ] || [ "$status" = running ] || fail "backup $id is $status, not done"
  [ "$(window_locked "$window")" = yes ] || fail "window $window isn't locked any more: a restore now would throw away what people did since; lock again first"
  # A dropped SSH session must not stop it half way: it goes on, its output is lost.
  trap '' HUP

  # What the backup holds, and whether this server has what it needs to put it back.
  local schemas schema file plan=() sum want
  schemas=$(sed -n 's/^schemas=//p' "$dir/backup.env")
  # A backup of the old script (before the console's ADR 0005): the portal's schema only.
  [ -n "$schemas" ] || schemas=public
  if [ -n "$portal_there" ] && [[ " $schemas " != *" public "* ]] && [ -z "${ACADEMY_MAINTENANCE_FORCE:-}" ]; then
    fail "backup $id was made without the portal's schema, and a portal is installed now: putting platform back alone would leave the two out of step (ACADEMY_MAINTENANCE_FORCE=1 to do it anyway)"
  fi
  # `admin` only when asked for; `public` only where a portal is installed.
  for schema in admin platform public; do
    [[ " $schemas " == *" $schema "* ]] || { [ "$schema" != platform ] || echo "this backup has no platform dump (the old script made none): the schema platform stays as it is"; continue; }
    if [ "$schema" = admin ] && [ -z "$with_admin" ]; then echo "admin: the console's own tables are not put back (the console keeps running and its log only grows; --with-admin for a new server)"; continue; fi
    if [ "$schema" = public ] && [ -z "$portal_there" ]; then echo "public: no portal is installed here, so none is put back"; continue; fi
    if [ "$schema" = public ]; then file=$dir/database.dump; else file=$dir/$schema.dump; fi
    [ -f "$file" ] || fail "backup $id is missing $file"
    local opened
    opened=$(open_file "$file") || fail "the sealed dump $(basename "$file") of backup $id can't be opened (the portal's file key, ADR 0448, or the console's key)"
    [ "$opened" = "$file" ] || plain_files+=("$opened")
    want=$(sed -n "s/^checksum_$schema=//p" "$dir/backup.env")
    # The old script wrote one checksum line: the portal's dump's.
    [ -n "$want" ] || { [ "$schema" != public ] || want=$(sed -n 's/^checksum=//p' "$dir/backup.env"); }
    sum=$(sha256sum "$opened" | cut -d' ' -f1)
    [ "$sum" = "$want" ] || fail "the dump $(basename "$file") of backup $id doesn't match its checksum"
    plan+=("$schema:$opened")
  done
  [ ${#plan[@]} -gt 0 ] || fail "nothing in backup $id can be put back here"
  portal_was=$(sed -n 's/^portal=//p' "$dir/backup.env")
  console_was=$(sed -n 's/^admin=//p' "$dir/backup.env")
  site_was=$(sed -n 's/^site=//p' "$dir/backup.env")
  stamp=$(date -u +%Y%m%dT%H%M%SZ)

  # A copy of what is replaced, before anything is: a restore never deletes for good.
  local before=$dir/before-restore-$stamp entry
  install -d -m 700 "$before"
  log "A copy of the schemas as they are now ($before)"
  for entry in "${plan[@]}"; do
    schema=${entry%%:*}
    if [ "$schema" = public ]; then file=$before/database.dump; else file=$before/$schema.dump; fi
    dump_schema "$(schema_role "$schema")" "$schema" "$file" || fail "the copy of the schema $schema before the restore failed; nothing was changed"
    seal_file "$file" || fail "the copy of the schema $schema before the restore couldn't be sealed; nothing was changed"
  done

  note "update platform.maintenance_backups set restore_status = 'running', restored_at = now(), restore_error = null where id = '$id'" || true
  log "Restoring backup $id ($dir) of window $window"
  if [ -n "$portal_there" ]; then
    services=$(portal_services)
    # The erasure log's file gets what the database knows before the database goes back (ADR 0316 of
    # the portal): the API runs again, when its background work starts, every erasure the restored
    # database doesn't have.
    erasure_log_save "$services"
    # shellcheck disable=SC2086
    [ -z "$services" ] || systemctl stop $services 9>&- || true
  fi
  # The console writes while it runs: stopped for the restore of its tables, started after.
  api_unit_name=academy-admin-api.service
  systemctl stop "$api_unit_name" 9>&- 2>/dev/null || true

  local done_schemas=() failed_schema="" rc
  for entry in "${plan[@]}"; do
    schema=${entry%%:*}
    restore_schema "$(schema_role "$schema")" "$schema" "${entry#*:}"
    rc=$?
    if [ "$rc" != 0 ]; then failed_schema=$schema; break; fi
    done_schemas+=("$schema")
    echo "database: schema $schema as at the backup"
  done

  if [ -n "$failed_schema" ]; then
    warn "restoring the schema $failed_schema failed; the schemas before it go back from the copy" 2>&1
    local back=""
    # The failed schema's own transaction rolled back, but a restore of platform may have dropped the
    # portal's views on its tables (cascade): every schema of the plan is put back, in the same order.
    for entry in "${plan[@]}"; do
      schema=${entry%%:*}
      [[ " ${done_schemas[*]} " == *" $schema "* ]] || [ "$schema" = "$failed_schema" ] || continue
      if [ "$schema" = public ]; then file=$before/database.dump; else file=$before/$schema.dump; fi
      local copy
      copy=$(open_file "$file") || { back="$back $schema(copy not opened)"; continue; }
      restore_schema "$(schema_role "$schema")" "$schema" "$copy" || back="$back $schema"
      [ "$copy" = "$file" ] || rm -f "$copy"
    done
    if [ -n "$back" ]; then
      fail "restoring $failed_schema failed and the copy of$back could not be put back either: nothing was deleted, the copy is in $before; the portal stays stopped, the console too"
    fi
    # shellcheck disable=SC2086
    [ -z "$services" ] || systemctl start $services 9>&- || true
    systemctl start "$api_unit_name" 9>&- 2>/dev/null || true
    note "update platform.maintenance_backups set restore_status = 'failed', restore_error = 'the schema $failed_schema could not be restored; everything is as before' where id = '$id'" || true
    fail "restoring the schema $failed_schema failed; everything is as it was before the restore (the copy: $before)"
  fi

  # The row as it was finished: the dump of platform was taken while it said "running".
  if [[ " ${done_schemas[*]} " == *" platform "* ]]; then
    note "update platform.maintenance_backups set status = 'done', finished_at = '$(sed -n 's/^finished=//p' "$dir/backup.env")', size_bytes = $(sed -n 's/^size=//p' "$dir/backup.env"),
      checksum = '$(sed -n 's/^checksum_public=//p' "$dir/backup.env")', commits = jsonb_build_object('portal', '$portal_was', 'admin', '$console_was', 'site', '$site_was'),
      restored_at = now(), restore_status = 'running' where id = '$id'" || true
  fi

  # The console: its schema is the backup's, its code the running release: migrate forward, start.
  if [ -f "$admin_app/current/apps/api/dist/migrate-cli.js" ]; then
    log "The console's migrations on the restored schemas"
    (shared_keys_env; cd "$admin_app/current/apps/api" && node --env-file="$admin_env" dist/migrate-cli.js) 9>&- || warn "the console's migrations failed: look at them before using the console" 2>&1
  fi
  systemctl start "$api_unit_name" 9>&- 2>/dev/null || true
  healthy "http://127.0.0.1:$admin_api_port/api/healthz" || warn "the console's API doesn't answer: journalctl -u academy-admin-api" 2>&1

  if [ -n "$portal_there" ]; then
    stamp=$(date -u +%Y%m%dT%H%M%SZ)
    if [ -f "$dir/git.tar.gz" ] && git_tar=$(open_file "$dir/git.tar.gz"); then
      [ ! -d /srv/academy-git ] || mv /srv/academy-git "/srv/academy-git.before-restore-$stamp"
      tar -C /srv -xzf "$git_tar" && echo "repositories: as at the backup (the ones before: /srv/academy-git.before-restore-$stamp)"
      [ "$git_tar" = "$dir/git.tar.gz" ] || rm -f "$git_tar"
    fi
    storage=$(setting "$portal_env" STORAGE_DIR)
    if [ -d "$dir/storage" ] && [ -n "$storage" ]; then
      rsync -a --delete "$dir/storage/" "$storage/" 9>&- && echo "files: as at the backup"
    fi
    local now_commit
    now_commit=$(portal_commit)
    if [ -n "$portal_was" ] && [ "$portal_was" != unknown ] && [ "$now_commit" != "$portal_was" ]; then
      note "update platform.maintenance_backups set restore_status = 'failed', restore_error = 'data restored; the portal''s code of the backup runs again with deploy/update.sh rollback' where id = '$id'" || true
      fail "the data is restored, and the portal stays stopped (its code is newer than the backup's schema): now, in the portal's checkout, sudo deploy/update.sh rollback, or sudo deploy/update.sh $portal_was"
    fi
    # shellcheck disable=SC2086
    [ -z "$services" ] || systemctl start $services 9>&- || true
    healthy "$api_url/readyz" "$web_url/" || { note "update platform.maintenance_backups set restore_status = 'failed', restore_error = 'the portal does not answer after the restore' where id = '$id'" || true; fail "restored, but the portal doesn't answer"; }
  fi
  note "update platform.maintenance_backups set restore_status = 'done' where id = '$id'" || true
  log "Restored backup $id. The lock holds until it is ended in the console. The copy of what was replaced: $before"
  echo "When it was taken the console ran $console_was and the website $site_was: if either was deployed since, deploy that commit again through its repository."
}
