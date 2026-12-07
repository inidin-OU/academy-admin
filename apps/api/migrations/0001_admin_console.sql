create table admin.staff (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email) and email like '%_@_%'),
  name text not null check (length(name) between 1 and 200),
  roles text[] not null default '{}' check (roles <@ array['admin', 'operations', 'support', 'content', 'accounting', 'auditor', 'reviewer']),
  password_hash text,
  must_change_password boolean not null default true,
  totp_secret text,
  totp_last_step bigint,
  failed_logins integer not null default 0,
  locked_until timestamptz,
  disabled_at timestamptz,
  last_login_at timestamptz,
  created_at timestamptz not null default now()
);
create table admin.login_tickets (
  token_hash bytea primary key,
  staff_id uuid not null references admin.staff(id) on delete cascade,
  stage text not null check (stage in ('password', 'enroll', 'totp')),
  pending_secret text,
  attempts integer not null default 0,
  expires_at timestamptz not null
);
create table admin.sessions (
  token_hash bytea primary key,
  staff_id uuid not null references admin.staff(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  ip text,
  user_agent text
);
create index sessions_staff on admin.sessions (staff_id) where revoked_at is null;
create table admin.audit (
  id bigserial primary key,
  at timestamptz not null default now(),
  staff_id uuid references admin.staff(id) on delete set null,
  action text not null,
  detail jsonb not null default '{}',
  ip text
);
create index audit_at on admin.audit (at desc);
