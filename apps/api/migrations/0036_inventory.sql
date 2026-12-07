-- deploy: expand (new tables and functions of the console's own in `platform`; nothing reads them before this release; ADR 0012)

create table if not exists platform.server_inventory (
  host         text not null check (host ~ '^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$'),
  app          text not null check (app in ('portal', 'admin', 'site')),
  release_commit text check (release_commit is null or release_commit ~ '^[0-9a-f]{7,40}$'),
  items        jsonb not null check (jsonb_typeof(items) = 'array'),
  recorded_at  timestamptz not null default now(),
  primary key (host, app)
);

create table if not exists platform.lab_image_packages (
  node_id      uuid not null,
  version_id   uuid not null references platform.lab_image_versions (id) on delete cascade,
  items        jsonb not null check (jsonb_typeof(items) = 'array'),
  recorded_at  timestamptz not null default now(),
  primary key (node_id, version_id)
);
create or replace function platform.inventory_report(p_app text, p_host text, p_commit text, p_items jsonb) returns integer
  language plpgsql security definer set search_path = pg_catalog, platform as $$
declare
  kept jsonb;
begin
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'inventory: items must be an array';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('kind', i->>'kind', 'ecosystem', i->>'ecosystem', 'name', i->>'name', 'version', i->>'version')), '[]'::jsonb)
    into kept
    from (select i from jsonb_array_elements(p_items) i limit 20000) x
   where i->>'kind' in ('package', 'component')
     and length(coalesce(i->>'ecosystem', '')) between 1 and 40
     and length(coalesce(i->>'name', '')) between 1 and 300
     and length(coalesce(i->>'version', '')) between 1 and 120;
  insert into platform.server_inventory (host, app, release_commit, items, recorded_at)
  values (p_host, p_app, nullif(p_commit, ''), kept, now())
  on conflict (host, app) do update set release_commit = excluded.release_commit, items = excluded.items, recorded_at = excluded.recorded_at;
  return jsonb_array_length(kept);
end $$;
create or replace function platform.inventory_report_portal(p_host text, p_commit text, p_items jsonb) returns integer
  language sql security definer set search_path = pg_catalog, platform as $$ select platform.inventory_report('portal', p_host, p_commit, p_items) $$;
create or replace function platform.inventory_report_site(p_host text, p_commit text, p_items jsonb) returns integer
  language sql security definer set search_path = pg_catalog, platform as $$ select platform.inventory_report('site', p_host, p_commit, p_items) $$;
revoke all on function platform.inventory_report(text, text, text, jsonb) from public;
revoke all on function platform.inventory_report_portal(text, text, jsonb) from public;
revoke all on function platform.inventory_report_site(text, text, jsonb) from public;
