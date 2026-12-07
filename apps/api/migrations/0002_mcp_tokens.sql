create table admin.mcp_tokens (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references admin.staff(id) on delete cascade,
  name text not null check (length(name) between 1 and 100),
  token_hash bytea not null unique,
  prefix text not null,
  scope text not null check (scope in ('read', 'write')),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  expires_at timestamptz not null check (expires_at <= created_at + interval '90 days 1 minute'),
  revoked_at timestamptz
);
create index mcp_tokens_staff on admin.mcp_tokens (staff_id) where revoked_at is null;
