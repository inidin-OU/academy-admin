-- deploy: expand (new tables of the console's own in `admin`; nothing reads them before this release; ADR 0035)
create table admin.tls_handshakes (
  component  text not null,
  host       text not null,
  tls_group  text not null,
  first_seen timestamptz not null,
  last_seen  timestamptz not null,
  handshakes bigint not null check (handshakes > 0),
  primary key (component, host, tls_group)
);
create table admin.tls_checks (
  target     text primary key,
  kind       text not null check (kind in ('edge', 'console', 'update_listener', 'third_party')),
  pq         boolean,
  tls_group  text,
  error      text,
  checked_at timestamptz not null default now()
);
