create table organisation_addons (
  key text primary key check (key ~ '^[a-z0-9_]{2,40}$'),
  kind text not null check (kind in ('recurring', 'one_time', 'on_request')),
  position integer not null default 0,
  monthly_cents integer check (monthly_cents >= 0),
  yearly_cents integer check (yearly_cents >= 0),
  once_cents integer check (once_cents >= 0),
  currency text not null default 'eur' check (currency ~ '^[a-z]{3}$'),
  effect jsonb not null default '{}'::jsonb,
  plans text[] not null default '{pro,business,enterprise}',
  max_quantity integer not null default 1 check (max_quantity between 1 and 1000),
  cost_cents integer not null default 0 check (cost_cents >= 0),
  published boolean not null default false,
  updated_by uuid references accounts (id) on delete set null,
  updated_at timestamptz not null default now(),
  check (kind <> 'recurring' or monthly_cents is not null),
  check (kind <> 'one_time' or once_cents is not null)
);
insert into organisation_addons (key, kind, position, monthly_cents, yearly_cents, once_cents, effect, plans, max_quantity, cost_cents) values
  ('lab_node',              'recurring',  1, 0, 0, null, '{}',                   '{business,enterprise}',          5,   0),
  ('storage_100gb',         'recurring',  2,  0,  0, null, '{"mediaGb":0}',     '{pro,business,enterprise}',     20,    0),
  ('factory_runs_25',       'one_time',   3,  null,   null,  0, '{"factoryRuns":0}',  '{free,pro,business,enterprise}', 20,  0),
  ('onboarding_team',       'one_time',   4,  null,   null, 0, '{}',                   '{pro}',                          1, 0),
  ('onboarding_business',   'one_time',   5,  null,   null, 0, '{}',                  '{business}',                     1, 0),
  ('onboarding_enterprise', 'on_request', 6,  null,   null,  null, '{}',                   '{enterprise}',                   1,      0),
  ('consulting_hour',       'on_request', 7,  null,   null, 0, '{}',                   '{free,pro,business,enterprise}', 1,   0),
  ('subject_review_hour',   'on_request', 8,  null,   null,  0, '{}',                   '{free,pro,business,enterprise}', 1,   0);
alter table organisation_plans add column addons jsonb not null default '{}'::jsonb;
update pricing_plans set quotas = quotas || jsonb_build_object('factoryRuns', case key when 'free' then 0 when 'pro' then 0 when 'business' then 0 else 0 end);
update organisation_addons set max_quantity = 200 where key in ('consulting_hour', 'subject_review_hour');
create table organisation_addon_orders (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references tenants (id) on delete set null,
  addon text not null references organisation_addons (key),
  quantity integer not null check (quantity between 1 and 1000),
  amount_cents integer check (amount_cents > 0),
  currency text not null default 'eur',
  status text not null check (status in ('pending', 'paid', 'fulfilled', 'requested', 'refunded', 'expired')),
  stripe_account text,
  stripe_live boolean not null default false,
  checkout_id text unique,
  checkout_url text,
  payment_intent text,
  customer_id text,
  ticket_id uuid references support_tickets (id) on delete set null,
  message text not null default '' check (length(message) <= 4000),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  synced_at timestamptz
);
create index organisation_addon_orders_tenant on organisation_addon_orders (tenant_id, created_at desc);
create table organisation_run_credits (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id) on delete cascade,
  runs integer not null check (runs > 0),
  expires_at timestamptz not null,
  order_id uuid references organisation_addon_orders (id) on delete set null,
  note text not null default '' check (length(note) <= 500),
  created_at timestamptz not null default now()
);
create index organisation_run_credits_tenant on organisation_run_credits (tenant_id, expires_at);
create table organisation_run_credit_uses (
  job_id uuid primary key references kit_jobs (id) on delete cascade,
  credit_id uuid not null references organisation_run_credits (id) on delete cascade,
  used_at timestamptz not null default now()
);
alter table platform_payments drop constraint platform_payments_kind_check;
alter table platform_payments add constraint platform_payments_kind_check
  check (kind in ('premium', 'organisation_plan', 'organisation_addon', 'course_order', 'course_feature', 'organisation_sale', 'other'));
