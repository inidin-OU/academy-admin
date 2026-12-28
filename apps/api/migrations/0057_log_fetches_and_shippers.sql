-- deploy: expand (a new action, new columns and new tables of the console's own in `admin`; nothing reads them before

alter table admin.host_update_orders drop constraint host_update_orders_action_check;
alter table admin.host_update_orders
  add constraint host_update_orders_action_check check (action in ('simulate', 'upgrade', 'restart', 'reboot', 'logs'));

create table admin.log_fetches (
  id          uuid primary key default gen_random_uuid(),
  staff_id    uuid references admin.staff (id) on delete set null,
  kind        text not null check (kind in ('unit', 'request')),
  request_id  text check (request_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,63}$'),
  units       text[] not null default '{}',
  log_from    timestamptz not null,
  log_to      timestamptz not null,
  created_at  timestamptz not null default now(),
  check (log_to >= log_from and log_to - log_from <= interval '31 days'),
  check ((kind = 'request') = (request_id is not null))
);
create index log_fetches_created on admin.log_fetches (created_at desc);

alter table admin.host_update_orders
  add column fetch_id   uuid references admin.log_fetches (id) on delete cascade,
  add column log_from   timestamptz,
  add column log_to     timestamptz,
  add column request_id text check (request_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,63}$');
create index host_update_orders_fetch on admin.host_update_orders (fetch_id) where fetch_id is not null;

create table admin.host_log_shippers (
  address     text primary key check (address ~ '^[0-9]{1,3}(\.[0-9]{1,3}){3}$'),
  shipped_at  timestamptz not null default now(),
  dropped     bigint not null default 0 check (dropped >= 0),
  queued      integer not null default 0 check (queued >= 0),
  lines       bigint not null default 0 check (lines >= 0)
);
