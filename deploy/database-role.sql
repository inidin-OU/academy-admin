do $$ begin
  if exists (select from pg_roles where rolname = '{{role}}') then
    alter role "{{role}}" login password '{{password}}';
  else
    create role "{{role}}" login nosuperuser nocreaterole nocreatedb noreplication password '{{password}}';
  end if;
  if exists (select from pg_roles where rolname = '{{core_role}}') then
    alter role "{{core_role}}" login nosuperuser nocreaterole nocreatedb noreplication nobypassrls password '{{core_password}}';
  else
    create role "{{core_role}}" login nosuperuser nocreaterole nocreatedb noreplication nobypassrls password '{{core_password}}';
  end if;
end $$;
grant connect on database "{{database}}" to "{{role}}", "{{core_role}}";
create schema if not exists admin authorization "{{role}}";
alter schema admin owner to "{{role}}";
revoke all on schema admin from public;
revoke all on schema admin from "{{core_role}}";
create schema if not exists platform authorization "{{role}}";
alter schema platform owner to "{{role}}";
revoke all on schema platform from public;
do $$ begin
  if not exists (select from pg_roles where rolname = 'academy_platform_reader') then
    create role academy_platform_reader nologin;
  end if;
  if not exists (select from pg_roles where rolname = 'academy_platform_writer') then
    create role academy_platform_writer nologin;
  end if;
  if not exists (select from pg_roles where rolname = 'academy_platform_relay') then
    create role academy_platform_relay nologin;
  end if;
end $$;
grant usage on schema platform to "{{core_role}}", academy_platform_reader, academy_platform_writer, academy_platform_relay;
do $$ begin
  if exists (select from pg_roles where rolname = 'academy_relay') then
    grant academy_platform_relay to academy_relay;
  end if;
end $$;
do $$
declare r text;
begin
  foreach r in array array['{{owner}}', 'academy_app'] loop
    if exists (select from pg_roles where rolname = r) and r not in ('{{role}}', '{{core_role}}') then
      execute format('grant academy_platform_reader, academy_platform_writer to %I', r);
      if r = '{{owner}}' and not (select rolsuper from pg_roles where rolname = r) then
        execute format('alter role %I in database %I set search_path = "$user", public, platform', r, '{{database}}');
      end if;
    end if;
  end loop;
end $$;
alter role "{{core_role}}" in database "{{database}}" set search_path = pg_catalog, public, platform;
grant usage on schema public to "{{core_role}}";
grant usage, select on all sequences in schema public to "{{core_role}}";
do $$ begin
  if exists (select from pg_roles where rolname = '{{owner}}') then
    execute format('alter default privileges for role %I in schema public grant usage, select on sequences to %I', '{{owner}}', '{{core_role}}');
  end if;
end $$;
-- core-grants: begin (made by `pnpm --filter @academy-admin/api core-grants` from the console's code,
-- apps/api/src/core-grants.ts; test/core-grants.test.ts fails when the two part). Every right of
-- {{core_role}} on the portal's tables goes, then only these come back, in one statement: a table the
-- console doesn't name stays closed to it, also one the portal makes later (no default privileges).
-- A table that isn't there yet (an older portal) is skipped. Where columns are named (a sign-in's
-- secrets), those stay closed: the rights go to the other columns.
-- {{core_role}} has no BYPASSRLS (portal ADR 0442): on a table with row-level security it sees rows
-- only through its own policies, console_core_<right>, made here for exactly the rights granted
-- (and dropped first, with any of an earlier run): reading every organisation's rows (the
-- platform's view) unless the fourth column narrows it (the platform's support queue), writing only
-- where the fifth says (the platform's own rows, its own academy, its queue). A table with row-level security that isn't named has none: closed, also a new one.
do $$ begin
  if exists (select from pg_roles where rolname = '{{owner}}') then
    execute format('alter default privileges for role %I in schema public revoke all on tables from %I', '{{owner}}', '{{core_role}}');
  end if;
end $$;
do $$
declare
  g record;
  r text;
  cols text;
  p record;
  cond text;
begin
  execute format('revoke all on all tables in schema public from %I', '{{core_role}}');
  for p in select tablename, policyname from pg_policies where schemaname = 'public' and policyname like 'console\_core\_%' loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
  for g in select * from (values
    ('account_moderation', 'select', null::text[], 'true', 'true', null::text[]),
    ('accounting_archive', 'select', null::text[], 'true', 'true', null::text[]),
    ('accounts', 'select', array['totp_secret', 'password_hash'], 'true', 'true', null::text[]),
    ('age_groups', 'select', null::text[], 'true', 'true', null::text[]),
    ('ai_outage_alarms', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('ai_outages', 'select', null::text[], 'true', 'true', null::text[]),
    ('ai_usage', 'select', null::text[], 'true', 'true', null::text[]),
    ('audit_log', 'select,insert', null::text[], 'true', 'true', null::text[]),
    ('beta_codes', 'select,insert,delete', null::text[], 'true', 'true', null::text[]),
    ('commons_api_sources', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('commons_terms', 'select,update,delete', null::text[], 'true', 'true', null::text[]),
    ('commons_trust_list', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('community_areas', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('community_moderators', 'select,insert,delete', null::text[], 'true', 'true', null::text[]),
    ('community_mutes', 'select', null::text[], 'true', 'true', null::text[]),
    ('community_posts', 'select', null::text[], 'true', 'true', array['id', 'topic_id', 'author_id', 'body', 'hidden', 'deleted_at']),
    ('community_reports', 'select', null::text[], 'true', 'true', null::text[]),
    ('community_topics', 'select', null::text[], 'true', 'true', array['id', 'area_id', 'title']),
    ('companion_catalog_keys', 'select', null::text[], 'true', 'true', null::text[]),
    ('companion_catalog_state', 'select', null::text[], 'true', 'true', null::text[]),
    ('companion_models', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('content_credentials_log', 'select', null::text[], 'true', 'true', null::text[]),
    ('content_notice_decisions', 'select', null::text[], 'true', 'true', null::text[]),
    ('content_notices', 'select', null::text[], 'true', 'true', null::text[]),
    ('course_feature_grants', 'select', null::text[], 'true', 'true', null::text[]),
    ('course_feature_orders', 'select', null::text[], 'true', 'true', null::text[]),
    ('course_features', 'select,update', null::text[], 'true', 'true', null::text[]),
    ('course_modules', 'select,insert', null::text[], 'true', 'tenant_id in (select pa.tenant_id from public.personal_academies pa)', null::text[]),
    ('course_offer_payments', 'select', null::text[], 'true', 'true', null::text[]),
    ('course_point_lots', 'select,insert', null::text[], 'true', 'true', null::text[]),
    ('courses', 'select,insert,update', null::text[], 'true', 'tenant_id in (select pa.tenant_id from public.personal_academies pa)', null::text[]),
    ('creative_members', 'select,update', null::text[], 'true', 'true', null::text[]),
    ('creative_settings', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('creative_trainers', 'select,insert,delete', null::text[], 'true', 'true', null::text[]),
    ('dsa_recipient_months', 'select', null::text[], 'true', 'true', null::text[]),
    ('engagement_kinds', 'select', null::text[], 'true', 'true', null::text[]),
    ('erasure_file_cleanup', 'select,update', null::text[], 'true', 'true', null::text[]),
    ('erasure_replays', 'select,update', null::text[], 'true', 'true', null::text[]),
    ('kit_block_competencies', 'select,insert,delete', null::text[], 'true', 'true', null::text[]),
    ('kit_block_versions', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('kit_blocks', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('kit_catalog', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('kit_catalog_basis', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('kit_competencies', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('kit_competency_requires', 'select,insert,delete', null::text[], 'true', 'true', null::text[]),
    ('kit_composition_items', 'select,insert', null::text[], 'true', 'true', null::text[]),
    ('kit_compositions', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('kit_jobs', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('kit_milestone_competencies', 'select,insert', null::text[], 'true', 'true', null::text[]),
    ('kit_milestones', 'select,insert,delete', null::text[], 'true', 'true', null::text[]),
    ('kit_module_blocks', 'select,insert,delete', null::text[], 'true', 'true', null::text[]),
    ('kit_modules', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('kit_projects', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('kit_research', 'select', null::text[], 'true', 'true', null::text[]),
    ('kit_source_questions', 'select', null::text[], 'true', 'true', null::text[]),
    ('kit_source_texts', 'select', null::text[], 'true', 'true', null::text[]),
    ('kit_sources', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('kit_topic_sources', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('kit_topics', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('kit_translations', 'select', null::text[], 'true', 'true', null::text[]),
    ('kit_unit_results', 'select', null::text[], 'true', 'true', null::text[]),
    ('knowledge_documents', 'select', null::text[], 'true', 'true', array['id', 'tenant_id', 'status', 'stored_bytes']),
    ('knowledge_file_reads', 'select', null::text[], 'true', 'true', null::text[]),
    ('knowledge_protection_requests', 'select,update', null::text[], 'true', 'true', null::text[]),
    ('knowledge_review_connections', 'select', null::text[], 'true', 'true', array['tenant_id', 'state']),
    ('knowledge_review_managed', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('lab_env_catalog', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('lab_env_catalog_templates', 'select', null::text[], 'true', 'true', null::text[]),
    ('lab_environment_images', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('lab_environment_versions', 'select,insert', null::text[], 'true', 'true', null::text[]),
    ('lab_environments', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('lab_image_findings', 'select', null::text[], 'true', 'true', null::text[]),
    ('lab_image_packages', 'select', null::text[], 'true', 'true', null::text[]),
    ('lab_image_templates', 'select', null::text[], 'true', 'true', null::text[]),
    ('lab_image_versions', 'select,insert', null::text[], 'true', 'true', null::text[]),
    ('lab_images', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('lab_node_environment_images', 'select,delete', null::text[], 'true', 'true', null::text[]),
    ('lab_node_hours', 'select', null::text[], 'true', 'true', null::text[]),
    ('lab_node_image_holds', 'select,delete', null::text[], 'true', 'true', null::text[]),
    ('lab_node_images', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('lab_node_joins', 'select,insert,delete', null::text[], 'true', 'true', null::text[]),
    ('lab_node_minutes', 'select', null::text[], 'true', 'true', null::text[]),
    ('lab_nodes', 'select,update', null::text[], 'true', 'true', null::text[]),
    ('lab_playthroughs', 'select,update', null::text[], 'true', 'true', null::text[]),
    ('lab_project_milestones', 'select', null::text[], 'true', 'true', null::text[]),
    ('lab_projects', 'select', null::text[], 'true', 'true', array['id', 'tenant_id', 'title', 'account_id', 'language', 'environment_version_id', 'updated_at', 'trashed_at']),
    ('lab_reference_authors', 'select,insert,delete', null::text[], 'true', 'true', null::text[]),
    ('lab_runs', 'select', null::text[], 'true', 'true', array['id', 'tenant_id', 'status', 'created_at']),
    ('lab_security_builds', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('lab_sessions', 'select', null::text[], 'true', 'true', array['id', 'tenant_id', 'node_id', 'status', 'started_at', 'ready_at', 'stopped_at']),
    ('lab_start_refusals', 'select', null::text[], 'true', 'true', null::text[]),
    ('learning_objects', 'select,insert', null::text[], 'true', 'tenant_id in (select pa.tenant_id from public.personal_academies pa)', null::text[]),
    ('legal_document_texts', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('legal_documents', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('mail_answers_state', 'select,update', null::text[], 'true', 'true', null::text[]),
    ('mail_log', 'select', null::text[], 'true', 'true', null::text[]),
    ('mail_senders', 'select,update', null::text[], 'true', 'true', null::text[]),
    ('mail_settings', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('maintenance_backups', 'select', null::text[], 'true', 'true', null::text[]),
    ('maintenance_notices', 'select', null::text[], 'true', 'true', null::text[]),
    ('maintenance_windows', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('marketplace_commission_credit_refs', 'select,insert', null::text[], 'true', 'true', null::text[]),
    ('marketplace_commission_invoices', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('marketplace_entries', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('marketplace_invoice_numbers', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('marketplace_invoices', 'select', null::text[], 'true', 'true', null::text[]),
    ('marketplace_payout_runs', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('marketplace_payouts', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('marketplace_sellers', 'select', null::text[], 'true', 'true', null::text[]),
    ('marketplace_tax_rates', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('marketplace_term_changes', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('material_standard_entries', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('mentoring_packages', 'select', null::text[], 'true', 'true', null::text[]),
    ('ops_ai_budget', 'select', null::text[], 'true', 'true', null::text[]),
    ('ops_ai_connections', 'select', null::text[], 'true', 'true', null::text[]),
    ('ops_database', 'select', null::text[], 'true', 'true', null::text[]),
    ('ops_event_samples', 'select', null::text[], 'true', 'true', null::text[]),
    ('ops_event_tenants', 'select', null::text[], 'true', 'true', null::text[]),
    ('ops_events', 'select,update', null::text[], 'true', 'true', null::text[]),
    ('ops_lab_nodes', 'select', null::text[], 'true', 'true', null::text[]),
    ('ops_lab_starts', 'select', null::text[], 'true', 'true', null::text[]),
    ('ops_maintenance', 'select', null::text[], 'true', 'true', null::text[]),
    ('ops_migrations', 'select', null::text[], 'true', 'true', null::text[]),
    ('ops_queues', 'select', null::text[], 'true', 'true', null::text[]),
    ('ops_restore_checks', 'select', null::text[], 'true', 'true', null::text[]),
    ('ops_table_sizes', 'select', null::text[], 'true', 'true', null::text[]),
    ('ops_tls_handshakes', 'select', null::text[], 'true', 'true', null::text[]),
    ('orders', 'select', null::text[], 'true', 'true', null::text[]),
    ('organisation_addon_orders', 'select,update', null::text[], 'true', 'true', null::text[]),
    ('organisation_addons', 'select,update', null::text[], 'true', 'true', null::text[]),
    ('organisation_contract_notices', 'select', null::text[], 'true', 'true', null::text[]),
    ('organisation_contracts', 'select', null::text[], 'true', 'true', null::text[]),
    ('organisation_erasures', 'select', null::text[], 'true', 'true', null::text[]),
    ('organisation_exports', 'select', null::text[], 'true', 'true', null::text[]),
    ('organisation_kind_age_groups', 'select', null::text[], 'true', 'true', null::text[]),
    ('organisation_kinds', 'select', null::text[], 'true', 'true', null::text[]),
    ('organisation_payments', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('organisation_plans', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('organisation_restrictions', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('organisation_run_credit_uses', 'select', null::text[], 'true', 'true', null::text[]),
    ('organisation_run_credits', 'select,insert', null::text[], 'true', 'true', null::text[]),
    ('organisation_subscription_addons', 'select', null::text[], 'true', 'true', null::text[]),
    ('organisation_subscriptions', 'select', null::text[], 'true', 'true', null::text[]),
    ('organisation_switch_requests', 'select,update', null::text[], 'true', 'true', null::text[]),
    ('organisation_tax_rates', 'select', null::text[], 'true', 'true', null::text[]),
    ('outbox', 'select,insert', null::text[], 'true', 'true', null::text[]),
    ('person_consents', 'select', null::text[], 'true', 'true', null::text[]),
    ('person_restriction_exceptions', 'select', null::text[], 'true', 'true', null::text[]),
    ('person_restriction_lifts', 'select', null::text[], 'true', 'true', null::text[]),
    ('person_rights', 'select', null::text[], 'true', 'true', null::text[]),
    ('person_rights_events', 'select', null::text[], 'true', 'true', null::text[]),
    ('person_rights_notices', 'select', null::text[], 'true', 'true', null::text[]),
    ('personal_academies', 'select', null::text[], 'true', 'true', null::text[]),
    ('platform_adyen', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('platform_announcements', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('platform_audit_log', 'select', null::text[], 'true', 'true', null::text[]),
    ('platform_content_credentials_samples', 'select', null::text[], 'true', 'true', null::text[]),
    ('platform_content_credentials_settings', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('platform_conversations', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('platform_deepl', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('platform_jobs', 'select,insert', null::text[], 'true', 'true', null::text[]),
    ('platform_legal_texts', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('platform_mangopay', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('platform_marketplace', 'select,update', null::text[], 'true', 'true', null::text[]),
    ('platform_mascot', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('platform_mascot_files', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('platform_messages', 'select,insert', null::text[], 'true', 'true', null::text[]),
    ('platform_mollie', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('platform_oauth_apps', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('platform_operator', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('platform_payments', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('platform_plans', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('platform_providers', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('platform_proxies', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('platform_proxy_settings', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('platform_proxy_uses', 'select,insert', null::text[], 'true', 'true', null::text[]),
    ('platform_retention_plan', 'select', null::text[], 'true', 'true', null::text[]),
    ('platform_retention_runs', 'select', null::text[], 'true', 'true', null::text[]),
    ('platform_settings', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('platform_slack', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('platform_stripe', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('platform_stripe_state', 'select,update', null::text[], 'true', 'true', null::text[]),
    ('platform_viva', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('platform_voucher_redemptions', 'select', null::text[], 'true', 'true', null::text[]),
    ('platform_vouchers', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('portal_deploys', 'select', null::text[], 'true', 'true', null::text[]),
    ('premium_settings', 'select,update', null::text[], 'true', 'true', null::text[]),
    ('premium_subscriptions', 'select', null::text[], 'true', 'true', null::text[]),
    ('premium_terminations', 'select,update', null::text[], 'true', 'true', null::text[]),
    ('pricing_costs', 'select,update', null::text[], 'true', 'true', null::text[]),
    ('pricing_plans', 'select,update', null::text[], 'true', 'true', null::text[]),
    ('relay_nodes', 'select,update', null::text[], 'true', 'true', null::text[]),
    ('relay_sessions', 'select', null::text[], 'true', 'true', array['id', 'node_id', 'tenant_id', 'provider', 'mode', 'created_at', 'connected_at', 'ended_at', 'seconds', 'end_reason']),
    ('restore_checks', 'select', null::text[], 'true', 'true', null::text[]),
    ('rtc_targets', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('schema_migrations', 'select', null::text[], 'true', 'true', null::text[]),
    ('search_connections', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('search_usage', 'select,insert', null::text[], 'true', 'true', null::text[]),
    ('server_alerts', 'select', null::text[], 'true', 'true', null::text[]),
    ('server_inventory', 'select', null::text[], 'true', 'true', null::text[]),
    ('service_state', 'select', null::text[], 'true', 'true', null::text[]),
    ('sso_connections', 'select,update', null::text[], 'true', 'true', null::text[]),
    ('sso_domains', 'select', null::text[], 'true', 'true', null::text[]),
    ('statements_of_reasons', 'select,insert', null::text[], 'true', 'true', null::text[]),
    ('support_canned_replies', 'select,insert,delete', null::text[], 'true', 'true', null::text[]),
    ('support_ticket_events', 'select,insert', null::text[], 'exists (select 1 from public.support_tickets st where st.id = ticket_id and st.queue = ''platform'')', 'exists (select 1 from public.support_tickets st where st.id = ticket_id and st.queue = ''platform'')', null::text[]),
    ('support_ticket_files', 'select,update', null::text[], 'exists (select 1 from public.support_tickets st where st.id = ticket_id and st.queue = ''platform'')', 'exists (select 1 from public.support_tickets st where st.id = ticket_id and st.queue = ''platform'')', null::text[]),
    ('support_ticket_mail_tokens', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('support_ticket_messages', 'select,insert,update', null::text[], 'exists (select 1 from public.support_tickets st where st.id = ticket_id and st.queue = ''platform'')', 'exists (select 1 from public.support_tickets st where st.id = ticket_id and st.queue = ''platform'')', null::text[]),
    ('support_tickets', 'select,insert,update', null::text[], 'queue = ''platform''', 'queue = ''platform''', null::text[]),
    ('tenant_mascot', 'select', null::text[], 'true', 'true', null::text[]),
    ('tenant_mascot_blocks', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('tenant_mascot_files', 'select', null::text[], 'true', 'true', null::text[]),
    ('tenants', 'select,update', null::text[], 'true', 'true', null::text[]),
    ('ticket_assignments', 'select,insert,update,delete', null::text[], 'true', 'true', null::text[]),
    ('ticket_mail_outbox', 'select,insert,update', null::text[], 'true', 'true', null::text[]),
    ('user_identities', 'select', null::text[], 'true', 'true', array['account_id', 'provider']),
    ('users', 'select', null::text[], 'true', 'true', null::text[]),
    ('video_assets', 'select', null::text[], 'true', 'true', null::text[])
  ) as v(t, rights, hide, read_cond, write_cond, only_cols) loop
    if to_regclass('public.' || g.t) is null then continue; end if;
    if (select relrowsecurity from pg_class where oid = ('public.' || g.t)::regclass) then
      foreach r in array string_to_array(g.rights, ',') loop
        cond := case when r = 'select' then g.read_cond else g.write_cond end;
        execute format('create policy %I on public.%I for %s to %I', 'console_core_' || r, g.t, r, '{{core_role}}')
          || case r when 'insert' then format(' with check (%s)', cond) when 'update' then format(' using (%s) with check (%s)', cond, cond) else format(' using (%s)', cond) end;
      end loop;
    end if;
    if g.hide is null and g.only_cols is null then
      execute format('grant %s on public.%I to %I', replace(g.rights, ',', ', '), g.t, '{{core_role}}');
      continue;
    end if;
    select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into cols from pg_attribute a
    where a.attrelid = ('public.' || g.t)::regclass and a.attnum > 0 and not a.attisdropped
      and (g.hide is null or a.attname <> all (g.hide)) and (g.only_cols is null or a.attname = any (g.only_cols));
    foreach r in array string_to_array(g.rights, ',') loop
      if r in ('select', 'update') then
        execute format('grant %s (%s) on public.%I to %I', r, cols, g.t, '{{core_role}}');
      else
        execute format('grant %s on public.%I to %I', r, g.t, '{{core_role}}');
      end if;
    end loop;
  end loop;
  -- The portal's figures-only functions (its migration 0486): for the core role alone, also where
  -- PUBLIC still had them (a schema restored without its privileges). Without them yet: skipped.
  foreach r in array array['console_active_learners(uuid[], timestamptz, timestamptz)', 'console_media_bytes(uuid[])', 'console_learning_totals()', 'console_learning_weeks()', 'console_lab_old_own_projects()', 'console_account_has_password(uuid)', 'console_account_has_second_step(uuid)', 'console_course_orders()', 'console_live_sessions()', 'console_organisation_signups()'] loop
    if to_regprocedure('public.' || r) is not null then
      execute format('revoke all on function public.%s from public', r);
      execute format('grant execute on function public.%s to %I', r, '{{core_role}}');
    end if;
  end loop;
end $$;
-- core-grants: end
do $$ begin
  if to_regclass('public.platform_jobs') is not null then
    revoke update, delete, truncate on public.platform_jobs from "{{core_role}}", "{{role}}";
  end if;
end $$;
do $$ begin
  if to_regclass('public.maintenance_notices') is not null then
    revoke insert, update, delete, truncate on public.maintenance_notices, public.maintenance_backups from "{{core_role}}", "{{role}}";
    revoke delete, truncate on public.maintenance_windows from "{{core_role}}", "{{role}}";
  end if;
  if to_regclass('public.portal_deploys') is not null then
    revoke insert, update, delete, truncate on public.portal_deploys from "{{core_role}}", "{{role}}";
  end if;
end $$;
