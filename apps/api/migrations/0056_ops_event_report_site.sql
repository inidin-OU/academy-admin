-- deploy: expand (a new function of the console's own in `platform`; nothing calls it before the site's release that
create or replace function platform.ops_event_report_site(p_events jsonb) returns integer
  language plpgsql security definer set search_path = pg_catalog, platform as $$
begin
  if p_events is null or jsonb_typeof(p_events) <> 'array' then
    return 0;
  end if;
  if exists (select from jsonb_array_elements(p_events) x
             where jsonb_typeof(x) <> 'object' or (x ->> 'component') is null
               or (x ->> 'component') not in ('site-web', 'site-server')) then
    return 0;
  end if;
  return ops_event_report(p_events);
end $$;
revoke all on function platform.ops_event_report_site(jsonb) from public;
