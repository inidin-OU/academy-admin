-- deploy: expand (new tables of the console's own in `admin` and the wording of two reasons of the retention plan;

create table admin.ops_event_alarm (
  only_one        boolean primary key default true check (only_one),
  new_kinds       boolean not null default true,
  spikes          boolean not null default true,
  window_minutes  smallint not null default 15 check (window_minutes between 5 and 240),
  baseline_hours  smallint not null default 24 check (baseline_hours between 1 and 336),
  factor          real not null default 10 check (factor between 2 and 1000),
  min_count       integer not null default 50 check (min_count between 5 and 1000000),
  watched_from    timestamptz not null default now(),
  changed_by      uuid references admin.staff (id) on delete set null,
  changed_at      timestamptz not null default now(),
  ticket_id       uuid,
  check (baseline_hours * 60 >= window_minutes * 4)
);
insert into admin.ops_event_alarm default values;

create table admin.ops_event_watch (
  fingerprint  text primary key references platform.ops_events on delete cascade,
  counted      bigint not null check (counted >= 0),
  counted_at   timestamptz not null default now(),
  baseline     double precision not null default 0 check (baseline >= 0),
  windows      integer not null default 0 check (windows >= 0)
);

create table admin.ops_event_alerts (
  id           bigint generated always as identity primary key,
  fingerprint  text not null references platform.ops_events on delete cascade,
  reason       text not null check (reason in ('new', 'spike')),
  window_from  timestamptz not null,
  window_to    timestamptz not null,
  count        bigint not null check (count >= 0),
  baseline     double precision,
  level        text not null check (level in ('warn', 'error', 'fatal')),
  component    text not null check (component ~ '^[a-z][a-z0-9-]{1,39}$'),
  ticket_id    uuid,
  created_at   timestamptz not null default now(),
  check (window_to >= window_from),
  unique (fingerprint, reason, window_from)
);
create index ops_event_alerts_created on admin.ops_event_alerts (created_at desc);
create index ops_event_alerts_kind on admin.ops_event_alerts (fingerprint, created_at desc);
do $$
begin
  if to_regclass('platform.platform_retention_plan') is null then
    return;
  end if;
  update platform.platform_retention_plan set basis =
    'Server and access logs (journald, nginx, the update helper''s log) on every server, for security and fault '
    'finding (Art. 6(1)(f), Art. 32 GDPR), redacted: no passwords, tokens, cookies, query strings, email addresses or '
    'content. Warnings and errors also go to the error events; info lines stay on the server and are fetched only on '
    'demand (kept a day in the console). Deleted after 30 days by each server.'
  where kind = 'server_logs';
  update platform.platform_retention_plan set basis =
    'Errors and warnings of the platform''s servers, pages and apps, grouped by kind, for fault finding and security '
    '(Art. 6(1)(f), Art. 32 GDPR): redacted, no content. Browser error reports carry the page''s pattern and the '
    'browser''s version; the learning app''s crash reports no personal data (switched off in the app). Only an '
    'organisation''s id, never a person''s. 90 days after a kind was last seen only its counts stay.'
  where kind = 'ops_events';
end $$;
