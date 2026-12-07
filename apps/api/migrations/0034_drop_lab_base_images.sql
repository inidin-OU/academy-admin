-- deploy: contract (drops platform.lab_base_images and the provisioning's columns of platform.lab_nodes, which the console and the portal before this release read; the portal's ADR 0492 and 0493, step K6)

drop table if exists platform.lab_base_images;

do $$ begin
  if to_regclass('platform.lab_nodes') is not null then
    alter table platform.lab_nodes
      drop column if exists provision_requested_at,
      drop column if exists provision_started_at,
      drop column if exists provision_finished_at,
      drop column if exists provision_ok,
      drop column if exists provision_log;
  end if;
end $$;
