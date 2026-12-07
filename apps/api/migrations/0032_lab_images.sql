-- deploy: expand (new tables of the console's own in `platform`; nothing reads them before this release; the portal's ADR 0493)

create table if not exists platform.lab_image_templates (
  key          text primary key check (key ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  recipe       jsonb not null,
  recipe_hash  text not null check (recipe_hash ~ '^[0-9a-f]{16}$'),
  size_bytes   integer not null check (size_bytes between 1 and 1048576),
  seen_at      timestamptz not null default now()
);

create table if not exists platform.lab_images (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid,
  key           text not null check (key ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  title         text not null check (length(title) between 1 and 120),
  template_key  text,
  created_at    timestamptz not null default now(),
  created_by    uuid,
  archived_at   timestamptz,
  unique nulls not distinct (tenant_id, key)
);

create table if not exists platform.lab_image_versions (
  id                  uuid primary key default gen_random_uuid(),
  image_id            uuid not null references platform.lab_images (id) on delete cascade,
  number              integer not null check (number >= 1),
  recipe              jsonb not null,
  recipe_hash         text not null check (recipe_hash ~ '^[0-9a-f]{16}$'),
  size_bytes          integer not null check (size_bytes between 1 and 1048576),
  from_template_hash  text check (from_template_hash ~ '^[0-9a-f]{16}$'),
  created_at          timestamptz not null default now(),
  created_by          uuid,
  unique (image_id, number)
);

create table if not exists platform.lab_node_images (
  node_id            uuid not null,
  image_id           uuid not null references platform.lab_images (id) on delete cascade,
  wanted_version     uuid references platform.lab_image_versions (id),
  active_version     uuid references platform.lab_image_versions (id),
  assigned_at        timestamptz not null default now(),
  assigned_by        uuid,
  rebuild_requested_at timestamptz,
  build_version      uuid,
  build_started_at   timestamptz,
  build_finished_at  timestamptz,
  build_ok           boolean,
  build_log          text check (build_log is null or length(build_log) <= 64000),
  built_at           timestamptz,
  size_mb            integer check (size_mb >= 0),
  primary key (node_id, image_id)
);
create index if not exists lab_node_images_open on platform.lab_node_images (node_id) where wanted_version is not null;
