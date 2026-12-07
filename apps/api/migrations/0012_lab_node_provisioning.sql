-- deploy: expand (lab nodes provisioned from the console; the portal's ADR 0445 and 0449, step T5)
create table if not exists platform.lab_image_mirror (
  key         text primary key check (key ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  digest      text not null check (digest ~ '^sha256:[0-9a-f]{64}$'),
  in_registry boolean,
  checked_at  timestamptz not null default now()
);
