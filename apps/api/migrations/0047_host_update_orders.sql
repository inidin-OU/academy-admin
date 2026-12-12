-- deploy: expand (new tables of the console's own in `admin`; nothing reads them before this release; ADR 0029)
create table admin.host_update_orders (
  id           uuid primary key default gen_random_uuid(),
  address      text not null check (address ~ '^[0-9]{1,3}(\.[0-9]{1,3}){3}$'),
  action       text not null check (action in ('simulate', 'upgrade', 'restart', 'reboot')),
  packages     text[] not null default '{}',
  expect       text[] not null default '{}',
  units        text[] not null default '{}',
  state        text not null default 'waiting' check (state in ('waiting', 'fetched', 'done', 'refused', 'failed', 'expired')),
  staff_id     uuid references admin.staff (id) on delete set null,
  reason       text,
  changes      jsonb not null default '[]' check (jsonb_typeof(changes) = 'array'),
  unit_states  jsonb not null default '[]' check (jsonb_typeof(unit_states) = 'array'),
  output       text,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null default now() + interval '30 minutes',
  fetched_at   timestamptz,
  finished_at  timestamptz
);
create index host_update_orders_address on admin.host_update_orders (address, created_at desc);
create unique index host_update_orders_open on admin.host_update_orders (address) where state in ('waiting', 'fetched');
create table admin.host_update_helpers (
  address  text primary key check (address ~ '^[0-9]{1,3}(\.[0-9]{1,3}){3}$'),
  seen_at  timestamptz not null default now()
);
