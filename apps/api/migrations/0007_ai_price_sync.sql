
create table admin.ai_price_sync (
  id              boolean primary key default true check (id),
  auto_apply      boolean not null default false,
  tolerance       numeric(4,3) not null default 0.05 check (tolerance > 0 and tolerance <= 0.5),
  started_at      timestamptz,
  finished_at     timestamptz,
  error           text,
  usd_per_eur     numeric(10,5),
  rate_date       date,
  counts          jsonb not null default '{}',
  updated_by      uuid references admin.staff (id) on delete set null,
  updated_at      timestamptz not null default now()
);
insert into admin.ai_price_sync (id) values (true);
create table admin.ai_model_prices (
  model_id        uuid primary key,
  connection_id   uuid not null,
  vendor          text not null,
  model           text not null,
  sources         jsonb not null default '{}',
  confident       jsonb,
  status          text not null check (status in ('matches', 'applied', 'pending', 'manual', 'below_list', 'single', 'differs', 'not_found')),
  applied         jsonb,
  applied_at      timestamptz,
  applied_by      uuid references admin.staff (id) on delete set null,
  checked_at      timestamptz not null default now()
);
create index ai_model_prices_status on admin.ai_model_prices (status);
