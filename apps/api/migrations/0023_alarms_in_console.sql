-- deploy: expand (WP10 and WP11 of the operator plan; the console's ADR 0008, the portal's ADR 0468)

create table if not exists platform.service_state (
  host text not null check (char_length(host) between 1 and 253),
  service text not null check (service ~ '^[a-z][a-z_]{0,39}$'),
  state text not null check (state in ('ok', 'off', 'down')),
  since timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (host, service)
);

comment on table platform.service_state is
  'A service only the portal can see, as its API reports it (host, service key, ok/off/down, since when); the console''s alarm reads it (ADR 0008)';

do $$
begin
  if to_regclass('platform.platform_settings') is not null then
    insert into platform.platform_settings (key, value) values
      ('restoreAlarm', '"console"'::jsonb),
      ('scannerAlarm', '"console"'::jsonb)
    on conflict (key) do nothing;
  end if;
end $$;
