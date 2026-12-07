create table admin.addon_invoices (
  order_id      uuid primary key,
  tenant_id     uuid,
  lines         jsonb not null,
  amount_cents  integer not null check (amount_cents > 0),
  currency      text not null check (currency ~ '^[a-z]{3}$'),
  customer_id   text,
  invoice_id    text unique,
  number        text,
  hosted_url    text,
  stripe_status text,
  live          boolean not null default false,
  state         text not null default 'sending' check (state in ('sending', 'sent')),
  sent_by       uuid references admin.staff (id) on delete set null,
  created_at    timestamptz not null default now(),
  sent_at       timestamptz,
  checked_at    timestamptz
);
create index addon_invoices_sent on admin.addon_invoices (sent_at desc nulls first);
