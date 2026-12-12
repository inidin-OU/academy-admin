-- deploy: expand (new nullable columns of the console's own; the code before this release never reads them)
alter table admin.server_probe_pins
  add column key_sha256 text check (key_sha256 ~ '^[0-9a-f]{64}$'),
  add column next_key_sha256 text check (next_key_sha256 ~ '^[0-9a-f]{64}$'),
  add column client_ca_sha256 text check (client_ca_sha256 ~ '^[0-9a-f]{64}$'),
  add column client_ca_at timestamptz;
