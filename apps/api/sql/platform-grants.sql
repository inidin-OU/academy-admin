-- platform-grants: begin (made by `pnpm --filter @academy-admin/api core-grants` from the console's code,
-- apps/api/src/core-grants.ts; test/database-rights.test.ts fails when the two part).
do $$
declare g record;
begin
  for g in select * from (values
    ('ai_connections', 'select,insert,update,delete'),
    ('ai_cost_estimates', 'select'),
    ('ai_models', 'select,insert,update,delete'),
    ('ai_outage_alarms', 'select,insert,update'),
    ('ai_outages', 'select'),
    ('ai_scope_settings', 'select,insert,update'),
    ('ai_task_efforts', 'select,insert,delete'),
    ('ai_task_routes', 'select,insert,delete'),
    ('beta_codes', 'select,insert,delete'),
    ('commons_api_sources', 'select,insert,update'),
    ('commons_trust_list', 'select,insert,update,delete'),
    ('companion_catalog_keys', 'select'),
    ('companion_catalog_state', 'select'),
    ('companion_models', 'select,insert,update,delete'),
    ('course_features', 'select,update'),
    ('knowledge_provider_calls', 'select'),
    ('knowledge_providers', 'select,insert,update,delete'),
    ('lab_env_catalog', 'select,insert,update'),
    ('lab_env_catalog_templates', 'select'),
    ('lab_image_packages', 'select'),
    ('lab_image_templates', 'select'),
    ('lab_image_versions', 'select,insert'),
    ('lab_images', 'select,insert'),
    ('lab_node_image_holds', 'select,delete'),
    ('lab_node_images', 'select,insert'),
    ('lab_node_joins', 'select,insert,delete'),
    ('lab_nodes', 'select,update'),
    ('lab_security_builds', 'select,insert,update'),
    ('legal_document_texts', 'select,insert,update'),
    ('legal_documents', 'select,insert,update,delete'),
    ('live_provider_approvals', 'select,insert,update,delete'),
    ('mail_answers_state', 'select,update'),
    ('mail_senders', 'select,update'),
    ('mail_settings', 'select,insert,update'),
    ('maintenance_backups', 'select'),
    ('maintenance_notices', 'select'),
    ('maintenance_windows', 'select,insert,update'),
    ('marketplace_tax_rates', 'select,insert,update,delete'),
    ('platform_adyen', 'select,insert,update,delete'),
    ('platform_audit_log', 'select'),
    ('platform_content_credentials_samples', 'select'),
    ('platform_content_credentials_settings', 'select,insert,update,delete'),
    ('platform_deepl', 'select,insert,update,delete'),
    ('platform_jobs', 'select,insert'),
    ('platform_legal_texts', 'select,insert,update,delete'),
    ('platform_mangopay', 'select,insert,update,delete'),
    ('platform_marketplace', 'select,update'),
    ('platform_mascot', 'select,insert,update,delete'),
    ('platform_mascot_files', 'select,insert,update,delete'),
    ('platform_mollie', 'select,insert,update,delete'),
    ('platform_oauth_apps', 'select,insert,update,delete'),
    ('platform_operator', 'select,insert,update'),
    ('platform_providers', 'select,insert,update,delete'),
    ('platform_proxies', 'select,insert,update,delete'),
    ('platform_proxy_settings', 'select,insert,update'),
    ('platform_proxy_uses', 'select,insert'),
    ('platform_retention_plan', 'select'),
    ('platform_retention_runs', 'select'),
    ('platform_settings', 'select,insert,update'),
    ('platform_slack', 'select,insert,update,delete'),
    ('platform_stripe', 'select,insert,update,delete'),
    ('platform_stripe_state', 'select,update'),
    ('platform_viva', 'select,insert,update,delete'),
    ('platform_voucher_redemptions', 'select'),
    ('platform_vouchers', 'select,insert,update'),
    ('portal_deploys', 'select'),
    ('premium_settings', 'select,update'),
    ('pricing_costs', 'select,update'),
    ('pricing_plans', 'select,update'),
    ('relay_nodes', 'select,update'),
    ('restore_checks', 'select'),
    ('rtc_targets', 'select,insert,update,delete'),
    ('search_connections', 'select,insert,update,delete'),
    ('search_usage', 'select,insert'),
    ('server_alerts', 'select'),
    ('server_inventory', 'select'),
    ('service_state', 'select'),
    ('support_canned_replies', 'select,insert,delete'),
    ('support_ticket_events', 'select,insert'),
    ('support_ticket_files', 'select,update'),
    ('support_ticket_mail_tokens', 'select,insert,update'),
    ('support_ticket_messages', 'select,insert,update'),
    ('support_tickets', 'select,insert,update'),
    ('ticket_assignments', 'select,insert,update,delete'),
    ('ticket_mail_outbox', 'select,insert,update')
  ) as v(t, rights) loop
    continue when to_regclass('platform.' || g.t) is null;
    execute format('revoke all on platform.%I from %I', g.t, '{{core_role}}');
    execute format('grant %s on platform.%I to %I', replace(g.rights, ',', ', '), g.t, '{{core_role}}');
  end loop;
  for g in select * from (values
    ('lab_images', array['archived_at']),
    ('lab_node_images', array['wanted_version', 'assigned_by', 'assigned_at', 'rebuild_requested_at'])
  ) as v(t, cols) loop
    continue when to_regclass('platform.' || g.t) is null;
    execute format('grant update (%s) on platform.%I to %I', (select string_agg(quote_ident(x), ', ') from unnest(g.cols) x), g.t, '{{core_role}}');
  end loop;
end $$;
-- platform-grants: end

do $$
declare
  t text;
  w record;
  c text;
begin
  for t in select c.relname from pg_class c where c.relnamespace = 'platform'::regnamespace and c.relkind in ('r', 'p', 'v') loop
    execute format('revoke all on platform.%I from public, academy_platform_reader, academy_platform_writer', t);
    continue when t like 'support_ticket%' or t in ('support_canned_replies', 'ticket_mail_outbox');
    execute format('grant select on platform.%I to academy_platform_reader', t);
  end loop;
  for w in select * from (values
    ('beta_codes', 'update', array['used_at', 'used_for', 'account_id', 'tenant_id']),
    ('platform_jobs', 'insert,delete', null),
    ('platform_jobs', 'update', array['status', 'started_at', 'locked_until', 'result', 'blob', 'error', 'error_detail', 'finished_at']),
    ('lab_nodes', 'insert', null),
    ('lab_nodes', 'update', array['tenant_id', 'address', 'class', 'token_hash', 'status', 'version', 'languages', 'images', 'capacity',
      'last_seen_at', 'tunnel_ip', 'wg_public_key', 'joined_at', 'dispatch_cert']),
    ('lab_nodes', 'update', array['sandbox']),
    ('lab_nodes', 'update', array['assigned']),
    ('lab_nodes', 'update', array['wg_psk_sealed', 'dispatch_cert_previous', 'dispatch_cert_previous_until']),
    ('lab_image_templates', 'insert,update,delete', null),
    ('lab_images', 'insert', null),
    ('lab_images', 'update', array['title', 'archived_at']),
    ('lab_image_versions', 'insert', null),
    ('lab_node_images', 'update', array['wanted_version', 'assigned_by', 'assigned_at', 'active_version', 'rebuild_requested_at', 'build_version', 'build_started_at',
      'build_finished_at', 'build_ok', 'build_log', 'built_at', 'size_mb']),
    ('lab_node_images', 'insert,delete', null),
    ('lab_node_image_holds', 'insert,delete', null),
    ('lab_node_image_holds', 'update', array['build_started_at', 'build_finished_at', 'build_ok', 'build_log', 'built_at', 'size_mb']),
    ('lab_image_packages', 'insert', null),
    ('lab_image_packages', 'update', array['items', 'recorded_at']),
    ('lab_security_builds', 'insert', null),
    ('lab_env_catalog_templates', 'insert,update,delete', null),
    ('lab_env_catalog', 'insert', null),
    ('lab_node_joins', 'insert,delete', null),
    ('lab_node_joins', 'update', array['used_at', 'node_id']),
    ('maintenance_notices', 'insert', null),
    ('maintenance_notices', 'update', array['sent_at', 'error', 'attempts', 'tried_at']),
    ('maintenance_backups', 'insert', null),
    ('maintenance_backups', 'update', array['status', 'finished_at', 'location', 'size_bytes', 'checksum', 'commits', 'error',
      'restored_at', 'restore_status', 'restore_error']),
    ('portal_deploys', 'insert', null),
    ('portal_deploys', 'update', array['status', 'deployed_at', 'deployed_commit']),
    ('platform_content_credentials_settings', 'update', array['loaded_for', 'loaded_at', 'load_error', 'key_protection', 'cert_subject',
      'cert_issuer', 'cert_not_after', 'time_stamps_missed', 'status_at', 'samples_made_at', 'samples_error', 'csr_pem', 'csr_error',
      'csr_made_at', 'cert_chain', 'cert_is_test', 'test_chain_requested_at', 'test_chain_error', 'updated_at']),
    ('platform_settings', 'insert', null),
    ('platform_settings', 'update', array['value', 'updated_by', 'updated_at']),
    ('platform_audit_log', 'insert', null),
    ('platform_stripe_state', 'update', array['last_event_at', 'last_event_type']),
    ('platform_marketplace', 'update', array['sale_model', 'commission_bps', 'commission_fixed_cents', 'stripe_fees_by', 'hold_days',
      'payout_interval', 'refund_commission', 'dispute_costs_by', 'updated_by', 'updated_at']),
    ('platform_proxy_uses', 'insert', null),
    ('search_usage', 'insert', null),
    ('platform_retention_runs', 'insert,delete', null),
    ('platform_retention_runs', 'update', array['finished_at', 'counts', 'forecast', 'failed']),
    ('platform_content_credentials_samples', 'insert,delete', null),
    ('companion_models', 'update', array['state', 'fetch_started_at', 'fetched_bytes', 'fetched_at', 'error']),
    ('companion_catalog_keys', 'insert', null),
    ('companion_model_cleanup', 'delete', null),
    ('platform_vouchers', 'update', array['stripe_coupon_id', 'stripe_key_hint']),
    ('platform_voucher_redemptions', 'insert,delete', null),
    ('platform_voucher_redemptions', 'update', array['discount_cents']),
    ('restore_checks', 'insert', null),
    ('restore_checks', 'update', array['status', 'finished_at', 'backup_taken_at', 'checks', 'portal_commit', 'ticket_id', 'overdue_ticket_id']),
    ('server_alerts', 'insert,delete', null),
    ('server_alerts', 'update', array['ticket_id']),
    ('ai_cost_estimates', 'insert', null),
    ('ai_cost_estimates', 'update', array['eur', 'detail', 'computed_at']),
    ('knowledge_provider_calls', 'insert', null),
    ('ai_outages', 'delete', null),
    ('service_state', 'insert', array['host', 'service', 'state', 'since', 'updated_at']),
    ('service_state', 'update', array['state', 'since', 'updated_at']),
    ('rtc_targets', 'update', array['probed_at', 'probe_ok', 'probe_ms', 'probe_error', 'probe_rooms', 'probe_participants'])
  ) as v(t, rights, cols) loop
    continue when to_regclass('platform.' || w.t) is null;
    if w.cols is null then
      execute format('grant %s on platform.%I to academy_platform_writer', replace(w.rights, ',', ', '), w.t);
    else
      c := (select string_agg(quote_ident(x), ', ') from unnest(w.cols) x
        where exists (select from pg_attribute a where a.attrelid = to_regclass('platform.' || w.t) and a.attname = x and a.attnum > 0 and not a.attisdropped));
      continue when c is null;
      execute format('grant %s (%s) on platform.%I to academy_platform_writer', w.rights, c, w.t);
    end if;
  end loop;
  if to_regclass('platform.relay_nodes') is not null and exists (select from pg_roles where rolname = 'academy_platform_relay') then
    revoke all on platform.relay_nodes from academy_platform_relay;
    grant select, insert on platform.relay_nodes to academy_platform_relay;
    grant update (region, public_url, capacity, public_key, version, active_sessions, last_seen_at) on platform.relay_nodes to academy_platform_relay;
  end if;
  if to_regprocedure('platform.mail_report_portal(text, boolean, text)') is not null then
    execute 'grant execute on function platform.mail_report_portal(text, boolean, text) to academy_platform_writer';
    if exists (select from pg_roles where rolname = 'academy_site_reader') then
      execute 'grant execute on function platform.mail_report_site(text, boolean, text) to academy_site_reader';
    end if;
  end if;
  if to_regprocedure('platform.inventory_report_portal(text, text, jsonb)') is not null then
    execute 'grant execute on function platform.inventory_report_portal(text, text, jsonb) to academy_platform_writer';
    if exists (select from pg_roles where rolname = 'academy_site_reader') then
      execute 'grant execute on function platform.inventory_report_site(text, text, jsonb) to academy_site_reader';
    end if;
  end if;
  if to_regprocedure('platform.ai_outage_report_portal(text, text, jsonb)') is not null then
    execute 'revoke all on function platform.ai_outage_report_portal(text, text, jsonb) from public';
    execute 'grant execute on function platform.ai_outage_report_portal(text, text, jsonb) to academy_platform_writer';
  end if;
  if to_regprocedure('platform.ops_event_report(jsonb)') is not null then
    execute 'revoke all on function platform.ops_event_report(jsonb) from public';
    execute 'grant execute on function platform.ops_event_report(jsonb) to academy_platform_writer';
    execute 'revoke all on function platform.ops_events_sweep(integer) from public';
    execute 'grant execute on function platform.ops_events_sweep(integer) to academy_platform_writer';
  end if;
  if to_regprocedure('platform.mail_log_keep(text, jsonb)') is not null then
    execute 'revoke all on function platform.mail_log_keep(text, jsonb) from public';
    execute 'revoke all on function platform.mail_log_portal(jsonb) from public';
    execute 'grant execute on function platform.mail_log_portal(jsonb) to academy_platform_writer';
    execute 'revoke all on function platform.mail_log_sweep(integer) from public';
    execute 'grant execute on function platform.mail_log_sweep(integer) to academy_platform_writer';
    execute 'revoke all on function platform.mail_log_console(jsonb) from public';
    execute format('grant execute on function platform.mail_log_console(jsonb) to %I', '{{core_role}}');
    execute 'revoke all on function platform.mail_log_site(jsonb) from public';
    if exists (select from pg_roles where rolname = 'academy_site_reader') then
      execute 'grant execute on function platform.mail_log_site(jsonb) to academy_site_reader';
    end if;
  end if;
  if to_regprocedure('platform.ops_event_report_site(jsonb)') is not null then
    execute 'revoke all on function platform.ops_event_report_site(jsonb) from public';
    if exists (select from pg_roles where rolname = 'academy_site_reader') then
      execute 'grant execute on function platform.ops_event_report_site(jsonb) to academy_site_reader';
    end if;
  end if;
  for w in select p.oid::regprocedure as sig from pg_proc p
           where p.pronamespace = 'platform'::regnamespace and p.prosecdef and (p.proname like 'ticket%' or p.proname like 'tickets%') loop
    execute format('revoke all on function %s from public', w.sig);
    execute format('grant execute on function %s to academy_platform_writer', w.sig);
  end loop;
  execute format('grant usage, select on all sequences in schema platform to %I', '{{core_role}}');
  if to_regclass('platform.commons_proxy_uses_id_seq') is not null then
    grant usage on sequence platform.commons_proxy_uses_id_seq to academy_platform_writer;
  end if;
end $$;
