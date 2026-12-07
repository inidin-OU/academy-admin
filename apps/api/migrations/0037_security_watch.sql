-- deploy: expand (new tables of the console's own in `admin`; nothing reads them before this release; ADR 0013)

create table if not exists admin.security_watch (
  id           boolean primary key default true check (id),
  recipients   text[] not null default '{}',
  started_at   timestamptz,
  finished_at  timestamptz,
  error        text,
  counts       jsonb,
  updated_by   uuid references admin.staff (id),
  updated_at   timestamptz
);
insert into admin.security_watch (id) values (true) on conflict do nothing;

create table if not exists admin.security_findings (
  id            uuid primary key default gen_random_uuid(),
  key           text not null unique,
  scope         text not null check (scope in ('server', 'lab')),
  host          text,
  app           text,
  node_id       uuid,
  version_id    uuid,
  place         text not null,
  ecosystem     text not null,
  package       text not null,
  version       text not null,
  advisory      text not null,
  aliases       text[] not null default '{}',
  severity      text not null check (severity in ('critical', 'high', 'medium', 'low', 'unknown')),
  summary       text,
  fixed         text[] not null default '{}',
  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  resolved_at   timestamptz,
  mailed_at     timestamptz,
  reminded_at   timestamptz
);
create index if not exists security_findings_open on admin.security_findings (severity) where resolved_at is null;
