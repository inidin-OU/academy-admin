-- deploy: expand (a new table of the console's own in `platform`; nothing reads it before this release; ADR 0014)

create table if not exists platform.lab_node_image_holds (
  node_id            uuid not null,
  version_id         uuid not null references platform.lab_image_versions (id) on delete cascade,
  build_started_at   timestamptz not null default now(),
  build_finished_at  timestamptz,
  build_ok           boolean,
  build_log          text check (build_log is null or length(build_log) <= 64000),
  built_at           timestamptz,
  size_mb            integer check (size_mb >= 0),
  primary key (node_id, version_id)
);
