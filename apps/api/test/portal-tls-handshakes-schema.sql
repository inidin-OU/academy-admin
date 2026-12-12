create table if not exists tls_handshakes (
  component text not null,
  host text not null,
  tls_group text not null,
  first_seen timestamptz not null,
  last_seen timestamptz not null,
  handshakes bigint not null,
  primary key (component, host, tls_group)
);
create or replace view ops_tls_handshakes as
  select component, host, tls_group, first_seen, last_seen, handshakes from tls_handshakes;
