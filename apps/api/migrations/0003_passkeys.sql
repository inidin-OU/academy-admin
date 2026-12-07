create table admin.passkeys (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references admin.staff(id) on delete cascade,
  credential_id text not null unique,
  public_key bytea not null,
  counter bigint not null default 0 check (counter >= 0),
  transports text[] not null default '{}',
  name text not null check (length(name) between 1 and 100),
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index passkeys_staff on admin.passkeys (staff_id);
create table admin.passkey_challenges (
  id_hash bytea primary key,
  purpose text not null check (purpose in ('register', 'second-step', 'sign-in', 'confirm')),
  staff_id uuid references admin.staff(id) on delete cascade,
  challenge text not null,
  expires_at timestamptz not null
);
create index passkey_challenges_expiry on admin.passkey_challenges (expires_at);
alter table admin.sessions add column second_step_at timestamptz;
