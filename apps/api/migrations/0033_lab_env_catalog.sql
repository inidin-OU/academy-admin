-- deploy: expand (new tables of the console's own in `platform`; the portal reads them from its release with ADR 0493 K4c)

create table if not exists platform.lab_env_catalog (
  kind           text not null check (kind in ('base', 'block', 'resource', 'alias')),
  key            text not null check (key ~ '^[a-zA-Z0-9][a-zA-Z0-9.-]{0,59}$'),
  position       integer not null default 0,
  data           json not null check (json_typeof(data) = 'object' and length(data::text) <= 65536),
  template_hash  text check (template_hash ~ '^[0-9a-f]{16}$'),
  updated_at     timestamptz not null default now(),
  updated_by     uuid,
  archived_at    timestamptz,
  primary key (kind, key)
);

create table if not exists platform.lab_env_catalog_templates (
  kind      text not null check (kind in ('base', 'block', 'resource', 'alias')),
  key       text not null,
  position  integer not null default 0,
  data      json not null check (json_typeof(data) = 'object' and length(data::text) <= 65536),
  hash      text not null check (hash ~ '^[0-9a-f]{16}$'),
  seen_at   timestamptz not null default now(),
  primary key (kind, key)
);
