-- deploy: expand (a new table of the console's own in `platform`; nothing reads it before this release; ADR 0023)
create table platform.ai_outage_alarms (
  kind        text not null check (kind in ('chat', 'json', 'transcription', 'speech', 'pronunciation')),
  purpose     text not null check (purpose ~ '^[a-z][a-z0-9_.]{0,63}$'),
  ticket_id   uuid,
  since       timestamptz,
  counted     integer not null default 0 check (counted >= 0),
  seen_until  timestamptz not null,
  noted_at    timestamptz,
  answered_at timestamptz,
  primary key (kind, purpose)
);
