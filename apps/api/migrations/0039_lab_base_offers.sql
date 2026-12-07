-- deploy: expand (new tables of the console's own in `admin`; nothing reads them before this release; ADR 0017)

create table if not exists admin.lab_base_offers (
  image_id       uuid not null references platform.lab_images (id) on delete cascade,
  version_number integer not null check (version_number >= 1),
  current_ref    text not null check (current_ref ~ '@sha256:[0-9a-f]{64}$'),
  offered_ref    text not null check (offered_ref ~ '@sha256:[0-9a-f]{64}$'),
  built_at       timestamptz not null,
  found_at       timestamptz not null default now(),
  taken_at       timestamptz,
  taken_by       uuid,
  taken_number   integer,
  primary key (image_id, current_ref)
);

create table if not exists admin.lab_base_check (
  id           boolean primary key default true check (id),
  started_at   timestamptz,
  finished_at  timestamptz,
  error        text check (error is null or length(error) <= 2000),
  counts       jsonb not null default '{}'
);
insert into admin.lab_base_check (id) values (true) on conflict do nothing;
