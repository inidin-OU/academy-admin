-- deploy: expand (the console's own schema `platform`; the portal's ADR 0449)
create or replace function platform.platform_jobs_notify() returns trigger language plpgsql set search_path = pg_catalog as $$
begin
  perform pg_notify('platform_jobs', new.id::text);
  return new;
end $$;
create or replace function platform.lab_nodes_drop_dispatch_cert() returns trigger language plpgsql set search_path = pg_catalog as $$
begin
  if new.status = 'removed' then
    new.dispatch_cert := null;
  end if;
  return new;
end $$;
revoke all on function platform.platform_jobs_notify(), platform.lab_nodes_drop_dispatch_cert() from public;

do $$ begin
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'pricing_plans') and to_regclass('platform.pricing_plans') is null then
    execute $ddl$CREATE TABLE platform.pricing_plans (
    key text NOT NULL,
    "position" integer NOT NULL,
    monthly_cents integer NOT NULL,
    yearly_cents integer,
    currency text DEFAULT 'eur'::text NOT NULL,
    learners integer NOT NULL,
    extra_learners_cents integer,
    support_minutes integer DEFAULT 0 NOT NULL,
    base_share_cents integer DEFAULT 0 NOT NULL,
    quotas jsonb DEFAULT '{}'::jsonb NOT NULL,
    published boolean DEFAULT false NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    features text[] DEFAULT '{}'::text[] NOT NULL,
    CONSTRAINT pricing_plans_base_share_cents_check CHECK ((base_share_cents >= 0)),
    CONSTRAINT pricing_plans_currency_check CHECK ((currency = 'eur'::text)),
    CONSTRAINT pricing_plans_extra_learners_cents_check CHECK ((extra_learners_cents >= 0)),
    CONSTRAINT pricing_plans_features_check CHECK ((features <@ ARRAY['own_mascot'::text])),
    CONSTRAINT pricing_plans_key_check CHECK ((key = ANY (ARRAY['free'::text, 'pro'::text, 'business'::text, 'enterprise'::text]))),
    CONSTRAINT pricing_plans_learners_check CHECK ((learners >= 0)),
    CONSTRAINT pricing_plans_monthly_cents_check CHECK ((monthly_cents >= 0)),
    CONSTRAINT pricing_plans_support_minutes_check CHECK ((support_minutes >= 0)),
    CONSTRAINT pricing_plans_yearly_cents_check CHECK ((yearly_cents >= 0))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.pricing_plans
    ADD CONSTRAINT pricing_plans_pkey PRIMARY KEY (key)$ddl$;
    insert into platform.pricing_plans (key, "position", monthly_cents, yearly_cents, currency, learners, extra_learners_cents, support_minutes, base_share_cents, quotas, published, updated_by, updated_at, features) VALUES ('free', 1, 0, NULL, 'eur', 0, NULL, 0, 0, '{"mediaGb":0,"labPlaces":0,"liveHours":0,"deliveryGb":0,"factoryRuns":0,"knowledgeMb":0,"labStorageGb":0,"liveRoomSize":0,"creativeRooms":0,"knowledgePages":0,"knowledgeSources":0,"knowledgeDocuments":0}', false, NULL, now(), '{}');
    insert into platform.pricing_plans (key, "position", monthly_cents, yearly_cents, currency, learners, extra_learners_cents, support_minutes, base_share_cents, quotas, published, updated_by, updated_at, features) VALUES ('pro', 2, 0, 0, 'eur', 0, 0, 0, 0, '{"mediaGb":0,"labPlaces":0,"liveHours":0,"deliveryGb":0,"factoryRuns":0,"knowledgeMb":0,"labStorageGb":0,"liveRoomSize":0,"creativeRooms":0,"knowledgePages":0,"knowledgeSources":0,"knowledgeDocuments":0}', false, NULL, now(), '{}');
    insert into platform.pricing_plans (key, "position", monthly_cents, yearly_cents, currency, learners, extra_learners_cents, support_minutes, base_share_cents, quotas, published, updated_by, updated_at, features) VALUES ('business', 3, 0, 0, 'eur', 0, 0, 0, 0, '{"mediaGb":0,"labPlaces":0,"liveHours":0,"deliveryGb":0,"factoryRuns":0,"knowledgeMb":0,"labStorageGb":0,"liveRoomSize":0,"creativeRooms":0,"knowledgePages":0,"knowledgeSources":0,"knowledgeDocuments":0}', false, NULL, now(), '{}');
    insert into platform.pricing_plans (key, "position", monthly_cents, yearly_cents, currency, learners, extra_learners_cents, support_minutes, base_share_cents, quotas, published, updated_by, updated_at, features) VALUES ('enterprise', 4, 0, 0, 'eur', 0, 0, 0, 0, '{"mediaGb":0,"labPlaces":0,"liveHours":0,"deliveryGb":0,"factoryRuns":0,"knowledgeMb":0,"labStorageGb":0,"liveRoomSize":0,"creativeRooms":0,"knowledgePages":0,"knowledgeSources":0,"knowledgeDocuments":0}', false, NULL, now(), '{}');
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'pricing_costs') and to_regclass('platform.pricing_costs') is null then
    execute $ddl$CREATE TABLE platform.pricing_costs (
    id boolean DEFAULT true NOT NULL,
    costs jsonb NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pricing_costs_id_check CHECK (id)
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.pricing_costs
    ADD CONSTRAINT pricing_costs_pkey PRIMARY KEY (id)$ddl$;
    insert into platform.pricing_costs (id, costs, updated_by, updated_at) VALUES (true, '{"buffer":0,"serverBase":0,"vatPercent":0,"livePerHour":0,"paymentFixed":0,"storagePerGb":0,"targetMargin":0,"deliveryPerGb":0,"paymentPercent":0,"supportPerHour":0,"knowledgePerPage":0,"aiInputPerMillion":0,"aiOutputPerMillion":0,"requestInputTokens":0,"charsPerTranslation":0,"requestOutputTokens":0,"deeplPerMillionChars":0,"learnerRequestsHeavy":0,"proSupportPerLearner":0,"proFeaturesPerLearner":0,"translationsPerLearner":0,"companionRequestsPerLearner":0,"languageAdaptPerMillionChars":0,"translationCheckPerMillionChars":0}', NULL, now());
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'premium_settings') and to_regclass('platform.premium_settings') is null then
    execute $ddl$CREATE TABLE platform.premium_settings (
    id boolean DEFAULT true NOT NULL,
    month_cents integer NOT NULL,
    year_cents integer,
    currency text DEFAULT 'eur'::text NOT NULL,
    trial_days integer DEFAULT 0 NOT NULL,
    terms_url text,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    ai_daily_requests integer DEFAULT 0 NOT NULL,
    ai_daily_budget_eur numeric(10,2) DEFAULT 0 NOT NULL,
    voice_minutes_free integer DEFAULT 0 NOT NULL,
    voice_minutes_pro integer DEFAULT 0 NOT NULL,
    course_prices jsonb DEFAULT '{"long":{"cents":0,"points":0},"short":{"cents":0,"points":0},"medium":{"cents":0,"points":0}}'::jsonb NOT NULL,
    course_points_month integer DEFAULT 0 NOT NULL,
    course_discount_percent integer DEFAULT 0 NOT NULL,
    CONSTRAINT premium_settings_ai_daily_budget_eur_check CHECK ((ai_daily_budget_eur >= (0)::numeric)),
    CONSTRAINT premium_settings_ai_daily_requests_check CHECK (((ai_daily_requests >= 0) AND (ai_daily_requests <= 10000))),
    CONSTRAINT premium_settings_course_discount_percent_check CHECK (((course_discount_percent >= 0) AND (course_discount_percent <= 90))),
    CONSTRAINT premium_settings_course_points_month_check CHECK (((course_points_month >= 0) AND (course_points_month <= 1000))),
    CONSTRAINT premium_settings_currency_check CHECK ((currency = 'eur'::text)),
    CONSTRAINT premium_settings_id_check CHECK (id),
    CONSTRAINT premium_settings_month_cents_check CHECK (((month_cents >= 0) AND (month_cents <= 100000))),
    CONSTRAINT premium_settings_terms_url_check CHECK ((terms_url ~ '^https://'::text)),
    CONSTRAINT premium_settings_trial_days_check CHECK (((trial_days >= 0) AND (trial_days <= 60))),
    CONSTRAINT premium_settings_voice_minutes_free_check CHECK (((voice_minutes_free >= 0) AND (voice_minutes_free <= 600))),
    CONSTRAINT premium_settings_voice_minutes_pro_check CHECK (((voice_minutes_pro >= 0) AND (voice_minutes_pro <= 600))),
    CONSTRAINT premium_settings_year_cents_check CHECK (((year_cents >= 0) AND (year_cents <= 1000000)))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.premium_settings
    ADD CONSTRAINT premium_settings_pkey PRIMARY KEY (id)$ddl$;
    insert into platform.premium_settings (id, month_cents, year_cents, currency, trial_days, terms_url, updated_by, updated_at, ai_daily_requests, ai_daily_budget_eur, voice_minutes_free, voice_minutes_pro, course_prices, course_points_month, course_discount_percent) VALUES (true, 0, 0, 'eur', 0, NULL, NULL, now(), 0, 0, 0, 0, '{"long":{"cents":0,"points":0},"short":{"cents":0,"points":0},"medium":{"cents":0,"points":0}}', 0, 0);
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_settings') and to_regclass('platform.platform_settings') is null then
    execute $ddl$CREATE TABLE platform.platform_settings (
    key text NOT NULL,
    value jsonb NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_settings
    ADD CONSTRAINT platform_settings_pkey PRIMARY KEY (key)$ddl$;
    insert into platform.platform_settings (key, value) values
      ('betaMode', 'false'),
      ('courseCostCaps', '{"blockEur":0,"proHardEur":0,"proSoftEur":0}');
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_operator') and to_regclass('platform.platform_operator') is null then
    execute $ddl$CREATE TABLE platform.platform_operator (
    id boolean DEFAULT true NOT NULL,
    operation_mode text DEFAULT 'single'::text NOT NULL,
    product_name text DEFAULT 'Academy'::text NOT NULL,
    description text,
    company_name text,
    address text,
    registration_number text,
    vat_number text,
    representative text,
    email text,
    phone text,
    privacy_contact text,
    dpo text,
    website_url text,
    website_label text,
    governing_law text,
    courts text,
    bot_info_url text,
    source_code_url text,
    logo bytea,
    logo_type text,
    logo_width integer,
    logo_height integer,
    logo_alt text,
    dpa_sub_processors jsonb,
    dpa_other_recipients jsonb,
    dpa_measures jsonb,
    dpa_revision text,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    time_zone text DEFAULT 'UTC'::text NOT NULL,
    deploy_gate boolean DEFAULT false NOT NULL,
    dsa_contact_email text,
    dpa_revision_changes jsonb,
    CONSTRAINT platform_operator_address_check CHECK ((length(address) <= 500)),
    CONSTRAINT platform_operator_bot_info_url_check CHECK ((bot_info_url ~ '^https?://'::text)),
    CONSTRAINT platform_operator_company_name_check CHECK ((length(company_name) <= 200)),
    CONSTRAINT platform_operator_courts_check CHECK ((length(courts) <= 200)),
    CONSTRAINT platform_operator_description_check CHECK ((length(description) <= 300)),
    CONSTRAINT platform_operator_dpa_measures_check CHECK (((dpa_measures IS NULL) OR (jsonb_typeof(dpa_measures) = 'object'::text))),
    CONSTRAINT platform_operator_dpa_other_recipients_check CHECK (((dpa_other_recipients IS NULL) OR (jsonb_typeof(dpa_other_recipients) = 'array'::text))),
    CONSTRAINT platform_operator_dpa_revision_changes_check CHECK (((dpa_revision_changes IS NULL) OR (jsonb_typeof(dpa_revision_changes) = 'object'::text))),
    CONSTRAINT platform_operator_dpa_revision_check CHECK ((dpa_revision ~ '^[0-9a-z-]{1,20}$'::text)),
    CONSTRAINT platform_operator_dpa_sub_processors_check CHECK (((dpa_sub_processors IS NULL) OR (jsonb_typeof(dpa_sub_processors) = 'array'::text))),
    CONSTRAINT platform_operator_dpo_check CHECK ((length(dpo) <= 300)),
    CONSTRAINT platform_operator_dsa_contact_email_check CHECK (((length(dsa_contact_email) <= 200) AND (dsa_contact_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'::text))),
    CONSTRAINT platform_operator_email_check CHECK ((length(email) <= 200)),
    CONSTRAINT platform_operator_governing_law_check CHECK ((length(governing_law) <= 120)),
    CONSTRAINT platform_operator_id_check CHECK (id),
    CONSTRAINT platform_operator_logo_alt_check CHECK ((length(logo_alt) <= 200)),
    CONSTRAINT platform_operator_logo_check CHECK ((octet_length(logo) <= 1048576)),
    CONSTRAINT platform_operator_logo_height_check CHECK (((logo_height >= 1) AND (logo_height <= 4000))),
    CONSTRAINT platform_operator_logo_type_check CHECK ((logo_type = ANY (ARRAY['image/png'::text, 'image/jpeg'::text, 'image/webp'::text, 'image/svg+xml'::text]))),
    CONSTRAINT platform_operator_logo_width_check CHECK (((logo_width >= 1) AND (logo_width <= 4000))),
    CONSTRAINT platform_operator_operation_mode_check CHECK ((operation_mode = ANY (ARRAY['saas'::text, 'single'::text]))),
    CONSTRAINT platform_operator_phone_check CHECK ((length(phone) <= 80)),
    CONSTRAINT platform_operator_privacy_contact_check CHECK ((length(privacy_contact) <= 300)),
    CONSTRAINT platform_operator_product_name_check CHECK (((length(product_name) >= 1) AND (length(product_name) <= 80))),
    CONSTRAINT platform_operator_registration_number_check CHECK ((length(registration_number) <= 80)),
    CONSTRAINT platform_operator_representative_check CHECK ((length(representative) <= 200)),
    CONSTRAINT platform_operator_source_code_url_check CHECK ((source_code_url ~ '^https?://'::text)),
    CONSTRAINT platform_operator_time_zone_check CHECK ((time_zone ~ '^[A-Za-z]+(/[A-Za-z0-9_+-]+){0,2}$'::text)),
    CONSTRAINT platform_operator_vat_number_check CHECK ((length(vat_number) <= 80)),
    CONSTRAINT platform_operator_website_label_check CHECK ((length(website_label) <= 120)),
    CONSTRAINT platform_operator_website_url_check CHECK ((website_url ~ '^https?://'::text))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_operator
    ADD CONSTRAINT platform_operator_pkey PRIMARY KEY (id)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_legal_texts') and to_regclass('platform.platform_legal_texts') is null then
    execute $ddl$CREATE TABLE platform.platform_legal_texts (
    key text NOT NULL,
    language text NOT NULL,
    title text,
    stand text,
    blocks jsonb,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    markdown text,
    html text,
    translated_from text,
    CONSTRAINT platform_legal_texts_blocks_check CHECK ((jsonb_typeof(blocks) = 'array'::text)),
    CONSTRAINT platform_legal_texts_html_check CHECK ((length(html) <= 2000000)),
    CONSTRAINT platform_legal_texts_key_check CHECK ((key = ANY (ARRAY['imprint'::text, 'terms'::text, 'sales'::text, 'privacy'::text, 'withdrawal'::text, 'cookies'::text, 'acceptableUse'::text, 'disclaimer'::text]))),
    CONSTRAINT platform_legal_texts_language_check CHECK ((language ~ '^[a-z]{2}$'::text)),
    CONSTRAINT platform_legal_texts_markdown_check CHECK ((length(markdown) <= 500000)),
    CONSTRAINT platform_legal_texts_stand_check CHECK ((length(stand) <= 120)),
    CONSTRAINT platform_legal_texts_title_check CHECK ((length(title) <= 200)),
    CONSTRAINT platform_legal_texts_translated_from_check CHECK ((translated_from ~ '^[a-z]{2}$'::text))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_legal_texts
    ADD CONSTRAINT platform_legal_texts_pkey PRIMARY KEY (key, language)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'legal_documents') and to_regclass('platform.legal_documents') is null then
    execute $ddl$CREATE TABLE platform.legal_documents (
    key text NOT NULL,
    termly_id uuid,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    checked_at timestamp with time zone,
    check_error text,
    source text DEFAULT 'termly'::text NOT NULL,
    sync boolean DEFAULT true NOT NULL,
    default_language text DEFAULT 'en'::text NOT NULL,
    CONSTRAINT legal_documents_check_error_check CHECK ((length(check_error) <= 500)),
    CONSTRAINT legal_documents_default_language_check CHECK ((default_language ~ '^[a-z]{2}$'::text)),
    CONSTRAINT legal_documents_key_check CHECK ((key = ANY (ARRAY['imprint'::text, 'terms'::text, 'sales'::text, 'privacy'::text, 'withdrawal'::text, 'cookies'::text, 'acceptableUse'::text, 'disclaimer'::text]))),
    CONSTRAINT legal_documents_source_check CHECK ((source = ANY (ARRAY['termly'::text, 'own'::text]))),
    CONSTRAINT legal_documents_termly_has_id CHECK (((source <> 'termly'::text) OR (termly_id IS NOT NULL)))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.legal_documents
    ADD CONSTRAINT legal_documents_pkey PRIMARY KEY (key)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'legal_document_texts') and to_regclass('platform.legal_document_texts') is null then
    execute $ddl$CREATE TABLE platform.legal_document_texts (
    id bigint NOT NULL,
    termly_id uuid NOT NULL,
    locale text NOT NULL,
    locales text[] DEFAULT '{}'::text[] NOT NULL,
    name text NOT NULL,
    document_version integer,
    released_at timestamp with time zone,
    html text NOT NULL,
    content_hash text NOT NULL,
    fetched_at timestamp with time zone DEFAULT now() NOT NULL,
    checked_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT legal_document_texts_content_hash_check CHECK ((content_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT legal_document_texts_html_check CHECK (((length(html) >= 1) AND (length(html) <= 2000000))),
    CONSTRAINT legal_document_texts_locale_check CHECK ((locale ~ '^[a-z]{2}(-[a-z]{2})?$'::text)),
    CONSTRAINT legal_document_texts_name_check CHECK (((length(name) >= 1) AND (length(name) <= 300)))
)$ddl$;
    execute $ddl$ALTER TABLE platform.legal_document_texts ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME platform.legal_document_texts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.legal_document_texts
    ADD CONSTRAINT legal_document_texts_pkey PRIMARY KEY (id)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.legal_document_texts
    ADD CONSTRAINT legal_document_texts_termly_id_content_hash_key UNIQUE (termly_id, content_hash)$ddl$;
    execute $ddl$CREATE INDEX legal_document_texts_newest ON platform.legal_document_texts USING btree (termly_id, checked_at DESC)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_providers') and to_regclass('platform.platform_providers') is null then
    execute $ddl$CREATE TABLE platform.platform_providers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    name text NOT NULL,
    legal_name text NOT NULL,
    address text,
    country text,
    area text NOT NULL,
    purpose jsonb DEFAULT '{}'::jsonb NOT NULL,
    transfer text DEFAULT 'eea'::text NOT NULL,
    retention_days integer,
    no_training boolean DEFAULT false NOT NULL,
    privacy_url text,
    in_privacy boolean DEFAULT true NOT NULL,
    active boolean DEFAULT true NOT NULL,
    dpa_sub_processor boolean DEFAULT false NOT NULL,
    dpa_service text,
    dpa_location text,
    dpa_when text,
    dpa_since date,
    note text,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT platform_providers_address_check CHECK ((length(address) <= 300)),
    CONSTRAINT platform_providers_area_check CHECK ((area = ANY (ARRAY['hosting'::text, 'email'::text, 'lab'::text, 'ai_language'::text, 'speech'::text, 'avatar'::text, 'ai_pictures'::text, 'stock_pictures'::text, 'translation'::text, 'videos'::text, 'payments'::text, 'website_assistant'::text, 'statistics'::text, 'sign_in'::text, 'other'::text]))),
    CONSTRAINT platform_providers_check CHECK (((NOT dpa_sub_processor) OR ((dpa_service IS NOT NULL) AND (dpa_location IS NOT NULL)))),
    CONSTRAINT platform_providers_country_check CHECK ((country ~ '^[A-Z]{2}$'::text)),
    CONSTRAINT platform_providers_dpa_location_check CHECK ((length(dpa_location) <= 300)),
    CONSTRAINT platform_providers_dpa_service_check CHECK ((length(dpa_service) <= 300)),
    CONSTRAINT platform_providers_dpa_when_check CHECK ((length(dpa_when) <= 300)),
    CONSTRAINT platform_providers_legal_name_check CHECK (((length(legal_name) >= 1) AND (length(legal_name) <= 200))),
    CONSTRAINT platform_providers_name_check CHECK (((length(name) >= 1) AND (length(name) <= 120))),
    CONSTRAINT platform_providers_note_check CHECK ((length(note) <= 1000)),
    CONSTRAINT platform_providers_privacy_url_check CHECK (((privacy_url ~ '^https://'::text) AND (length(privacy_url) <= 500))),
    CONSTRAINT platform_providers_purpose_check CHECK ((jsonb_typeof(purpose) = 'object'::text)),
    CONSTRAINT platform_providers_retention_days_check CHECK ((retention_days >= 0)),
    CONSTRAINT platform_providers_transfer_check CHECK ((transfer = ANY (ARRAY['eea'::text, 'adequacy'::text, 'dpf'::text, 'scc'::text, 'dpf_scc'::text])))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_providers
    ADD CONSTRAINT platform_providers_pkey PRIMARY KEY (id)$ddl$;
    execute $ddl$CREATE INDEX platform_providers_area_idx ON platform.platform_providers USING btree (area, "position")$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_mail_relay') and to_regclass('platform.platform_mail_relay') is null then
    execute $ddl$CREATE TABLE platform.platform_mail_relay (
    id boolean DEFAULT true NOT NULL,
    host text NOT NULL,
    port integer NOT NULL,
    username text NOT NULL,
    password bytea NOT NULL,
    from_address text NOT NULL,
    from_name text NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    applied_at timestamp with time zone,
    apply_error text,
    CONSTRAINT platform_mail_relay_id_check CHECK (id),
    CONSTRAINT platform_mail_relay_port_check CHECK (((port >= 1) AND (port <= 65535)))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_mail_relay
    ADD CONSTRAINT platform_mail_relay_pkey PRIMARY KEY (id)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_content_credentials_settings') and to_regclass('platform.platform_content_credentials_settings') is null then
    execute $ddl$CREATE TABLE platform.platform_content_credentials_settings (
    id boolean DEFAULT true NOT NULL,
    mode text DEFAULT 'test'::text NOT NULL,
    key_source text DEFAULT 'server'::text NOT NULL,
    okms_endpoint text,
    okms_id text,
    okms_key_id text,
    okms_client_cert text,
    okms_client_key bytea,
    cert_chain text,
    cert_is_test boolean DEFAULT false NOT NULL,
    tsa_url text,
    tsa_header bytea,
    compress boolean DEFAULT true NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    csr_requested_at timestamp with time zone,
    csr_subject jsonb,
    csr_pem text,
    csr_made_at timestamp with time zone,
    csr_error text,
    test_chain_requested_at timestamp with time zone,
    test_chain_error text,
    loaded_for timestamp with time zone,
    loaded_at timestamp with time zone,
    load_error text,
    key_protection text,
    cert_subject text,
    cert_issuer text,
    cert_not_after timestamp with time zone,
    time_stamps_missed integer DEFAULT 0 NOT NULL,
    status_at timestamp with time zone,
    samples_requested_at timestamp with time zone,
    samples_made_at timestamp with time zone,
    samples_error text,
    ingest_signed boolean DEFAULT false NOT NULL,
    CONSTRAINT platform_content_credentials_settings_check CHECK (((key_source = 'okms'::text) = ((okms_endpoint IS NOT NULL) AND (okms_id IS NOT NULL) AND (okms_key_id IS NOT NULL) AND (okms_client_cert IS NOT NULL) AND (okms_client_key IS NOT NULL)))),
    CONSTRAINT platform_content_credentials_settings_id_check CHECK (id),
    CONSTRAINT platform_content_credentials_settings_key_source_check CHECK ((key_source = ANY (ARRAY['server'::text, 'okms'::text]))),
    CONSTRAINT platform_content_credentials_settings_mode_check CHECK ((mode = ANY (ARRAY['test'::text, 'production'::text, 'off'::text])))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_content_credentials_settings
    ADD CONSTRAINT platform_content_credentials_settings_pkey PRIMARY KEY (id)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'beta_codes') and to_regclass('platform.beta_codes') is null then
    execute $ddl$CREATE TABLE platform.beta_codes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text NOT NULL,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    used_at timestamp with time zone,
    used_for text,
    account_id uuid,
    tenant_id uuid,
    plan text DEFAULT 'enterprise'::text NOT NULL,
    plan_until date,
    valid_until timestamp with time zone DEFAULT (now() + '30 days'::interval) NOT NULL,
    CONSTRAINT beta_codes_check CHECK (((used_at IS NULL) = (used_for IS NULL))),
    CONSTRAINT beta_codes_code_check CHECK ((code ~ '^[2-9A-HJKMNP-TV-Z]{12}$'::text)),
    CONSTRAINT beta_codes_note_check CHECK ((length(note) <= 200)),
    CONSTRAINT beta_codes_used_for_check CHECK ((used_for = ANY (ARRAY['student'::text, 'organisation'::text])))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.beta_codes
    ADD CONSTRAINT beta_codes_code_key UNIQUE (code)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.beta_codes
    ADD CONSTRAINT beta_codes_pkey PRIMARY KEY (id)$ddl$;
    execute $ddl$CREATE INDEX beta_codes_open_idx ON platform.beta_codes USING btree (created_at DESC) WHERE (used_at IS NULL)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'maintenance_windows') and to_regclass('platform.maintenance_windows') is null then
    execute $ddl$CREATE TABLE platform.maintenance_windows (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    planned_end_at timestamp with time zone NOT NULL,
    reason text NOT NULL,
    public_note jsonb DEFAULT '{}'::jsonb NOT NULL,
    short_notice text,
    announced_at timestamp with time zone,
    announced_by text,
    locked_at timestamp with time zone,
    locked_by text,
    testing_since timestamp with time zone,
    test_accounts uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    ended_at timestamp with time zone,
    ended_by text,
    cancelled_at timestamp with time zone,
    cancelled_by text,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    changed_at timestamp with time zone,
    CONSTRAINT maintenance_windows_check CHECK ((planned_end_at > starts_at)),
    CONSTRAINT maintenance_windows_check1 CHECK (((ended_at IS NULL) OR (locked_at IS NOT NULL) OR (announced_at IS NOT NULL))),
    CONSTRAINT maintenance_windows_check2 CHECK (((cancelled_at IS NULL) OR ((locked_at IS NULL) AND (ended_at IS NULL)))),
    CONSTRAINT maintenance_windows_check3 CHECK (((testing_since IS NULL) OR (ended_at IS NULL) OR (testing_since <= ended_at))),
    CONSTRAINT maintenance_windows_created_by_check CHECK (((length(created_by) >= 3) AND (length(created_by) <= 320))),
    CONSTRAINT maintenance_windows_public_note_check CHECK ((jsonb_typeof(public_note) = 'object'::text)),
    CONSTRAINT maintenance_windows_reason_check CHECK (((length(reason) >= 1) AND (length(reason) <= 2000))),
    CONSTRAINT maintenance_windows_short_notice_check CHECK ((length(short_notice) <= 2000)),
    CONSTRAINT maintenance_windows_test_accounts_check CHECK ((cardinality(test_accounts) <= 50))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.maintenance_windows
    ADD CONSTRAINT maintenance_windows_pkey PRIMARY KEY (id)$ddl$;
    execute $ddl$CREATE INDEX maintenance_windows_open_idx ON platform.maintenance_windows USING btree (starts_at) WHERE ((ended_at IS NULL) AND (cancelled_at IS NULL))$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'maintenance_notices') and to_regclass('platform.maintenance_notices') is null then
    execute $ddl$CREATE TABLE platform.maintenance_notices (
    window_id uuid NOT NULL,
    account_id uuid NOT NULL,
    kind text NOT NULL,
    sent_at timestamp with time zone,
    error text,
    attempts smallint DEFAULT 0 NOT NULL,
    tried_at timestamp with time zone,
    CONSTRAINT maintenance_notices_kind_check CHECK ((kind = ANY (ARRAY['announced'::text, 'changed'::text, 'cancelled'::text, 'live_affected'::text])))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.maintenance_notices
    ADD CONSTRAINT maintenance_notices_pkey PRIMARY KEY (window_id, account_id, kind)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'maintenance_backups') and to_regclass('platform.maintenance_backups') is null then
    execute $ddl$CREATE TABLE platform.maintenance_backups (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    window_id uuid NOT NULL,
    status text DEFAULT 'running'::text NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    location text,
    size_bytes bigint,
    checksum text,
    commits jsonb DEFAULT '{}'::jsonb NOT NULL,
    error text,
    restored_at timestamp with time zone,
    restore_status text,
    restore_error text,
    CONSTRAINT maintenance_backups_restore_status_check CHECK ((restore_status = ANY (ARRAY['running'::text, 'done'::text, 'failed'::text]))),
    CONSTRAINT maintenance_backups_status_check CHECK ((status = ANY (ARRAY['running'::text, 'done'::text, 'failed'::text])))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.maintenance_backups
    ADD CONSTRAINT maintenance_backups_pkey PRIMARY KEY (id)$ddl$;
    execute $ddl$CREATE INDEX maintenance_backups_window_idx ON platform.maintenance_backups USING btree (window_id, started_at DESC)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'portal_deploys') and to_regclass('platform.portal_deploys') is null then
    execute $ddl$CREATE TABLE platform.portal_deploys (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    commit text NOT NULL,
    subject text,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    status text DEFAULT 'waiting'::text NOT NULL,
    deployed_at timestamp with time zone,
    deployed_commit text,
    CONSTRAINT portal_deploys_check CHECK (((status = 'deployed'::text) = (deployed_at IS NOT NULL))),
    CONSTRAINT portal_deploys_commit_check CHECK ((commit ~ '^[0-9a-f]{40}$'::text)),
    CONSTRAINT portal_deploys_deployed_commit_check CHECK ((deployed_commit ~ '^[0-9a-f]{40}$'::text)),
    CONSTRAINT portal_deploys_status_check CHECK ((status = ANY (ARRAY['waiting'::text, 'deployed'::text]))),
    CONSTRAINT portal_deploys_subject_check CHECK ((length(subject) <= 500))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.portal_deploys
    ADD CONSTRAINT portal_deploys_pkey PRIMARY KEY (id)$ddl$;
    execute $ddl$CREATE INDEX portal_deploys_waiting_idx ON platform.portal_deploys USING btree (requested_at) WHERE (status = 'waiting'::text)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_jobs') and to_regclass('platform.platform_jobs') is null then
    execute $ddl$CREATE TABLE platform.platform_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    kind text NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    blob bytea,
    requested_by text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    result jsonb,
    error text,
    error_detail text,
    locked_until timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    started_at timestamp with time zone,
    finished_at timestamp with time zone,
    CONSTRAINT platform_jobs_blob_check CHECK ((octet_length(blob) <=
CASE
    WHEN (kind = 'kit_source_file'::text) THEN ((500 * 1024) * 1024)
    ELSE ((5 * 1024) * 1024)
END)),
    CONSTRAINT platform_jobs_check CHECK (((status = 'failed'::text) = (error IS NOT NULL))),
    CONSTRAINT platform_jobs_kind_check CHECK ((kind ~ '^[a-z][a-z_]{1,62}$'::text)),
    CONSTRAINT platform_jobs_payload_check CHECK ((jsonb_typeof(payload) = 'object'::text)),
    CONSTRAINT platform_jobs_requested_by_check CHECK (((length(requested_by) >= 3) AND (length(requested_by) <= 320))),
    CONSTRAINT platform_jobs_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'done'::text, 'failed'::text])))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_jobs
    ADD CONSTRAINT platform_jobs_pkey PRIMARY KEY (id)$ddl$;
    execute $ddl$CREATE INDEX platform_jobs_due_idx ON platform.platform_jobs USING btree (created_at) WHERE (status = ANY (ARRAY['queued'::text, 'running'::text]))$ddl$;
    execute $ddl$CREATE INDEX platform_jobs_finished_idx ON platform.platform_jobs USING btree (finished_at) WHERE (finished_at IS NOT NULL)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_audit_log') and to_regclass('platform.platform_audit_log') is null then
    execute $ddl$CREATE TABLE platform.platform_audit_log (
    seq bigint NOT NULL,
    actor_id uuid,
    action text NOT NULL,
    target text,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL,
    prev_hash text NOT NULL,
    hash text NOT NULL
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_audit_log
    ADD CONSTRAINT platform_audit_log_pkey PRIMARY KEY (seq)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'lab_nodes') and to_regclass('platform.lab_nodes') is null then
    execute $ddl$CREATE TABLE platform.lab_nodes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    tenant_id uuid,
    class text DEFAULT 'standard'::text NOT NULL,
    address text,
    token_hash text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    version text,
    languages text[] DEFAULT '{}'::text[] NOT NULL,
    capacity jsonb,
    last_seen_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    images text[] DEFAULT '{}'::text[] NOT NULL,
    tunnel_ip inet,
    wg_public_key text,
    joined_at timestamp with time zone,
    dispatch_cert text,
    CONSTRAINT lab_nodes_class_check CHECK ((class ~ '^[a-z0-9-]{1,20}$'::text)),
    CONSTRAINT lab_nodes_dispatch_cert_check CHECK (((dispatch_cert IS NULL) OR ((length(dispatch_cert) < 8192) AND (dispatch_cert ~~ '-----BEGIN CERTIFICATE-----%'::text)))),
    CONSTRAINT lab_nodes_name_check CHECK ((name ~ '^[a-z0-9][a-z0-9-]{0,39}$'::text)),
    CONSTRAINT lab_nodes_status_check CHECK ((status = ANY (ARRAY['active'::text, 'draining'::text, 'removed'::text]))),
    CONSTRAINT lab_nodes_wg_public_key_check CHECK ((wg_public_key ~ '^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$'::text))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.lab_nodes
    ADD CONSTRAINT lab_nodes_name_key UNIQUE (name)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.lab_nodes
    ADD CONSTRAINT lab_nodes_pkey PRIMARY KEY (id)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.lab_nodes
    ADD CONSTRAINT lab_nodes_token_hash_key UNIQUE (token_hash)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.lab_nodes
    ADD CONSTRAINT lab_nodes_tunnel_ip_key UNIQUE (tunnel_ip)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.lab_nodes
    ADD CONSTRAINT lab_nodes_wg_public_key_key UNIQUE (wg_public_key)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'lab_node_joins') and to_regclass('platform.lab_node_joins') is null then
    execute $ddl$CREATE TABLE platform.lab_node_joins (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    tenant_id uuid,
    class text DEFAULT 'standard'::text NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    node_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT lab_node_joins_class_check CHECK ((class ~ '^[a-z0-9-]{1,20}$'::text)),
    CONSTRAINT lab_node_joins_name_check CHECK ((name ~ '^[a-z0-9][a-z0-9-]{0,39}$'::text))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.lab_node_joins
    ADD CONSTRAINT lab_node_joins_pkey PRIMARY KEY (id)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.lab_node_joins
    ADD CONSTRAINT lab_node_joins_token_hash_key UNIQUE (token_hash)$ddl$;
    execute $ddl$CREATE UNIQUE INDEX lab_node_joins_open ON platform.lab_node_joins USING btree (name) WHERE (used_at IS NULL)$ddl$;
  end if;
  if to_regclass('platform.beta_codes') is not null and to_regclass('platform.pricing_plans') is not null
     and not exists (select from pg_constraint where conname = 'beta_codes_plan_fkey' and conrelid = to_regclass('platform.beta_codes')) then
    execute $ddl$ALTER TABLE ONLY platform.beta_codes
    ADD CONSTRAINT beta_codes_plan_fkey FOREIGN KEY (plan) REFERENCES platform.pricing_plans(key)$ddl$;
  end if;
  if to_regclass('platform.lab_node_joins') is not null and to_regclass('platform.lab_nodes') is not null
     and not exists (select from pg_constraint where conname = 'lab_node_joins_node_id_fkey' and conrelid = to_regclass('platform.lab_node_joins')) then
    execute $ddl$ALTER TABLE ONLY platform.lab_node_joins
    ADD CONSTRAINT lab_node_joins_node_id_fkey FOREIGN KEY (node_id) REFERENCES platform.lab_nodes(id) ON DELETE SET NULL$ddl$;
  end if;
  if to_regclass('platform.maintenance_backups') is not null and to_regclass('platform.maintenance_windows') is not null
     and not exists (select from pg_constraint where conname = 'maintenance_backups_window_id_fkey' and conrelid = to_regclass('platform.maintenance_backups')) then
    execute $ddl$ALTER TABLE ONLY platform.maintenance_backups
    ADD CONSTRAINT maintenance_backups_window_id_fkey FOREIGN KEY (window_id) REFERENCES platform.maintenance_windows(id)$ddl$;
  end if;
  if to_regclass('platform.maintenance_notices') is not null and to_regclass('platform.maintenance_windows') is not null
     and not exists (select from pg_constraint where conname = 'maintenance_notices_window_id_fkey' and conrelid = to_regclass('platform.maintenance_notices')) then
    execute $ddl$ALTER TABLE ONLY platform.maintenance_notices
    ADD CONSTRAINT maintenance_notices_window_id_fkey FOREIGN KEY (window_id) REFERENCES platform.maintenance_windows(id) ON DELETE CASCADE$ddl$;
  end if;
  if to_regclass('platform.platform_jobs') is not null and not exists (select from pg_trigger where tgname = 'platform_jobs_notify' and tgrelid = to_regclass('platform.platform_jobs')) then
    create trigger platform_jobs_notify after insert on platform.platform_jobs for each row execute function platform.platform_jobs_notify();
  end if;
  if to_regclass('platform.lab_nodes') is not null and not exists (select from pg_trigger where tgname = 'lab_nodes_drop_dispatch_cert' and tgrelid = to_regclass('platform.lab_nodes')) then
    create trigger lab_nodes_drop_dispatch_cert before insert or update of status, dispatch_cert on platform.lab_nodes for each row execute function platform.lab_nodes_drop_dispatch_cert();
  end if;
end $$;

