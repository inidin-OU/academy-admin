-- deploy: expand (a new table of the console's own in `platform`; nothing reads it before this release; the portal's ADR 0488)

create table if not exists platform.lab_base_images (
  key                 text primary key check (key ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  recipe_hash         text check (recipe_hash ~ '^[0-9a-f]{16}$'),
  recipe_seen_at      timestamptz,
  digest              text check (digest ~ '^sha256:[0-9a-f]{64}$'),
  built_hash          text check (built_hash ~ '^[0-9a-f]{16}$'),
  size_mb             integer check (size_mb >= 0),
  built_at            timestamptz,
  built_on            uuid,
  built_on_name       text,
  build_requested_at  timestamptz,
  build_requested_by  uuid,
  build_node          uuid,
  build_claimed_by    uuid,
  build_started_at    timestamptz,
  build_finished_at   timestamptz,
  build_ok            boolean,
  build_log           text check (build_log is null or length(build_log) <= 64000)
);
