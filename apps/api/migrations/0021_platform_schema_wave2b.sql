-- deploy: expand (wave 2b of the operator's tables in the console's schema `platform`; the portal's ADR 0463)
create or replace function platform.restore_checks_evidence() returns trigger language plpgsql set search_path = pg_catalog, platform as $fn$
begin
  if tg_op = 'UPDATE' then
    new.evidence_year := old.evidence_year;
    new.evidence_seq := old.evidence_seq;
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('restore_checks_evidence'));
  new.evidence_year := extract(year from new.started_at at time zone 'UTC')::int;
  select coalesce(max(evidence_seq), 0) + 1 into new.evidence_seq from restore_checks where evidence_year = new.evidence_year;
  return new;
end $fn$;
revoke all on function platform.restore_checks_evidence() from public;

do $$ begin
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_vouchers') and to_regclass('platform.platform_vouchers') is null then
    execute $ddl$CREATE TABLE platform.platform_vouchers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text NOT NULL,
    percent_off integer,
    amount_off_cents integer,
    currency text,
    applies_to text DEFAULT 'all'::text NOT NULL,
    account_id uuid,
    tenant_id uuid,
    duration text DEFAULT 'once'::text NOT NULL,
    duration_months integer,
    valid_until timestamp with time zone,
    max_redemptions integer,
    note text DEFAULT ''::text NOT NULL,
    stripe_coupon_id text,
    stripe_key_hint text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    points integer,
    points_days integer,
    CONSTRAINT platform_vouchers_amount_off_cents_check CHECK ((amount_off_cents > 0)),
    CONSTRAINT platform_vouchers_applies_to_check CHECK ((applies_to = ANY (ARRAY['all'::text, 'premium'::text, 'organisation_plan'::text, 'course_request'::text, 'points'::text]))),
    CONSTRAINT platform_vouchers_check1 CHECK (((amount_off_cents IS NULL) = (currency IS NULL))),
    CONSTRAINT platform_vouchers_check2 CHECK (((duration = 'months'::text) = (duration_months IS NOT NULL))),
    CONSTRAINT platform_vouchers_check3 CHECK (((account_id IS NULL) OR (tenant_id IS NULL))),
    CONSTRAINT platform_vouchers_code_check CHECK ((code ~ '^[A-Z0-9-]{4,32}$'::text)),
    CONSTRAINT platform_vouchers_currency_check CHECK ((currency ~ '^[a-z]{3}$'::text)),
    CONSTRAINT platform_vouchers_discount_check CHECK (
CASE
    WHEN (applies_to = 'points'::text) THEN ((percent_off IS NULL) AND (amount_off_cents IS NULL))
    ELSE ((percent_off IS NULL) <> (amount_off_cents IS NULL))
END),
    CONSTRAINT platform_vouchers_duration_check CHECK ((duration = ANY (ARRAY['once'::text, 'months'::text]))),
    CONSTRAINT platform_vouchers_duration_months_check CHECK (((duration_months >= 1) AND (duration_months <= 36))),
    CONSTRAINT platform_vouchers_max_redemptions_check CHECK ((max_redemptions > 0)),
    CONSTRAINT platform_vouchers_note_check CHECK ((length(note) <= 200)),
    CONSTRAINT platform_vouchers_percent_off_check CHECK (((percent_off >= 1) AND (percent_off <= 100))),
    CONSTRAINT platform_vouchers_points_check CHECK (((points >= 1) AND (points <= 200))),
    CONSTRAINT platform_vouchers_points_days_check CHECK (((points_days >= 1) AND (points_days <= 365))),
    CONSTRAINT platform_vouchers_points_kind_check CHECK ((((applies_to = 'points'::text) = (points IS NOT NULL)) AND ((points IS NULL) = (points_days IS NULL))))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_vouchers
    ADD CONSTRAINT platform_vouchers_code_key UNIQUE (code)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_vouchers
    ADD CONSTRAINT platform_vouchers_pkey PRIMARY KEY (id)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'platform_voucher_redemptions') and to_regclass('platform.platform_voucher_redemptions') is null then
    execute $ddl$CREATE TABLE platform.platform_voucher_redemptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    voucher_id uuid NOT NULL,
    kind text NOT NULL,
    target_id uuid NOT NULL,
    account_id uuid,
    tenant_id uuid,
    way text NOT NULL,
    discount_cents integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT platform_voucher_redemptions_kind_check CHECK ((kind = ANY (ARRAY['premium'::text, 'organisation_plan'::text, 'course_request'::text, 'points'::text]))),
    CONSTRAINT platform_voucher_redemptions_way_check CHECK ((way = ANY (ARRAY['checkout'::text, 'later'::text])))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.platform_voucher_redemptions
    ADD CONSTRAINT platform_voucher_redemptions_pkey PRIMARY KEY (id)$ddl$;
    execute $ddl$CREATE INDEX platform_voucher_redemptions_target_idx ON platform.platform_voucher_redemptions USING btree (kind, target_id)$ddl$;
    execute $ddl$CREATE INDEX platform_voucher_redemptions_voucher_idx ON platform.platform_voucher_redemptions USING btree (voucher_id)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'restore_checks') and to_regclass('platform.restore_checks') is null then
    execute $ddl$CREATE TABLE platform.restore_checks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    trigger text NOT NULL,
    status text DEFAULT 'running'::text NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    backup_taken_at timestamp with time zone,
    checks jsonb DEFAULT '[]'::jsonb NOT NULL,
    portal_commit text,
    ticket_id uuid,
    overdue_ticket_id uuid,
    evidence_year integer NOT NULL,
    evidence_seq integer NOT NULL,
    CONSTRAINT restore_checks_checks_check CHECK ((jsonb_typeof(checks) = 'array'::text)),
    CONSTRAINT restore_checks_portal_commit_check CHECK ((portal_commit ~ '^[0-9a-f]{40}$'::text)),
    CONSTRAINT restore_checks_status_check CHECK ((status = ANY (ARRAY['running'::text, 'passed'::text, 'failed'::text]))),
    CONSTRAINT restore_checks_trigger_check CHECK ((trigger = ANY (ARRAY['timer'::text, 'manual'::text])))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.restore_checks
    ADD CONSTRAINT restore_checks_evidence_key UNIQUE (evidence_year, evidence_seq)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.restore_checks
    ADD CONSTRAINT restore_checks_pkey PRIMARY KEY (id)$ddl$;
    execute $ddl$CREATE INDEX restore_checks_started_idx ON platform.restore_checks USING btree (started_at DESC)$ddl$;
  end if;
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'server_alerts') and to_regclass('platform.server_alerts') is null then
    execute $ddl$CREATE TABLE platform.server_alerts (
    key text NOT NULL,
    host text NOT NULL,
    metric text NOT NULL,
    detail text,
    value real NOT NULL,
    limit_value real NOT NULL,
    since timestamp with time zone DEFAULT now() NOT NULL,
    ticket_id uuid,
    CONSTRAINT server_alerts_metric_check CHECK ((metric = ANY (ARRAY['load'::text, 'memory'::text, 'disk'::text, 'connections'::text, 'service'::text])))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.server_alerts
    ADD CONSTRAINT server_alerts_pkey PRIMARY KEY (key)$ddl$;
  end if;
  if to_regclass('platform.platform_voucher_redemptions') is not null and to_regclass('platform.platform_vouchers') is not null
     and not exists (select from pg_constraint where conname = 'platform_voucher_redemptions_voucher_id_fkey' and conrelid = to_regclass('platform.platform_voucher_redemptions')) then
    execute $ddl$ALTER TABLE ONLY platform.platform_voucher_redemptions
    ADD CONSTRAINT platform_voucher_redemptions_voucher_id_fkey FOREIGN KEY (voucher_id) REFERENCES platform.platform_vouchers(id) ON DELETE CASCADE$ddl$;
  end if;
  if to_regclass('platform.restore_checks') is not null and not exists (select from pg_trigger where tgname = 'restore_checks_evidence' and tgrelid = to_regclass('platform.restore_checks')) then
    create trigger restore_checks_evidence before insert or update on platform.restore_checks for each row execute function platform.restore_checks_evidence();
  end if;
end $$;
