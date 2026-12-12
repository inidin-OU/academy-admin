-- deploy: expand (a new table of the console's own in `admin`; nothing reads it before this release; ADR 0027)
create table admin.host_packages (
  address         text primary key check (address ~ '^[0-9]{1,3}(\.[0-9]{1,3}){3}$'),
  host            text not null,
  roles           text[] not null default '{}',
  lab_node        text,
  packages        jsonb not null check (jsonb_typeof(packages) = 'array'),
  components      jsonb not null check (jsonb_typeof(components) = 'array'),
  updates         jsonb not null check (jsonb_typeof(updates) = 'array'),
  reboot_required boolean not null default false,
  reported_at     timestamptz not null,
  recorded_at     timestamptz not null default now()
);
