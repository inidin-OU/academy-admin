-- deploy: expand
alter table admin.mcp_tokens
  add column approval_hash bytea,
  add column approval_until timestamptz;
