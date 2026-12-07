-- deploy: expand (wave 2a of the operator's tables in the console's schema `platform`; the portal's ADR 0459)
create or replace function platform.companion_models_changed() returns trigger language plpgsql security definer set search_path = pg_catalog, platform as $fn$
begin
  if tg_op = 'DELETE' then
    insert into companion_model_cleanup (object_key)
      values ('companion-models/' || old.id || '/' || left(old.sha256, 16)) on conflict do nothing;
  elsif tg_op = 'UPDATE' then
    if (new.file_name, new.size_bytes, new.sha256, new.source_url) is distinct from (old.file_name, old.size_bytes, old.sha256, old.source_url) then
      insert into companion_model_cleanup (object_key)
        values ('companion-models/' || old.id || '/' || left(old.sha256, 16)) on conflict do nothing;
      new.state := 'pending';
      new.fetched_bytes := 0;
      new.fetch_started_at := null;
      new.fetched_at := null;
      new.error := null;
    end if;
    if (to_jsonb(new) - 'fetched_bytes' - 'fetch_started_at') = (to_jsonb(old) - 'fetched_bytes' - 'fetch_started_at') then
      return new;
    end if;
  end if;
  update companion_catalog_state set version = greatest(version + 1, floor(extract(epoch from now()))::bigint);
  return case when tg_op = 'DELETE' then old else new end;
end $fn$;
revoke all on function platform.companion_models_changed() from public;

do $$ begin
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_stripe') and to_regclass('platform.platform_stripe') is null then
    execute $ddl$CREATE TABLE platform.platform_stripe (
    id boolean DEFAULT true NOT NULL,
    secret_key bytea NOT NULL,
    webhook_secret bytea NOT NULL,
    key_hint text NOT NULL,
    account_id text,
    account_name text,
    livemode boolean NOT NULL,
    automatic_tax boolean DEFAULT false NOT NULL,
    invoices boolean DEFAULT false NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    connect_webhook_secret bytea,
    CONSTRAINT platform_stripe_id_check CHECK (id)
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_stripe
    ADD CONSTRAINT platform_stripe_pkey PRIMARY KEY (id)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_stripe_state') and to_regclass('platform.platform_stripe_state') is null then
    execute $ddl$CREATE TABLE platform.platform_stripe_state (
    id boolean DEFAULT true NOT NULL,
    last_event_at timestamp with time zone,
    last_event_type text,
    backfilled_at timestamp with time zone,
    CONSTRAINT platform_stripe_state_id_check CHECK (id)
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_stripe_state
    ADD CONSTRAINT platform_stripe_state_pkey PRIMARY KEY (id)$ddl$;
    INSERT INTO platform.platform_stripe_state (id, last_event_at, last_event_type, backfilled_at) VALUES (true, NULL, NULL, NULL) ON CONFLICT DO NOTHING;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_mollie') and to_regclass('platform.platform_mollie') is null then
    execute $ddl$CREATE TABLE platform.platform_mollie (
    id boolean DEFAULT true NOT NULL,
    api_key bytea NOT NULL,
    client_id text,
    client_secret bytea,
    key_hint text NOT NULL,
    organization_id text,
    organization_name text,
    testmode boolean NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT platform_mollie_check CHECK (((client_id IS NULL) = (client_secret IS NULL))),
    CONSTRAINT platform_mollie_id_check CHECK (id)
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_mollie
    ADD CONSTRAINT platform_mollie_pkey PRIMARY KEY (id)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_mangopay') and to_regclass('platform.platform_mangopay') is null then
    execute $ddl$CREATE TABLE platform.platform_mangopay (
    id boolean DEFAULT true NOT NULL,
    client_id text NOT NULL,
    api_key bytea NOT NULL,
    key_hint text NOT NULL,
    sandbox boolean NOT NULL,
    hook_email text,
    hooks jsonb DEFAULT '{}'::jsonb NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT platform_mangopay_id_check CHECK (id)
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_mangopay
    ADD CONSTRAINT platform_mangopay_pkey PRIMARY KEY (id)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_adyen') and to_regclass('platform.platform_adyen') is null then
    execute $ddl$CREATE TABLE platform.platform_adyen (
    id boolean DEFAULT true NOT NULL,
    live boolean NOT NULL,
    live_prefix text,
    merchant_account text NOT NULL,
    balance_platform text NOT NULL,
    liable_balance_account text NOT NULL,
    checkout_key bytea NOT NULL,
    platform_key bytea NOT NULL,
    lem_key bytea NOT NULL,
    hmac_key bytea,
    platform_hmac_key bytea,
    key_hint text NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT platform_adyen_check CHECK ((live = (live_prefix IS NOT NULL))),
    CONSTRAINT platform_adyen_id_check CHECK (id)
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_adyen
    ADD CONSTRAINT platform_adyen_pkey PRIMARY KEY (id)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_viva') and to_regclass('platform.platform_viva') is null then
    execute $ddl$CREATE TABLE platform.platform_viva (
    id boolean DEFAULT true NOT NULL,
    live boolean NOT NULL,
    partner_name text NOT NULL,
    logo_url text NOT NULL,
    merchant_id text,
    api_key bytea,
    client_id text,
    client_secret bytea,
    source_code text,
    isv_client_id text,
    isv_client_secret bytea,
    reseller_id text,
    reseller_key bytea,
    isv_webhook_url text,
    key_hint text NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT platform_viva_check CHECK ((((merchant_id IS NULL) = (api_key IS NULL)) AND ((merchant_id IS NULL) = (client_id IS NULL)) AND ((merchant_id IS NULL) = (client_secret IS NULL)) AND ((merchant_id IS NULL) = (source_code IS NULL)))),
    CONSTRAINT platform_viva_check1 CHECK ((((isv_client_id IS NULL) = (isv_client_secret IS NULL)) AND ((isv_client_id IS NULL) = (reseller_id IS NULL)) AND ((isv_client_id IS NULL) = (reseller_key IS NULL)))),
    CONSTRAINT platform_viva_check2 CHECK (((merchant_id IS NOT NULL) OR (isv_client_id IS NOT NULL))),
    CONSTRAINT platform_viva_id_check CHECK (id)
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_viva
    ADD CONSTRAINT platform_viva_pkey PRIMARY KEY (id)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_marketplace') and to_regclass('platform.platform_marketplace') is null then
    execute $ddl$CREATE TABLE platform.platform_marketplace (
    id boolean DEFAULT true NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    allow_own boolean DEFAULT true NOT NULL,
    allow_marketplace boolean DEFAULT true NOT NULL,
    enabled_by uuid,
    enabled_at timestamp with time zone,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    sale_model text,
    providers text[] DEFAULT '{}'::text[] NOT NULL,
    stripe_dashboard text DEFAULT 'express'::text NOT NULL,
    stripe_losses text DEFAULT 'stripe'::text NOT NULL,
    stripe_agency_charge text DEFAULT 'direct'::text NOT NULL,
    commission_bps integer DEFAULT 0 NOT NULL,
    commission_fixed_cents integer DEFAULT 0 NOT NULL,
    stripe_fees_by text DEFAULT 'platform'::text NOT NULL,
    hold_days integer DEFAULT 14 NOT NULL,
    payout_interval text DEFAULT 'monthly'::text NOT NULL,
    payout_minimum_cents integer DEFAULT 0 NOT NULL,
    payout_release text DEFAULT 'approval'::text NOT NULL,
    refund_commission text DEFAULT 'proportional'::text NOT NULL,
    dispute_costs_by text DEFAULT 'organisation'::text NOT NULL,
    claim_days integer DEFAULT 90 NOT NULL,
    statements text DEFAULT 'self_billing'::text NOT NULL,
    seller_required text[] DEFAULT ARRAY['legal_name'::text, 'address'::text, 'country'::text, 'tax_number'::text, 'iban'::text] NOT NULL,
    payout_debtor_name text,
    payout_debtor_iban text,
    payout_debtor_bic text,
    invoicing text DEFAULT 'stripe'::text NOT NULL,
    issuer_name text,
    issuer_address text,
    issuer_vat_number text,
    issuer_registration text,
    klarna text[] DEFAULT '{}'::text[] NOT NULL,
    refund_limit_buyer integer DEFAULT 3 NOT NULL,
    refund_limit_organisation integer DEFAULT 20 NOT NULL,
    refund_limit_days integer DEFAULT 365 NOT NULL,
    CONSTRAINT platform_marketplace_claim_days_check CHECK (((claim_days >= 1) AND (claim_days <= 3650))),
    CONSTRAINT platform_marketplace_commission_bps_check CHECK (((commission_bps >= 0) AND (commission_bps <= 10000))),
    CONSTRAINT platform_marketplace_commission_fixed_cents_check CHECK (((commission_fixed_cents >= 0) AND (commission_fixed_cents <= 1000000))),
    CONSTRAINT platform_marketplace_dispute_costs_by_check CHECK ((dispute_costs_by = ANY (ARRAY['organisation'::text, 'platform'::text]))),
    CONSTRAINT platform_marketplace_hold_days_check CHECK (((hold_days >= 0) AND (hold_days <= 365))),
    CONSTRAINT platform_marketplace_id_check CHECK (id),
    CONSTRAINT platform_marketplace_invoicing_check CHECK ((invoicing = ANY (ARRAY['stripe'::text, 'academy'::text]))),
    CONSTRAINT platform_marketplace_issuer_address_check CHECK ((char_length(issuer_address) <= 500)),
    CONSTRAINT platform_marketplace_issuer_name_check CHECK ((char_length(issuer_name) <= 200)),
    CONSTRAINT platform_marketplace_issuer_registration_check CHECK ((char_length(issuer_registration) <= 50)),
    CONSTRAINT platform_marketplace_issuer_vat_number_check CHECK ((char_length(issuer_vat_number) <= 30)),
    CONSTRAINT platform_marketplace_klarna_check CHECK ((klarna <@ ARRAY['stripe'::text, 'mollie'::text, 'mangopay'::text, 'adyen'::text, 'viva'::text])),
    CONSTRAINT platform_marketplace_payout_debtor_bic_check CHECK ((payout_debtor_bic ~ '^[A-Z0-9]{8}([A-Z0-9]{3})?$'::text)),
    CONSTRAINT platform_marketplace_payout_debtor_iban_check CHECK ((payout_debtor_iban ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{10,30}$'::text)),
    CONSTRAINT platform_marketplace_payout_debtor_name_check CHECK ((char_length(payout_debtor_name) <= 70)),
    CONSTRAINT platform_marketplace_payout_interval_check CHECK ((payout_interval = ANY (ARRAY['weekly'::text, 'monthly'::text]))),
    CONSTRAINT platform_marketplace_payout_minimum_cents_check CHECK (((payout_minimum_cents >= 0) AND (payout_minimum_cents <= 10000000))),
    CONSTRAINT platform_marketplace_payout_release_check CHECK ((payout_release = ANY (ARRAY['approval'::text, 'automatic'::text]))),
    CONSTRAINT platform_marketplace_providers_check CHECK ((providers <@ ARRAY['stripe'::text, 'mollie'::text, 'mangopay'::text, 'adyen'::text, 'viva'::text, 'manual'::text])),
    CONSTRAINT platform_marketplace_refund_commission_check CHECK ((refund_commission = ANY (ARRAY['proportional'::text, 'keep'::text]))),
    CONSTRAINT platform_marketplace_refund_limit_buyer_check CHECK (((refund_limit_buyer >= 0) AND (refund_limit_buyer <= 1000))),
    CONSTRAINT platform_marketplace_refund_limit_days_check CHECK (((refund_limit_days >= 1) AND (refund_limit_days <= 3650))),
    CONSTRAINT platform_marketplace_refund_limit_organisation_check CHECK (((refund_limit_organisation >= 0) AND (refund_limit_organisation <= 100000))),
    CONSTRAINT platform_marketplace_sale_model_check CHECK ((sale_model = ANY (ARRAY['agency'::text, 'resale'::text]))),
    CONSTRAINT platform_marketplace_seller_required_check CHECK ((seller_required <@ ARRAY['legal_name'::text, 'address'::text, 'country'::text, 'tax_number'::text, 'vat_number'::text, 'registration_number'::text, 'iban'::text])),
    CONSTRAINT platform_marketplace_statements_check CHECK ((statements = ANY (ARRAY['self_billing'::text, 'organisation_invoices'::text]))),
    CONSTRAINT platform_marketplace_stripe_agency_charge_check CHECK ((stripe_agency_charge = ANY (ARRAY['direct'::text, 'destination'::text]))),
    CONSTRAINT platform_marketplace_stripe_dashboard_check CHECK ((stripe_dashboard = ANY (ARRAY['express'::text, 'full'::text, 'none'::text]))),
    CONSTRAINT platform_marketplace_stripe_fees_by_check CHECK ((stripe_fees_by = ANY (ARRAY['platform'::text, 'organisation'::text]))),
    CONSTRAINT platform_marketplace_stripe_losses_check CHECK ((stripe_losses = ANY (ARRAY['stripe'::text, 'platform'::text])))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_marketplace
    ADD CONSTRAINT platform_marketplace_pkey PRIMARY KEY (id)$ddl$;
    INSERT INTO platform.platform_marketplace (id, enabled, allow_own, allow_marketplace, enabled_by, enabled_at, updated_by, updated_at, sale_model, providers, stripe_dashboard, stripe_losses, stripe_agency_charge, commission_bps, commission_fixed_cents, stripe_fees_by, hold_days, payout_interval, payout_minimum_cents, payout_release, refund_commission, dispute_costs_by, claim_days, statements, seller_required, payout_debtor_name, payout_debtor_iban, payout_debtor_bic, invoicing, issuer_name, issuer_address, issuer_vat_number, issuer_registration, klarna, refund_limit_buyer, refund_limit_organisation, refund_limit_days) VALUES (true, false, true, true, NULL, NULL, NULL, now(), NULL, '{}', 'express', 'stripe', 'direct', 0, 0, 'platform', 14, 'monthly', 0, 'approval', 'proportional', 'organisation', 90, 'self_billing', '{legal_name,address,country,tax_number,iban}', NULL, NULL, NULL, 'stripe', NULL, NULL, NULL, NULL, '{}', 3, 20, 365) ON CONFLICT DO NOTHING;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'marketplace_tax_rates') and to_regclass('platform.marketplace_tax_rates') is null then
    execute $ddl$CREATE TABLE platform.marketplace_tax_rates (
    country text NOT NULL,
    kind text NOT NULL,
    rate_bps integer NOT NULL,
    note text,
    CONSTRAINT marketplace_tax_rates_country_check CHECK (((country = '*'::text) OR (country ~ '^[A-Z]{2}$'::text))),
    CONSTRAINT marketplace_tax_rates_kind_check CHECK ((kind = ANY (ARRAY['*'::text, 'course'::text, 'live'::text, 'mentoring'::text, 'commission'::text]))),
    CONSTRAINT marketplace_tax_rates_note_check CHECK ((char_length(note) <= 300)),
    CONSTRAINT marketplace_tax_rates_rate_bps_check CHECK (((rate_bps >= 0) AND (rate_bps <= 10000)))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.marketplace_tax_rates
    ADD CONSTRAINT marketplace_tax_rates_pkey PRIMARY KEY (country, kind)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_deepl') and to_regclass('platform.platform_deepl') is null then
    execute $ddl$CREATE TABLE platform.platform_deepl (
    id boolean DEFAULT true NOT NULL,
    api_key bytea NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT platform_deepl_id_check CHECK (id)
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_deepl
    ADD CONSTRAINT platform_deepl_pkey PRIMARY KEY (id)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_slack') and to_regclass('platform.platform_slack') is null then
    execute $ddl$CREATE TABLE platform.platform_slack (
    id boolean DEFAULT true NOT NULL,
    client_id text NOT NULL,
    client_secret bytea NOT NULL,
    signing_secret bytea NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT platform_slack_id_check CHECK (id)
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_slack
    ADD CONSTRAINT platform_slack_pkey PRIMARY KEY (id)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_mascot') and to_regclass('platform.platform_mascot') is null then
    execute $ddl$CREATE TABLE platform.platform_mascot (
    id boolean DEFAULT true NOT NULL,
    name text NOT NULL,
    spoken_name text NOT NULL,
    manifest jsonb,
    version text,
    pending_manifest jsonb,
    pending_version text,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT platform_mascot_check CHECK (((manifest IS NULL) = (version IS NULL))),
    CONSTRAINT platform_mascot_check1 CHECK (((pending_manifest IS NULL) = (pending_version IS NULL))),
    CONSTRAINT platform_mascot_id_check CHECK (id),
    CONSTRAINT platform_mascot_manifest_check CHECK (((manifest IS NULL) OR (jsonb_typeof(manifest) = 'object'::text))),
    CONSTRAINT platform_mascot_name_check CHECK (((length(name) >= 1) AND (length(name) <= 60))),
    CONSTRAINT platform_mascot_pending_manifest_check CHECK (((pending_manifest IS NULL) OR (jsonb_typeof(pending_manifest) = 'object'::text))),
    CONSTRAINT platform_mascot_pending_version_check CHECK ((pending_version ~ '^[a-z0-9]{1,24}$'::text)),
    CONSTRAINT platform_mascot_spoken_name_check CHECK (((length(spoken_name) >= 1) AND (length(spoken_name) <= 60))),
    CONSTRAINT platform_mascot_version_check CHECK ((version ~ '^[a-z0-9]{1,24}$'::text))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_mascot
    ADD CONSTRAINT platform_mascot_pkey PRIMARY KEY (id)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_mascot_files') and to_regclass('platform.platform_mascot_files') is null then
    execute $ddl$CREATE TABLE platform.platform_mascot_files (
    version text NOT NULL,
    name text NOT NULL,
    content_type text NOT NULL,
    bytes bytea NOT NULL,
    sha256 text NOT NULL,
    byte_size integer NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT platform_mascot_files_byte_size_check CHECK (((byte_size >= 1) AND (byte_size <= 819200))),
    CONSTRAINT platform_mascot_files_bytes_check CHECK (((octet_length(bytes) >= 1) AND (octet_length(bytes) <= 819200))),
    CONSTRAINT platform_mascot_files_content_type_check CHECK ((content_type = ANY (ARRAY['image/webp'::text, 'image/png'::text, 'video/webm'::text]))),
    CONSTRAINT platform_mascot_files_name_check CHECK ((name ~ '^[a-z0-9.-]{1,80}\.(webp|png|webm)$'::text)),
    CONSTRAINT platform_mascot_files_sha256_check CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT platform_mascot_files_version_check CHECK ((version ~ '^[a-z0-9]{1,24}$'::text))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_mascot_files
    ADD CONSTRAINT platform_mascot_files_pkey PRIMARY KEY (version, name)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_proxies') and to_regclass('platform.platform_proxies') is null then
    execute $ddl$CREATE TABLE platform.platform_proxies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    proxy_url bytea NOT NULL,
    proxy_host text NOT NULL,
    monthly_requests integer DEFAULT 2000 NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    CONSTRAINT platform_proxies_monthly_requests_check CHECK (((monthly_requests >= 1) AND (monthly_requests <= 1000000))),
    CONSTRAINT platform_proxies_name_check CHECK (((length(name) >= 1) AND (length(name) <= 80)))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_proxies
    ADD CONSTRAINT platform_proxies_pkey PRIMARY KEY (id)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_proxy_settings') and to_regclass('platform.platform_proxy_settings') is null then
    execute $ddl$CREATE TABLE platform.platform_proxy_settings (
    id boolean DEFAULT true NOT NULL,
    areas text[] DEFAULT '{commons}'::text[] NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    CONSTRAINT platform_proxy_settings_areas_check CHECK ((areas <@ ARRAY['commons'::text, 'materials'::text, 'previews'::text])),
    CONSTRAINT platform_proxy_settings_id_check CHECK (id)
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_proxy_settings
    ADD CONSTRAINT platform_proxy_settings_pkey PRIMARY KEY (id)$ddl$;
    INSERT INTO platform.platform_proxy_settings (id, areas, updated_at, updated_by) VALUES (true, '{commons}', now(), NULL) ON CONFLICT DO NOTHING;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_proxy_uses') and to_regclass('platform.platform_proxy_uses') is null then
    execute $ddl$CREATE TABLE platform.platform_proxy_uses (
    id bigint NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    host text NOT NULL,
    url text NOT NULL,
    reason text NOT NULL,
    outcome text NOT NULL,
    proxy_id uuid,
    area text DEFAULT 'commons'::text NOT NULL,
    CONSTRAINT platform_proxy_uses_area_check CHECK ((area = ANY (ARRAY['commons'::text, 'materials'::text, 'previews'::text])))
)$ddl$;
    execute $ddl$CREATE SEQUENCE platform.commons_proxy_uses_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1$ddl$;
    execute $ddl$ALTER SEQUENCE platform.commons_proxy_uses_id_seq OWNED BY platform.platform_proxy_uses.id$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_proxy_uses ALTER COLUMN id SET DEFAULT nextval('platform.commons_proxy_uses_id_seq'::regclass)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_proxy_uses
    ADD CONSTRAINT commons_proxy_uses_pkey PRIMARY KEY (id)$ddl$;
    execute $ddl$CREATE INDEX platform_proxy_uses_at ON platform.platform_proxy_uses USING btree (at DESC)$ddl$;
    execute $ddl$CREATE INDEX platform_proxy_uses_proxy ON platform.platform_proxy_uses USING btree (proxy_id, at)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_retention_plan') and to_regclass('platform.platform_retention_plan') is null then
    execute $ddl$CREATE TABLE platform.platform_retention_plan (
    kind text NOT NULL,
    "position" integer NOT NULL,
    period_hours integer,
    period_days integer,
    period_months integer,
    counted_from text,
    notice_days integer,
    action text NOT NULL,
    done_by text NOT NULL,
    basis text NOT NULL,
    CONSTRAINT platform_retention_plan_action_check CHECK ((action = ANY (ARRAY['erase'::text, 'delete'::text, 'lock_then_delete'::text, 'with_account'::text, 'overwrite'::text]))),
    CONSTRAINT platform_retention_plan_basis_check CHECK (((length(basis) >= 3) AND (length(basis) <= 500))),
    CONSTRAINT platform_retention_plan_check CHECK ((num_nonnulls(period_hours, period_days, period_months) <= 1)),
    CONSTRAINT platform_retention_plan_check1 CHECK (((kind <> 'accounting_records'::text) OR (period_months >= 84))),
    CONSTRAINT platform_retention_plan_counted_from_check CHECK ((counted_from = ANY (ARRAY['last_sign_in'::text, 'financial_year_end'::text, 'created'::text, 'closed'::text, 'received'::text, 'request'::text]))),
    CONSTRAINT platform_retention_plan_done_by_check CHECK ((done_by = ANY (ARRAY['sweep'::text, 'server'::text, 'backups'::text, 'erasure'::text, 'person'::text]))),
    CONSTRAINT platform_retention_plan_kind_check CHECK ((kind = ANY (ARRAY['inactive_accounts'::text, 'accounting_records'::text, 'server_logs'::text, 'ai_usage'::text, 'companion_conversations'::text, 'support_tickets'::text, 'declarations'::text, 'backups'::text, 'account_erasure'::text]))),
    CONSTRAINT platform_retention_plan_notice_days_check CHECK ((notice_days > 0)),
    CONSTRAINT platform_retention_plan_period_days_check CHECK ((period_days > 0)),
    CONSTRAINT platform_retention_plan_period_hours_check CHECK ((period_hours > 0)),
    CONSTRAINT platform_retention_plan_period_months_check CHECK ((period_months > 0))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_retention_plan
    ADD CONSTRAINT platform_retention_plan_pkey PRIMARY KEY (kind)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_retention_plan
    ADD CONSTRAINT platform_retention_plan_position_key UNIQUE ("position")$ddl$;
    INSERT INTO platform.platform_retention_plan (kind, "position", period_hours, period_days, period_months, counted_from, notice_days, action, done_by, basis) VALUES ('inactive_accounts', 1, NULL, NULL, 24, 'last_sign_in', 30, 'erase', 'sweep', 'Storage limitation (Art. 5(1)(e) GDPR): a free account nobody signed in to for 24 months is erased like a deletion by the person, after an email 30 days before. Signing in starts the period again. Organisations'' accounts are theirs.') ON CONFLICT DO NOTHING;
    INSERT INTO platform.platform_retention_plan (kind, "position", period_hours, period_days, period_months, counted_from, notice_days, action, done_by, basis) VALUES ('server_logs', 3, NULL, 30, NULL, 'created', NULL, 'delete', 'server', 'Server and access logs (journald, nginx) for security and fault finding (Art. 6(1)(f), Art. 32 GDPR); rotated by the server.') ON CONFLICT DO NOTHING;
    INSERT INTO platform.platform_retention_plan (kind, "position", period_hours, period_days, period_months, counted_from, notice_days, action, done_by, basis) VALUES ('ai_usage', 4, NULL, NULL, 13, 'created', NULL, 'delete', 'sweep', 'Records of AI calls the platform served (provider, model, tokens, cost; no content), for costs and limits a year back.') ON CONFLICT DO NOTHING;
    INSERT INTO platform.platform_retention_plan (kind, "position", period_hours, period_days, period_months, counted_from, notice_days, action, done_by, basis) VALUES ('companion_conversations', 5, NULL, NULL, NULL, NULL, NULL, 'with_account', 'person', 'Kept in the person''s encrypted vault until they delete them, at most until the account is erased (ADR 0138).') ON CONFLICT DO NOTHING;
    INSERT INTO platform.platform_retention_plan (kind, "position", period_hours, period_days, period_months, counted_from, notice_days, action, done_by, basis) VALUES ('support_tickets', 6, NULL, NULL, 36, 'closed', NULL, 'delete', 'sweep', 'Three years after closing, the limitation period for claims (General Part of the Civil Code Act § 146); with their attachments. The platform''s queue; an organisation''s queue is the organisation''s.') ON CONFLICT DO NOTHING;
    INSERT INTO platform.platform_retention_plan (kind, "position", period_hours, period_days, period_months, counted_from, notice_days, action, done_by, basis) VALUES ('declarations', 7, NULL, NULL, 36, 'received', NULL, 'delete', 'sweep', 'Declarations to cancel or withdraw: three years, the limitation period for claims (General Part of the Civil Code Act § 146).') ON CONFLICT DO NOTHING;
    INSERT INTO platform.platform_retention_plan (kind, "position", period_hours, period_days, period_months, counted_from, notice_days, action, done_by, basis) VALUES ('backups', 8, NULL, NULL, 12, 'created', NULL, 'overwrite', 'backups', 'Backups only to recover from a fault, at most 12 months; erasures are run again after a restore (ADR 0316).') ON CONFLICT DO NOTHING;
    INSERT INTO platform.platform_retention_plan (kind, "position", period_hours, period_days, period_months, counted_from, notice_days, action, done_by, basis) VALUES ('account_erasure', 9, 48, NULL, NULL, 'request', NULL, 'erase', 'erasure', 'An account is erased at once when the person deletes it, at the latest within 48 hours, and finally: accounts never go to a trash.') ON CONFLICT DO NOTHING;
    INSERT INTO platform.platform_retention_plan (kind, "position", period_hours, period_days, period_months, counted_from, notice_days, action, done_by, basis) VALUES ('accounting_records', 2, NULL, NULL, 84, 'financial_year_end', NULL, 'lock_then_delete', 'sweep', 'applicable accounting requirements § 12: source documents seven years from the end of the financial year (Art. 17(3)(b) GDPR). Records of erased people and organisations are moved to the locked accounting archive, readable only for accounting; then deleted. An erased organisation''s plan, add-on and order rows stay ten years from the end of their financial year, like booking records, with no person in them.') ON CONFLICT DO NOTHING;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_retention_runs') and to_regclass('platform.platform_retention_runs') is null then
    execute $ddl$CREATE TABLE platform.platform_retention_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    day date,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    counts jsonb DEFAULT '{}'::jsonb NOT NULL,
    forecast jsonb DEFAULT '{}'::jsonb NOT NULL,
    failed text[] DEFAULT '{}'::text[] NOT NULL,
    CONSTRAINT platform_retention_runs_counts_check CHECK ((jsonb_typeof(counts) = 'object'::text)),
    CONSTRAINT platform_retention_runs_forecast_check CHECK ((jsonb_typeof(forecast) = 'object'::text))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_retention_runs
    ADD CONSTRAINT platform_retention_runs_day_key UNIQUE (day)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_retention_runs
    ADD CONSTRAINT platform_retention_runs_pkey PRIMARY KEY (id)$ddl$;
    execute $ddl$CREATE INDEX platform_retention_runs_started_idx ON platform.platform_retention_runs USING btree (started_at DESC)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_content_credentials_samples') and to_regclass('platform.platform_content_credentials_samples') is null then
    execute $ddl$CREATE TABLE platform.platform_content_credentials_samples (
    format text NOT NULL,
    media_type text NOT NULL,
    data bytea,
    bytes integer DEFAULT 0 NOT NULL,
    outcome text,
    state text,
    signer text,
    says_ai boolean,
    time_stamped boolean,
    version text,
    error text,
    made_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT platform_content_credentials_samples_format_check CHECK ((format = ANY (ARRAY['png'::text, 'jpeg'::text, 'mp4'::text, 'mp3'::text, 'wav'::text, 'pdf'::text, 'png-upload'::text, 'jpeg-derived'::text, 'm4a'::text, 'mp4-cut'::text, 'mp3-cut'::text])))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_content_credentials_samples
    ADD CONSTRAINT platform_content_credentials_samples_pkey PRIMARY KEY (format)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'companion_models') and to_regclass('platform.companion_models') is null then
    execute $ddl$CREATE TABLE platform.companion_models (
    id text NOT NULL,
    display_name text NOT NULL,
    family text NOT NULL,
    format text NOT NULL,
    provider text NOT NULL,
    license_spdx text NOT NULL,
    license_url text NOT NULL,
    model_card_url text,
    min_ram_mb integer NOT NULL,
    file_name text NOT NULL,
    size_bytes bigint NOT NULL,
    sha256 text NOT NULL,
    source_url text NOT NULL,
    listed boolean DEFAULT false NOT NULL,
    state text DEFAULT 'pending'::text NOT NULL,
    fetched_bytes bigint DEFAULT 0 NOT NULL,
    fetch_started_at timestamp with time zone,
    fetched_at timestamp with time zone,
    error text,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version text,
    parameter_count bigint,
    quantization text,
    context_tokens integer,
    languages text[] DEFAULT '{}'::text[] NOT NULL,
    capabilities text[] DEFAULT '{}'::text[] NOT NULL,
    summary_de text,
    summary_en text,
    released_on date,
    CONSTRAINT companion_models_capabilities_check CHECK ((capabilities <@ ARRAY['chat'::text, 'instructions'::text, 'tools'::text, 'json'::text, 'vision'::text, 'reasoning'::text])),
    CONSTRAINT companion_models_context_tokens_check CHECK (((context_tokens >= 512) AND (context_tokens <= 100000000))),
    CONSTRAINT companion_models_display_name_check CHECK (((length(display_name) >= 1) AND (length(display_name) <= 120))),
    CONSTRAINT companion_models_error_check CHECK ((length(error) <= 500)),
    CONSTRAINT companion_models_family_check CHECK ((family ~ '^[a-z0-9][a-z0-9._-]{0,59}$'::text)),
    CONSTRAINT companion_models_fetched_bytes_check CHECK ((fetched_bytes >= 0)),
    CONSTRAINT companion_models_file_name_check CHECK ((file_name ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,159}\.(gguf|litertlm)$'::text)),
    CONSTRAINT companion_models_format_check CHECK ((format = ANY (ARRAY['gguf'::text, 'litertlm'::text]))),
    CONSTRAINT companion_models_format_matches_file CHECK ((((format = 'gguf'::text) AND (file_name ~ '\.gguf$'::text)) OR ((format = 'litertlm'::text) AND (file_name ~ '\.litertlm$'::text)))),
    CONSTRAINT companion_models_id_check CHECK ((id ~ '^[a-z0-9][a-z0-9._-]{0,79}$'::text)),
    CONSTRAINT companion_models_languages_check CHECK (((cardinality(languages) <= 80) AND (array_to_string(languages, ','::text) ~ '^([a-z]{2,3}(-[A-Za-z0-9]{2,8})*(,|$))*$'::text))),
    CONSTRAINT companion_models_license_spdx_check CHECK ((license_spdx ~ '^[A-Za-z0-9.+-]{1,60}$'::text)),
    CONSTRAINT companion_models_license_url_check CHECK (((license_url ~ '^https://'::text) AND (length(license_url) <= 500))),
    CONSTRAINT companion_models_min_ram_mb_check CHECK (((min_ram_mb >= 512) AND (min_ram_mb <= 65536))),
    CONSTRAINT companion_models_model_card_url_check CHECK (((model_card_url ~ '^https://'::text) AND (length(model_card_url) <= 500))),
    CONSTRAINT companion_models_parameter_count_check CHECK (((parameter_count >= 1000000) AND (parameter_count <= '10000000000000'::bigint))),
    CONSTRAINT companion_models_provider_check CHECK (((length(provider) >= 1) AND (length(provider) <= 120))),
    CONSTRAINT companion_models_quantization_check CHECK ((quantization ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,29}$'::text)),
    CONSTRAINT companion_models_sha256_check CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT companion_models_size_bytes_check CHECK (((size_bytes >= 1) AND (size_bytes <= '20000000000'::bigint))),
    CONSTRAINT companion_models_source_url_check CHECK (((source_url ~ '^https://'::text) AND (length(source_url) <= 1000))),
    CONSTRAINT companion_models_state_check CHECK ((state = ANY (ARRAY['pending'::text, 'fetching'::text, 'ready'::text, 'failed'::text]))),
    CONSTRAINT companion_models_summary_de_check CHECK (((length(summary_de) >= 1) AND (length(summary_de) <= 400))),
    CONSTRAINT companion_models_summary_en_check CHECK (((length(summary_en) >= 1) AND (length(summary_en) <= 400))),
    CONSTRAINT companion_models_version_check CHECK ((version ~ '^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$'::text))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.companion_models
    ADD CONSTRAINT companion_models_pkey PRIMARY KEY (id)$ddl$;
    
    
    
    
    
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'companion_catalog_keys') and to_regclass('platform.companion_catalog_keys') is null then
    execute $ddl$CREATE TABLE platform.companion_catalog_keys (
    kid text NOT NULL,
    private_key bytea NOT NULL,
    public_jwk jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    retired_at timestamp with time zone,
    CONSTRAINT companion_catalog_keys_kid_check CHECK ((kid ~ '^[A-Za-z0-9_-]{8,64}$'::text)),
    CONSTRAINT companion_catalog_keys_public_jwk_check CHECK ((jsonb_typeof(public_jwk) = 'object'::text))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.companion_catalog_keys
    ADD CONSTRAINT companion_catalog_keys_pkey PRIMARY KEY (kid)$ddl$;
    execute $ddl$CREATE UNIQUE INDEX companion_catalog_keys_one_active ON platform.companion_catalog_keys USING btree ((true)) WHERE (retired_at IS NULL)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'companion_catalog_state') and to_regclass('platform.companion_catalog_state') is null then
    execute $ddl$CREATE TABLE platform.companion_catalog_state (
    id boolean DEFAULT true NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    CONSTRAINT companion_catalog_state_id_check CHECK (id)
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.companion_catalog_state
    ADD CONSTRAINT companion_catalog_state_pkey PRIMARY KEY (id)$ddl$;
    INSERT INTO platform.companion_catalog_state (id, version) VALUES (true, 1795431941) ON CONFLICT DO NOTHING;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'companion_policy_profiles') and to_regclass('platform.companion_policy_profiles') is null then
    execute $ddl$CREATE TABLE platform.companion_policy_profiles (
    audience text NOT NULL,
    profile_id text NOT NULL,
    version integer NOT NULL,
    document jsonb NOT NULL,
    legal_basis_ref text NOT NULL,
    valid_from date NOT NULL,
    published_at timestamp with time zone,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT companion_policy_profiles_audience_check CHECK ((audience = ANY (ARRAY['adult'::text, 'org-adult'::text, 'org-minor'::text, 'school'::text]))),
    CONSTRAINT companion_policy_profiles_document_check CHECK ((jsonb_typeof(document) = 'object'::text)),
    CONSTRAINT companion_policy_profiles_legal_basis_ref_check CHECK (((length(legal_basis_ref) >= 1) AND (length(legal_basis_ref) <= 300))),
    CONSTRAINT companion_policy_profiles_profile_id_check CHECK ((profile_id ~ '^[a-z0-9][a-z0-9._-]{0,63}$'::text)),
    CONSTRAINT companion_policy_profiles_version_check CHECK ((version >= 1))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.companion_policy_profiles
    ADD CONSTRAINT companion_policy_profiles_pkey PRIMARY KEY (audience)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'companion_model_cleanup') and to_regclass('platform.companion_model_cleanup') is null then
    execute $ddl$CREATE TABLE platform.companion_model_cleanup (
    object_key text NOT NULL,
    queued_at timestamp with time zone DEFAULT now() NOT NULL
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.companion_model_cleanup
    ADD CONSTRAINT companion_model_cleanup_pkey PRIMARY KEY (object_key)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'commons_trust_list') and to_regclass('platform.commons_trust_list') is null then
    execute $ddl$CREATE TABLE platform.commons_trust_list (
    host text NOT NULL,
    trust text NOT NULL,
    license text,
    group_name text,
    note text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    fields text[],
    kind text,
    refresh_days integer,
    languages text[],
    CONSTRAINT commons_trust_list_group_name_check CHECK (((group_name IS NULL) OR ((length(group_name) >= 1) AND (length(group_name) <= 200)))),
    CONSTRAINT commons_trust_list_host_check CHECK ((host ~ '^\.?[a-z0-9-]+(\.[a-z0-9-]+)+$'::text)),
    CONSTRAINT commons_trust_list_kind_check CHECK ((kind = ANY (ARRAY['law'::text, 'standard'::text, 'authority'::text, 'vendor'::text, 'textbook'::text, 'reference'::text, 'article'::text, 'blog'::text]))),
    CONSTRAINT commons_trust_list_license_check CHECK ((license = ANY (ARRAY['public_domain'::text, 'official_work'::text, 'cc0'::text, 'cc_by'::text, 'cc_by_sa'::text, 'open_docs'::text, 'copyrighted'::text]))),
    CONSTRAINT commons_trust_list_note_check CHECK (((note IS NULL) OR (length(note) <= 500))),
    CONSTRAINT commons_trust_list_refresh_days_check CHECK (((refresh_days >= 1) AND (refresh_days <= 365))),
    CONSTRAINT commons_trust_list_trust_check CHECK ((trust = ANY (ARRAY['official'::text, 'expert'::text, 'general'::text, 'low'::text])))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.commons_trust_list
    ADD CONSTRAINT commons_trust_list_pkey PRIMARY KEY (host)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'commons_api_sources') and to_regclass('platform.commons_api_sources') is null then
    execute $ddl$CREATE TABLE platform.commons_api_sources (
    kind text NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    api_key bytea,
    contact text,
    settings jsonb DEFAULT '{}'::jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.commons_api_sources
    ADD CONSTRAINT commons_api_sources_pkey PRIMARY KEY (kind)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'search_connections') and to_regclass('platform.search_connections') is null then
    execute $ddl$CREATE TABLE platform.search_connections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid,
    vendor text NOT NULL,
    name text NOT NULL,
    api_key text NOT NULL,
    key_hint text,
    "position" smallint DEFAULT 0 NOT NULL,
    price_per_1000 numeric(10,4),
    monthly_budget_eur numeric(10,2),
    checked_at timestamp with time zone,
    check_error text,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT search_connections_monthly_budget_eur_check CHECK (((monthly_budget_eur IS NULL) OR (monthly_budget_eur >= (0)::numeric))),
    CONSTRAINT search_connections_name_check CHECK (((length(name) >= 1) AND (length(name) <= 80))),
    CONSTRAINT search_connections_price_per_1000_check CHECK (((price_per_1000 IS NULL) OR (price_per_1000 >= (0)::numeric))),
    CONSTRAINT search_connections_vendor_check CHECK ((vendor = ANY (ARRAY['mojeek'::text, 'brave'::text])))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.search_connections
    ADD CONSTRAINT search_connections_pkey PRIMARY KEY (id)$ddl$;
    execute $ddl$CREATE INDEX search_connections_scope_idx ON platform.search_connections USING btree (COALESCE(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), "position")$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'course_features') and to_regclass('platform.course_features') is null then
    execute $ddl$CREATE TABLE platform.course_features (
    key text NOT NULL,
    prices jsonb NOT NULL,
    audience text[] DEFAULT '{pro,free}'::text[] NOT NULL,
    published boolean DEFAULT false NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT course_features_audience_check CHECK ((audience <@ '{pro,free}'::text[])),
    CONSTRAINT course_features_key_check CHECK ((key = ANY (ARRAY['read_aloud'::text, 'audio_narrated'::text, 'audio_dialog'::text]))),
    CONSTRAINT course_features_prices_check CHECK ((jsonb_typeof(prices) = 'object'::text))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.course_features
    ADD CONSTRAINT course_features_pkey PRIMARY KEY (key)$ddl$;
    INSERT INTO platform.course_features (key, prices, audience, published, "position", updated_at) VALUES ('read_aloud', '{"long":{"cents":0,"points":0},"short":{"cents":0,"points":0},"medium":{"cents":0,"points":0}}', '{}', false, 1, now()) ON CONFLICT DO NOTHING;
    INSERT INTO platform.course_features (key, prices, audience, published, "position", updated_at) VALUES ('audio_narrated', '{"long":{"cents":0,"points":0},"short":{"cents":0,"points":0},"medium":{"cents":0,"points":0}}', '{}', false, 2, now()) ON CONFLICT DO NOTHING;
    INSERT INTO platform.course_features (key, prices, audience, published, "position", updated_at) VALUES ('audio_dialog', '{"long":{"cents":0,"points":0},"short":{"cents":0,"points":0},"medium":{"cents":0,"points":0}}', '{}', false, 3, now()) ON CONFLICT DO NOTHING;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'search_usage') and to_regclass('platform.search_usage') is null then
    execute $ddl$CREATE TABLE platform.search_usage (
    id bigint NOT NULL,
    connection_id uuid,
    queries integer DEFAULT 1 NOT NULL,
    cost_eur numeric(12,6),
    created_at timestamp with time zone DEFAULT now() NOT NULL
)$ddl$;
    execute $ddl$ALTER TABLE platform.search_usage ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME platform.search_usage_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.search_usage
    ADD CONSTRAINT search_usage_pkey PRIMARY KEY (id)$ddl$;
    execute $ddl$CREATE INDEX search_usage_connection_month_idx ON platform.search_usage USING btree (connection_id, created_at)$ddl$;
  end if;
  if to_regclass('platform.platform_proxy_uses') is not null and to_regclass('platform.platform_proxies') is not null
     and not exists (select from pg_constraint where conname = 'platform_proxy_uses_proxy_id_fkey' and conrelid = to_regclass('platform.platform_proxy_uses')) then
    execute $ddl$ALTER TABLE ONLY platform.platform_proxy_uses
    ADD CONSTRAINT platform_proxy_uses_proxy_id_fkey FOREIGN KEY (proxy_id) REFERENCES platform.platform_proxies(id) ON DELETE SET NULL$ddl$;
  end if;
  if to_regclass('platform.search_usage') is not null and to_regclass('platform.search_connections') is not null
     and not exists (select from pg_constraint where conname = 'search_usage_connection_id_fkey' and conrelid = to_regclass('platform.search_usage')) then
    execute $ddl$ALTER TABLE ONLY platform.search_usage
    ADD CONSTRAINT search_usage_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES platform.search_connections(id) ON DELETE SET NULL$ddl$;
  end if;
  if to_regclass('platform.companion_models') is not null and not exists (select from pg_trigger where tgname = 'companion_models_changed' and tgrelid = to_regclass('platform.companion_models')) then
    CREATE TRIGGER companion_models_changed BEFORE INSERT OR DELETE OR UPDATE ON platform.companion_models FOR EACH ROW EXECUTE FUNCTION platform.companion_models_changed();
  end if;
end $$;
