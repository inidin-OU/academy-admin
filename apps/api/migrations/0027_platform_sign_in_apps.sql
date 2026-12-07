-- deploy: expand (a new table of the console's; nothing existing changes)
create table if not exists platform.platform_oauth_apps (
  provider      text primary key check (provider in ('google', 'microsoft', 'github')),
  client_id     text not null check (length(client_id) between 1 and 300 and client_id !~ '\s'),
  client_secret bytea not null,
  tenant        text check (tenant ~ '^[A-Za-z0-9.-]{1,100}$' and (provider = 'microsoft' or tenant is null)),
  updated_by    uuid,
  updated_at    timestamptz not null default now()
);
