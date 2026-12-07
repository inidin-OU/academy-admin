revoke all on all tables in schema public from "{{role}}";
revoke all on all sequences in schema public from "{{role}}";
revoke all on all functions in schema public from "{{role}}";
revoke all on schema public from "{{role}}";
do $$
declare k text;
begin
  if not exists (select from pg_roles where rolname = '{{owner}}') then return; end if;
  foreach k in array array['tables', 'sequences', 'functions'] loop
    execute format('alter default privileges for role %I in schema public revoke all on %s from %I', '{{owner}}', k, '{{role}}');
  end loop;
end $$;
do $$
declare
  r record;
begin
  for r in
    select rolname, has_schema_privilege(oid, 'public', 'usage') as can_use, has_schema_privilege(oid, 'public', 'create') as can_create
    from pg_roles
    where rolname not in ('{{role}}') and rolname !~ '^pg_' and not rolsuper
  loop
    if r.can_use then execute format('grant usage on schema public to %I', r.rolname); end if;
    if r.can_create then execute format('grant create on schema public to %I', r.rolname); end if;
  end loop;
end $$;
revoke all on schema public from public;
do $$
declare
  r record;
begin
  for r in
    select g.rolname from pg_auth_members m join pg_roles g on g.oid = m.roleid join pg_roles u on u.oid = m.member
    where u.rolname = '{{role}}'
      and not (g.rolname in ('academy_site_assistant_reader', 'academy_site_assistant_editor', 'academy_site_beta_reviewer')
               and coalesce((to_jsonb(m) ->> 'inherit_option')::boolean, true) = false)
  loop
    execute format('revoke %I from %I', r.rolname, '{{role}}');
  end loop;
end $$;
do $$
declare
  r text;
begin
  if current_setting('server_version_num')::int < 160000 then return; end if;
  foreach r in array array['academy_site_assistant_reader', 'academy_site_assistant_editor', 'academy_site_beta_reviewer'] loop
    if exists (select from pg_roles where rolname = r) then
      execute format('grant %I to %I with inherit false, set true', r, '{{role}}');
    end if;
  end loop;
end $$;
alter role "{{role}}" nobypassrls;
alter role "{{role}}" in database "{{database}}" set search_path = pg_catalog, admin;
