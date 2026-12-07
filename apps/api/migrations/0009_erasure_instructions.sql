-- deploy: expand (a new table of the console's own; ADR 0427 of the portal)
create table admin.erasure_instructions (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null,
  organisation   text not null check (length(organisation) between 1 and 300),
  ticket         bigint not null check (ticket > 0),
  reference      text not null check (length(reference) between 10 and 500),
  access         jsonb not null default '{}',
  requested_by   uuid references admin.staff (id) on delete set null,
  requested_at   timestamptz not null default now(),
  status         text not null default 'pending' check (status in ('pending', 'confirmed', 'withdrawn')),
  decided_by     uuid references admin.staff (id) on delete set null,
  decided_at     timestamptz,
  note           text not null default '' check (length(note) <= 1000),
  job_id         uuid,
  check (status = 'pending' or decided_at is not null),
  check (status <> 'confirmed' or decided_by is null or requested_by is null or decided_by <> requested_by)
);
create unique index erasure_instructions_one_pending on admin.erasure_instructions (tenant_id) where status = 'pending';
create index erasure_instructions_requested on admin.erasure_instructions (requested_at desc);
