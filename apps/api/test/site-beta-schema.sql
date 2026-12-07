create schema if not exists site;

create table if not exists site.beta_access_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null check (email = lower(email)),
  organisation text not null default '',
  message text not null default '',
  created_at timestamptz not null default now(),
  confirmation_sent_at timestamptz,
  notification_sent_at timestamptz,
  notified_emails text[] not null default '{}',
  next_attempt_at timestamptz not null default now(),
  claimed_until timestamptz,
  delivery_attempts integer not null default 0,
  source text not null default 'form' check (source in ('form', 'assistant')),
  conversation text not null default '',
  conversation_consent_version text,
  conversation_consented_at timestamptz,
  conversation_withdrawn_at timestamptz,
  answer text check (answer in ('invited', 'declined')),
  answered_at timestamptz,
  beta_code text check (beta_code ~ '^BETA-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{4}$'),
  answer_sent_at timestamptz,
  constraint beta_answer_whole check (
    (answer is null) = (answered_at is null)
    and (answer_sent_at is null or answer is not null)
    and (beta_code is null or (answer = 'invited' and answer_sent_at is null))
    and (answer is distinct from 'invited' or answer_sent_at is not null or beta_code is not null)
  )
);
do $$ begin
  if not exists (select from pg_roles where rolname = 'academy_site_beta_reviewer') then create role academy_site_beta_reviewer nologin; end if;
end $$;
grant usage on schema site to academy_site_beta_reviewer;
grant select (id, name, email, organisation, message, source, conversation, created_at, confirmation_sent_at, answer, answered_at, answer_sent_at)
  on site.beta_access_requests to academy_site_beta_reviewer;
grant update (answer, answered_at, beta_code, next_attempt_at) on site.beta_access_requests to academy_site_beta_reviewer;
revoke all on site.beta_access_requests from "{{role}}";
do $$ begin
  if current_setting('server_version_num')::int >= 160000 then
    execute 'grant academy_site_beta_reviewer to "{{role}}" with inherit false, set true';
  else
    execute 'grant academy_site_beta_reviewer to "{{role}}"';
  end if;
end $$;
