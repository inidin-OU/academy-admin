do $$
declare
  wave1 text[] := array['pricing_plans', 'pricing_costs', 'premium_settings', 'platform_settings', 'platform_operator', 'platform_legal_texts',
    'legal_documents', 'legal_document_texts', 'platform_providers', 'platform_content_credentials_settings',
    'beta_codes', 'maintenance_windows', 'maintenance_notices', 'maintenance_backups', 'portal_deploys', 'platform_jobs',
    'platform_audit_log', 'lab_nodes', 'lab_node_joins'];
  wave2 text[] := array['platform_stripe', 'platform_stripe_state', 'platform_mollie', 'platform_mangopay', 'platform_adyen',
    'platform_viva', 'platform_marketplace', 'marketplace_tax_rates', 'platform_deepl', 'platform_slack', 'platform_mascot',
    'platform_mascot_files', 'platform_proxies', 'platform_proxy_settings', 'platform_proxy_uses', 'platform_retention_plan',
    'platform_retention_runs', 'platform_content_credentials_samples', 'companion_models', 'companion_catalog_keys',
    'companion_catalog_state', 'companion_policy_profiles', 'companion_model_cleanup', 'commons_trust_list', 'commons_api_sources',
    'search_connections', 'course_features', 'search_usage'];
  wave3 text[] := array['platform_vouchers', 'platform_voucher_redemptions', 'restore_checks', 'server_alerts'];
  wave4 text[] := array['relay_nodes'];
  note text := coalesce(obj_description(to_regclass('public.schema_migrations'), 'pg_class'), '');
  ready text[] := '{}';
  moving oid[];
  t text;
  c record;
  n bigint;
  rows_now bigint;
  counts jsonb := '{}';
  owner oid := (select oid from pg_roles where rolname = '{{role}}');
  left_1 int;
  left_2 int;
  left_3 int;
  left_4 int;
begin
  select count(*) into left_1 from unnest(wave1) x where to_regclass('public.' || x) is not null;
  select count(*) into left_2 from unnest(wave2) x where to_regclass('public.' || x) is not null;
  select count(*) into left_3 from unnest(wave3) x where to_regclass('public.' || x) is not null;
  select count(*) into left_4 from unnest(wave4) x where to_regclass('public.' || x) is not null;
  if left_1 + left_2 + left_3 + left_4 = 0 then
    raise notice 'platform: no operator table left in public';
    return;
  end if;
  if note ~ 'academy-portal platform-schema' then
    ready := ready || wave1;
  elsif left_1 > 0 then
    raise notice 'platform: % operator tables are still in public; they move once the portal runs its version with migration 0491 (update the portal, then run sudo ./install.sh --db-setup here again)', left_1;
  end if;
  if note ~ 'platform-schema-2a' then
    ready := ready || wave2;
  elsif left_2 > 0 then
    raise notice 'platform: % operator tables (wave 2a) are still in public; they move once the portal runs its version with migration 0496 (update the portal, then run sudo ./install.sh --db-setup here again)', left_2;
  end if;
  if note ~ 'platform-schema-2b' then
    ready := ready || wave3;
  elsif left_3 > 0 then
    raise notice 'platform: % operator tables (wave 2b: vouchers, restore checks, server alerts) are still in public; they move once the portal runs its version with migration 0499 (update the portal, then run sudo ./install.sh --db-setup here again)', left_3;
  end if;
  if note ~ 'relay-nodes-platform' then
    ready := ready || wave4;
  elsif left_4 > 0 then
    raise notice 'platform: the live relay''s nodes are still in public; they move once the portal runs its version with migration 0509 (update the portal, then run sudo ./install.sh --db-setup here again)';
  end if;
  select coalesce(array_agg(to_regclass('public.' || x)), '{}') into moving from unnest(ready) x where to_regclass('public.' || x) is not null;
  if cardinality(moving) = 0 then return; end if;
  foreach t in array ready loop
    if to_regclass('public.' || t) is not null and to_regclass('platform.' || t) is not null then
      raise exception 'platform: public.% and platform.% both exist; nothing is moved (look at both, keep the one with the data)', t, t;
    end if;
    if to_regclass('public.' || t) is not null and (select relkind from pg_class where oid = to_regclass('public.' || t)) not in ('r', 'p') then
      raise exception 'platform: public.% is no table; nothing is moved', t;
    end if;
  end loop;
  foreach t in array ready loop
    continue when to_regclass('public.' || t) is null;
    execute format('select count(*) from public.%I', t) into n;
    counts := counts || jsonb_build_object(t, n);
  end loop;
  for c in
    select conname, conrelid::regclass as tab from pg_constraint
    where contype = 'f' and ((conrelid = any (moving)) <> (confrelid = any (moving)))
  loop
    execute format('alter table %s drop constraint %I', c.tab, c.conname);
  end loop;
  for c in
    select tg.tgname, tg.tgrelid::regclass as tab from pg_trigger tg join pg_proc p on p.oid = tg.tgfoid
    where tg.tgrelid = any (moving) and not tg.tgisinternal and p.pronamespace = 'public'::regnamespace
  loop
    execute format('drop trigger %I on %s', c.tgname, c.tab);
  end loop;
  foreach t in array ready loop
    continue when to_regclass('public.' || t) is null;
    execute format('alter table public.%I set schema platform', t);
    execute format('alter table platform.%I owner to %I', t, '{{role}}');
    for c in
      select distinct pg_get_userbyid(a.grantee) as grantee, a.grantee = 0 as is_public, case k.relkind when 'S' then 'sequence ' else 'table ' end || format('%I.%I', 'platform', k.relname) as rel
      from pg_class k, aclexplode(k.relacl) a
      where a.grantee <> owner and (k.oid = format('platform.%I', t)::regclass
        or (k.relkind = 'S' and exists (select from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = k.oid
              and d.refobjid = format('platform.%I', t)::regclass and d.deptype in ('a', 'i'))))
    loop
      if c.is_public then
        execute format('revoke all on %s from public', c.rel);
      else
        execute format('revoke all on %s from %I', c.rel, c.grantee);
      end if;
    end loop;
    raise notice 'platform: moved %', t;
  end loop;
  if to_regprocedure('platform.platform_jobs_notify()') is not null and to_regclass('platform.platform_jobs') is not null
     and not exists (select from pg_trigger where tgname = 'platform_jobs_notify' and tgrelid = to_regclass('platform.platform_jobs')) then
    create trigger platform_jobs_notify after insert on platform.platform_jobs for each row execute function platform.platform_jobs_notify();
  end if;
  if to_regprocedure('platform.lab_nodes_drop_dispatch_cert()') is not null and to_regclass('platform.lab_nodes') is not null
     and not exists (select from pg_trigger where tgname = 'lab_nodes_drop_dispatch_cert' and tgrelid = to_regclass('platform.lab_nodes')) then
    create trigger lab_nodes_drop_dispatch_cert before insert or update of status, dispatch_cert on platform.lab_nodes for each row execute function platform.lab_nodes_drop_dispatch_cert();
  end if;
  if to_regprocedure('platform.companion_models_changed()') is not null and to_regclass('platform.companion_models') is not null
     and not exists (select from pg_trigger where tgname = 'companion_models_changed' and tgrelid = to_regclass('platform.companion_models')) then
    create trigger companion_models_changed before insert or delete or update on platform.companion_models for each row execute function platform.companion_models_changed();
  end if;
  if to_regprocedure('platform.restore_checks_evidence()') is not null and to_regclass('platform.restore_checks') is not null
     and not exists (select from pg_trigger where tgname = 'restore_checks_evidence' and tgrelid = to_regclass('platform.restore_checks')) then
    create trigger restore_checks_evidence before insert or update on platform.restore_checks for each row execute function platform.restore_checks_evidence();
  end if;
  for t, n in select key, value::bigint from jsonb_each_text(counts) loop
    execute format('select count(*) from platform.%I', t) into rows_now;
    if rows_now <> n then
      raise exception 'platform: % had % rows in public and has % in platform after the move: nothing is moved', t, n, rows_now;
    end if;
  end loop;
  raise notice 'platform: the rows of % tables counted before and after: the same', (select count(*) from jsonb_object_keys(counts));
end $$;
do $$
declare
  tables text[] := array['support_tickets', 'support_ticket_messages', 'support_ticket_events', 'support_ticket_files',
    'support_ticket_mail_tokens', 'support_canned_replies'];
  moving oid[];
  t text;
  c record;
  owner oid := (select oid from pg_roles where rolname = '{{role}}');
begin
  select coalesce(array_agg(to_regclass('public.' || x)), '{}') into moving from unnest(tables) x where to_regclass('public.' || x) is not null;
  if cardinality(moving) = 0 then
    raise notice 'tickets: no ticket table left in public';
    return;
  end if;
  if coalesce(obj_description(to_regclass('public.schema_migrations'), 'pg_class'), '') !~ 'tickets-in-console' then
    raise notice 'tickets: % ticket tables are still in public; they move once the portal runs its version with migration 0495 (update the portal, then run sudo ./install.sh --db-setup here again)', cardinality(moving);
    return;
  end if;
  foreach t in array tables loop
    if to_regclass('public.' || t) is not null and to_regclass('platform.' || t) is not null then
      raise exception 'tickets: public.% and platform.% both exist; nothing is moved (look at both, keep the one with the data)', t, t;
    end if;
  end loop;
  for c in
    select conname, conrelid::regclass as tab from pg_constraint
    where contype = 'f' and ((conrelid = any (moving)) <> (confrelid = any (moving)))
  loop
    execute format('alter table %s drop constraint %I', c.tab, c.conname);
  end loop;
  for c in select pol.polname, pol.polrelid::regclass as tab from pg_policy pol where pol.polrelid = any (moving) loop
    execute format('drop policy %I on %s', c.polname, c.tab);
  end loop;
  foreach t in array tables loop
    continue when to_regclass('public.' || t) is null;
    execute format('alter table public.%I disable row level security', t);
    execute format('alter table public.%I set schema platform', t);
    execute format('alter table platform.%I owner to %I', t, '{{role}}');
    for c in
      select distinct pg_get_userbyid(a.grantee) as grantee, a.grantee = 0 as is_public
      from pg_class k, aclexplode(k.relacl) a where k.oid = format('platform.%I', t)::regclass and a.grantee <> owner
    loop
      if c.is_public then execute format('revoke all on platform.%I from public', t);
      else execute format('revoke all on platform.%I from %I', t, c.grantee); end if;
    end loop;
    raise notice 'tickets: moved %', t;
  end loop;
end $$;
do $$
declare
  tables text[] := array['ai_connections', 'ai_models', 'ai_scope_settings', 'ai_task_routes', 'ai_task_efforts',
    'ai_cost_estimates', 'knowledge_providers', 'knowledge_provider_calls', 'live_provider_approvals'];
  note text := coalesce(obj_description(to_regclass('public.schema_migrations'), 'pg_class'), '');
  t text;
  cols text;
  src bigint;
  there bigint;
  have bigint;
  bad bigint;
  fresh bigint;
  has_id boolean;
  same text;
  total bigint := 0;
  report text := '';
begin
  if to_regclass('public.schema_migrations') is null then
    raise notice 'platform: no portal here, nothing to copy for the platform''s AI';
    return;
  end if;
  select count(*) into src from unnest(tables) x where to_regclass('public.' || x) is not null;
  if src = 0 then return; end if;
  if note !~ 'platform-schema-3' then
    raise notice 'platform: the platform''s AI and knowledge providers are copied into platform once the portal runs its version with migration 0503 (update the portal, then run sudo ./install.sh --db-setup here again)';
    return;
  end if;
  foreach t in array tables loop
    continue when to_regclass('public.' || t) is null;
    if to_regclass('platform.' || t) is null then
      raise notice 'platform: platform.% is not there yet (the console makes it at its start, migration 0022): start the console, then run sudo ./install.sh --db-setup here again; nothing is copied', t;
      return;
    end if;
  end loop;
  foreach t in array tables loop
    continue when to_regclass('public.' || t) is null;
    if exists (
      (select attname from pg_attribute where attrelid = to_regclass('public.' || t) and attnum > 0 and not attisdropped
       except select attname from pg_attribute where attrelid = to_regclass('platform.' || t) and attnum > 0 and not attisdropped)
      union all
      (select attname from pg_attribute where attrelid = to_regclass('platform.' || t) and attnum > 0 and not attisdropped
       except select attname from pg_attribute where attrelid = to_regclass('public.' || t) and attnum > 0 and not attisdropped)
    ) then
      raise exception 'platform: public.% and platform.% have different columns; nothing is copied (the console and the portal are not at the same version)', t, t;
    end if;
  end loop;
  foreach t in array tables loop
    continue when to_regclass('public.' || t) is null;
    select string_agg(format('%I', attname), ', ' order by attnum) into cols
    from pg_attribute where attrelid = to_regclass('platform.' || t) and attnum > 0 and not attisdropped;
    has_id := exists (select from pg_attribute where attrelid = to_regclass('platform.' || t) and attname = 'id' and attnum > 0 and not attisdropped);
    execute format('select count(*) from public.%I where tenant_id is null', t) into src;
    execute format('select count(*) from platform.%I', t) into there;
    drop table if exists pg_temp.copy_pre;
    if has_id then
      execute format('create temporary table copy_pre on commit drop as select id from platform.%I', t);
      same := case t when 'ai_cost_estimates' then 'or (p.tenant_id is null and p.kind = o.kind)' else '' end;
      execute format('insert into platform.%I (%s) select %s from public.%I where tenant_id is null on conflict do nothing', t, cols, cols, t);
      execute format('select count(*) from public.%I o where o.tenant_id is null and exists (select from platform.%I p where p.id = o.id %s)', t, t, same) into have;
      execute format('select count(*) from (select %s from public.%I where tenant_id is null and id in (select id from platform.%I) and id not in (select id from copy_pre) except select %s from platform.%I) x', cols, t, t, cols, t) into bad;
      execute format('select count(*) from public.%I where tenant_id is null and id in (select id from platform.%I) and id not in (select id from copy_pre)', t, t) into fresh;
      if have > 0 and same <> '' then
        execute format('select count(*) from public.%I o where o.tenant_id is null and not exists (select from platform.%I p where p.id = o.id)', t, t) into there;
        if there > 0 then
          raise notice 'platform: % has % newer platform rows of its own in the same slot; the portal''s older % are not copied', t, there, there;
        end if;
      end if;
    else
      if there = 0 then
        execute format('insert into platform.%I (%s) select %s from public.%I where tenant_id is null', t, cols, cols, t);
        fresh := src;
      else
        fresh := 0;
      end if;
      execute format('select count(*) from platform.%I', t) into have;
      if fresh = 0 then
        have := src;
        bad := 0;
      else
        execute format('select count(*) from (select %s from public.%I where tenant_id is null except select %s from platform.%I) x', cols, t, cols, t) into bad;
      end if;
    end if;
    if have <> src or bad <> 0 then
      raise exception 'platform: % has % platform rows in public, % of them are in platform after the copy and % differ: nothing is copied', t, src, have, bad;
    end if;
    total := total + fresh;
    report := report || format('%s %s, ', t, fresh);
    raise notice 'platform: copied % (% of % rows; the others were there already)', t, fresh, src;
  end loop;
  raise notice 'platform: the platform''s AI and knowledge providers copied, rows counted before and after in one transaction: % rows (%)', total, rtrim(report, ', ');
end $$;
do $$
declare
  tables text[] := array['knowledge_provider_calls', 'ai_task_routes', 'ai_models', 'ai_task_efforts', 'ai_scope_settings',
    'ai_cost_estimates', 'live_provider_approvals', 'knowledge_providers', 'ai_connections'];
  note text := coalesce(obj_description(to_regclass('public.schema_migrations'), 'pg_class'), '');
  t text;
  has_id boolean;
  old_n bigint;
  there_n bigint;
  missing bigint;
  org_n bigint;
  org_now bigint;
  left_n bigint;
  gone bigint := 0;
  org_before jsonb := '{}';
  fk record;
  named bigint;
  same text;
begin
  if to_regclass('public.schema_migrations') is null or note !~ 'platform-schema-3' then return; end if;
  foreach t in array tables loop
    if to_regclass('public.' || t) is null or to_regclass('platform.' || t) is null then
      raise notice 'platform: public.% or platform.% is not there: the platform''s old AI rows stay', t, t;
      return;
    end if;
  end loop;
  for fk in
    select c.conrelid::regclass as child, a.attname as col, c.confrelid::regclass as parent, pa.attname as pcol
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    join pg_attribute pa on pa.attrelid = c.confrelid and pa.attnum = c.confkey[1]
    where c.contype = 'f' and cardinality(c.conkey) = 1
      and c.confrelid in (select to_regclass('public.' || x) from unnest(tables) x)
      and c.conrelid not in (select to_regclass('public.' || x) from unnest(tables) x)
  loop
    execute format('select count(*) from %s ch join %s p on p.%I = ch.%I where p.tenant_id is null', fk.child, fk.parent, fk.pcol, fk.col) into named;
    if named > 0 then
      raise exception 'platform: % rows of % name the platform''s old rows of % (column %): nothing is deleted', named, fk.child, fk.parent, fk.col;
    end if;
  end loop;
  foreach t in array tables loop
    execute format('select count(*) from public.%I where tenant_id is null', t) into old_n;
    execute format('select count(*) from public.%I where tenant_id is not null', t) into org_n;
    org_before := org_before || jsonb_build_object(t, org_n);
    continue when old_n = 0;
    has_id := exists (select from pg_attribute where attrelid = to_regclass('public.' || t) and attname = 'id' and attnum > 0 and not attisdropped);
    if has_id then
      same := case t when 'ai_cost_estimates' then 'or (p.tenant_id is null and p.kind = o.kind)' else '' end;
      execute format('select count(*) from public.%I o where o.tenant_id is null and not exists (select from platform.%I p where p.id = o.id %s)', t, t, same) into missing;
    else
      execute format('select count(*) from platform.%I', t) into there_n;
      missing := greatest(old_n - there_n, 0);
    end if;
    if missing > 0 then
      raise exception 'platform: public.% has % platform rows that platform.% does not have: nothing is deleted', t, missing, t;
    end if;
    gone := gone + old_n;
  end loop;
  if gone = 0 then return; end if;
  foreach t in array tables loop
    execute format('delete from public.%I where tenant_id is null', t);
  end loop;
  foreach t in array tables loop
    execute format('select count(*) from public.%I where tenant_id is null', t) into left_n;
    execute format('select count(*) from public.%I where tenant_id is not null', t) into org_now;
    if left_n <> 0 then raise exception 'platform: public.% still has % platform rows after the delete', t, left_n; end if;
    if org_now <> (org_before ->> t)::bigint then
      raise exception 'platform: public.% had % organisation rows and has % after the delete: nothing is deleted', t, org_before ->> t, org_now;
    end if;
  end loop;
  raise notice 'platform: the portal''s old platform rows of nine tables removed (% rows; the copies are in platform, the backup before the portal''s update has them); the organisations'' rows: %', gone, org_before;
end $$;
