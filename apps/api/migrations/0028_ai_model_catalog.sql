-- deploy: expand (a new table of the console's own; nothing reads it before this release)

create table admin.ai_model_catalog (
  vendor          text not null check (vendor in ('anthropic', 'openai', 'mistral')),
  mode            text not null check (mode in ('chat', 'audio_transcription', 'audio_speech', 'realtime')),
  model           text not null check (char_length(model) between 1 and 120),
  price           jsonb not null default '{}',
  endpoints       text[] not null default '{}',
  reasoning       boolean not null default false,
  deprecation     date,
  successor       text check (successor is null or char_length(successor) <= 120),
  checked_at      timestamptz not null default now(),
  primary key (vendor, mode, model)
);
