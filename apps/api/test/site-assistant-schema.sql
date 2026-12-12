create schema if not exists site;

create table if not exists site.assistant_settings (
  id smallint primary key default 1 check (id = 1),
  enabled boolean not null default false,
  voice boolean not null default false,
  daily_budget_cents integer not null default 500 check (daily_budget_cents between 0 and 10000000),
  tasks jsonb not null check (jsonb_typeof(tasks) = 'object'),
  updated_at timestamptz not null default now(),
  updated_by text check (length(updated_by) <= 200)
);

create table if not exists site.assistant_connections (
  name text primary key check (name ~ '^[a-z][a-z0-9-]{0,31}$'),
  vendor text not null check (vendor in ('anthropic', 'openai', 'mistral', 'openai-compatible')),
  url text check (url ~ '^https?://' and length(url) <= 500),
  key_sealed text check (key_sealed ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$'),
  key_hint text check (length(key_hint) <= 40),
  updated_at timestamptz not null default now(),
  check ((vendor = 'openai-compatible') = (url is not null)),
  check (vendor = 'openai-compatible' or key_sealed is not null)
);

create table if not exists site.assistant_seal_key (
  id smallint primary key default 1 check (id = 1),
  public_key text not null check (public_key ~ '^[A-Za-z0-9_-]{43}$'),
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{16}$'),
  updated_at timestamptz not null default now()
);
alter table site.assistant_seal_key
  add column if not exists kem_public_key text
    check (length(kem_public_key) = 1579 and kem_public_key ~ '^[A-Za-z0-9_-]+$');
alter table site.assistant_connections drop constraint if exists assistant_connections_key_sealed_check;
alter table site.assistant_connections add constraint assistant_connections_key_sealed_check check (
  key_sealed ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$'
  or key_sealed ~ '^v2\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$'
);
do $$ begin
  if not exists (select from pg_roles where rolname = 'academy_site_assistant_editor') then create role academy_site_assistant_editor nologin; end if;
end $$;
grant usage on schema site to academy_site_assistant_editor;
grant select, insert, update, delete on site.assistant_settings, site.assistant_connections to academy_site_assistant_editor;
grant select on site.assistant_seal_key to academy_site_assistant_editor;
revoke all on site.assistant_settings, site.assistant_connections, site.assistant_seal_key from "{{role}}";
revoke all on schema site from "{{role}}";
do $$ begin
  if current_setting('server_version_num')::int >= 160000 then
    execute 'grant academy_site_assistant_editor to "{{role}}" with inherit false, set true';
  else
    execute 'grant academy_site_assistant_editor to "{{role}}"';
  end if;
end $$;
create table if not exists site.assistant_builtin_sources (
  key text primary key check (key in ('pages', 'handbooks', 'company', 'prices')),
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by text check (length(updated_by) <= 200)
);
create table if not exists site.assistant_link_domains (
  host text primary key check (host ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$' and length(host) <= 253),
  note text check (length(note) <= 200),
  updated_at timestamptz not null default now(),
  updated_by text check (length(updated_by) <= 200)
);
create table if not exists site.assistant_links (
  id uuid primary key default gen_random_uuid(),
  url text not null unique check (url ~ '^https://[^/?#@\s]+(/[^\s]*)?$' and length(url) <= 500),
  title text check (length(title) <= 200),
  subpages boolean not null default false,
  max_pages integer not null default 20 check (max_pages between 1 and 200),
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by text check (length(updated_by) <= 200)
);
create table if not exists site.assistant_link_state (
  link_id uuid primary key references site.assistant_links (id) on delete cascade,
  link_version timestamptz not null,
  read_at timestamptz not null default now(),
  pages integer not null default 0 check (pages >= 0),
  parts integer not null default 0 check (parts >= 0),
  skipped integer not null default 0 check (skipped >= 0),
  error text check (length(error) <= 500)
);
create table if not exists site.assistant_memory (
  id uuid primary key default gen_random_uuid(),
  language text not null check (language in ('en', 'de', 'fr', 'es', 'it', 'et')),
  question text not null check (length(question) between 3 and 500),
  answer text not null check (length(answer) between 1 and 4000),
  link text check ((link ~ '^/[^\s]*$' or link ~ '^https://[^\s]+$') and length(link) <= 500),
  pinned boolean not null default false,
  enabled boolean not null default true,
  translations jsonb not null default '{}' check (jsonb_typeof(translations) = 'object'),
  translated_at timestamptz,
  updated_at timestamptz not null default now(),
  updated_by text check (length(updated_by) <= 200)
);
create table if not exists site.assistant_trials (
  id uuid primary key default gen_random_uuid(),
  question text not null check (length(question) between 1 and 1000),
  locale text not null check (locale in ('en', 'de', 'fr', 'es', 'it', 'et')),
  with_answer boolean not null default true,
  requested_by text check (length(requested_by) <= 200),
  requested_at timestamptz not null default now(),
  state text not null default 'waiting' check (state in ('waiting', 'working', 'done', 'failed')),
  started_at timestamptz,
  done_at timestamptz,
  found jsonb check (found is null or jsonb_typeof(found) = 'array'),
  topic text check (length(topic) <= 40),
  answer text check (length(answer) <= 8000),
  model text check (length(model) <= 200),
  error text check (length(error) <= 500)
);
create table if not exists site.assistant_source_uses (
  day date not null,
  source text not null check (length(source) <= 120),
  uses integer not null default 0 check (uses >= 0),
  primary key (day, source)
);
grant select, insert, update, delete on site.assistant_builtin_sources, site.assistant_link_domains, site.assistant_links, site.assistant_memory to academy_site_assistant_editor;
grant select, insert, delete on site.assistant_trials to academy_site_assistant_editor;
grant select on site.assistant_link_state to academy_site_assistant_editor;
do $$ begin
  if not exists (select from pg_roles where rolname = 'academy_site_assistant_reader') then create role academy_site_assistant_reader nologin; end if;
end $$;
grant usage on schema site to academy_site_assistant_reader;
grant select on site.assistant_source_uses to academy_site_assistant_reader;
revoke all on site.assistant_builtin_sources, site.assistant_link_domains, site.assistant_links, site.assistant_link_state, site.assistant_memory, site.assistant_trials, site.assistant_source_uses from "{{role}}";
do $$ begin
  if current_setting('server_version_num')::int >= 160000 then
    execute 'grant academy_site_assistant_reader to "{{role}}" with inherit false, set true';
  else
    execute 'grant academy_site_assistant_reader to "{{role}}"';
  end if;
end $$;
create table if not exists site.assistant_conversations (
  id uuid primary key default gen_random_uuid(),
  day date not null,
  duration_seconds integer not null check (duration_seconds >= 0),
  topics text[] not null default '{}'
);
create table if not exists site.assistant_costs (
  day date not null,
  connection text not null,
  model text not null,
  answers integer not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  cache_read_tokens bigint not null default 0,
  cost_cents numeric(14, 4) not null default 0,
  audio_seconds integer not null default 0,
  characters bigint not null default 0,
  primary key (day, connection, model)
);
create or replace view site.assistant_days as
  select day, count(*)::integer as conversations, round(avg(duration_seconds))::integer as average_seconds, max(duration_seconds) as longest_seconds
  from site.assistant_conversations
  group by day;
grant select on site.assistant_conversations, site.assistant_costs, site.assistant_days to academy_site_assistant_reader;
revoke all on site.assistant_conversations, site.assistant_costs, site.assistant_days from "{{role}}";
