-- deploy: expand (a seed of the console's own settings, `on conflict do nothing`; the portal's ADR 0455)
do $$
begin
  if to_regclass('platform.platform_settings') is not null then
    insert into platform.platform_settings (key, value) values ('contentNoticeOrganisationDays', '7'::jsonb)
    on conflict (key) do nothing;
  end if;
end $$;
