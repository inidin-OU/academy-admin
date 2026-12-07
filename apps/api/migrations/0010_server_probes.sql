-- deploy: expand (new tables of the console's own; ADR 0001)
create table admin.server_probe_pins (
  address      text primary key check (address ~ '^[0-9]{1,3}(\.[0-9]{1,3}){3}$'),
  cert_sha256  text not null check (cert_sha256 ~ '^([0-9A-F]{2}:){31}[0-9A-F]{2}$'),
  pinned_at    timestamptz not null default now()
);
create table admin.server_samples (
  address     text primary key check (address ~ '^[0-9]{1,3}(\.[0-9]{1,3}){3}$'),
  sampled_at  timestamptz not null default now(),
  data        jsonb not null
);
create table admin.server_history (
  id             bigint generated always as identity primary key,
  address        text not null,
  host           text not null,
  sampled_at     timestamptz not null default now(),
  load           real not null,
  memory         real not null,
  disk           real not null,
  db_size_bytes  bigint
);
create index server_history_sampled_at on admin.server_history (sampled_at);
create table admin.server_alerts (
  key          text primary key,
  host         text not null,
  metric       text not null check (metric in ('load', 'memory', 'disk', 'service')),
  detail       text,
  value        real not null,
  limit_value  real not null,
  since        timestamptz not null default now(),
  ticket_id    uuid
);
