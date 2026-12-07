-- deploy: expand (one text of the operator's own data and a new revision of its agreement; no structure changes)
do $migration$
declare
  old_backups constant text := 'Backups of the production system by a backup service of a sub-processor, hosted in the EU (Annex 3): daily backups kept for 30 days, weekly for 3 months and monthly for up to 12 months; no backup is kept longer than 12 months. In addition, a copy of the database is taken before every change of its structure, and the switch to a standby region is tested automatically in every build.';
  new_backups constant text := 'Backups of the production system by a backup service of a sub-processor, hosted in the EU (Annex 3): daily backups kept for 30 days, weekly for 3 months and monthly for up to 12 months; no backup is kept longer than 12 months. Every month the newest backup is restored into a separate database and compared with the running system; a failed or missing check alerts the operator. Before an update that deletes data, the tables concerned are copied first.';
  changes constant text := 'Annex 2, no. 3 now says what is done besides the backups: a monthly check that the newest backup can be restored, and a copy of the tables concerned before an update that deletes data. The earlier wording (a copy of the database before every change of its structure, and a switch to a standby region tested in every build) said more than is done for the production system. The backup service and its periods stay as they were.';
  operator text;
  rev text;
  next_rev text;
  changed int;
begin
  select format('%I.%I', n.nspname, c.relname) into operator
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relname = 'platform_operator' and c.relkind = 'r' and n.nspname in ('platform', 'public')
    and has_schema_privilege(n.oid, 'USAGE') and has_table_privilege(c.oid, 'SELECT, UPDATE')
  order by n.nspname = 'platform' desc
  limit 1;
  if operator is null then
    return;
  end if;
  execute format('update %s set dpa_measures = jsonb_set(dpa_measures, ''{3}'', to_jsonb($1::text)) where id and dpa_measures->>''3'' = $2', operator)
    using new_backups, old_backups;
  get diagnostics changed = row_count;
  if changed = 0 then
    return;
  end if;
  execute format('select dpa_revision from %s where id', operator) into rev;
  next_rev := case
    when rev is null then '1'
    when rev ~ '^[0-9]{1,18}$' then (rev::bigint + 1)::text
    else left(rev, 17) || '-r3'
  end;
  execute format('update %s set dpa_revision = $1, dpa_revision_changes = coalesce(dpa_revision_changes, ''{}''::jsonb) || jsonb_build_object($1, $2::text), updated_at = now() where id', operator)
    using next_rev, changes;
end $migration$;
