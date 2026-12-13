-- deploy: expand (a new table of the console's own in `platform`; nothing reads it before this release; ADR 0028)

create table if not exists platform.lab_security_builds (
  version_id    uuid primary key references platform.lab_image_versions (id) on delete cascade,
  image_id      uuid not null references platform.lab_images (id) on delete cascade,
  from_number   integer not null check (from_number >= 1),
  bases         jsonb not null default '[]' check (jsonb_typeof(bases) = 'array'),
  targets       jsonb not null default '[]' check (jsonb_typeof(targets) = 'array'),
  requested_at  timestamptz not null default now(),
  requested_by  uuid,
  requested_in  text not null check (requested_in in ('console', 'portal')),
  checked_at    timestamptz,
  packages_at   timestamptz,
  result        jsonb,
  check_error   text check (check_error is null or length(check_error) <= 2000)
);
create index if not exists lab_security_builds_image on platform.lab_security_builds (image_id);
