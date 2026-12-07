insert into admin.staff (id, email, name, roles, must_change_password, totp_secret, failed_logins, locked_until, disabled_at, last_login_at, created_at)
select v.id::uuid, v.email, v.name, v.roles::text[], v.pending, case when v.pending then null else r.totp_secret end, 0,
  v.locked_until, v.disabled_at, v.last_login, v.created
from (values
  ('70000000-0000-4000-8000-007000000001', 'dana.whitfield@example.org', 'Dana Whitfield', '{admin}', false, null::timestamptz, null::timestamptz, now() - interval '3 hours', now() - interval '410 days'),
  ('70000000-0000-4000-8000-007000000002', 'sam.okoro@example.org', 'Sam Okoro', '{operations}', false, null, null, now() - interval '25 minutes', now() - interval '300 days'),
  ('70000000-0000-4000-8000-007000000003', 'mei.tanaka@example.org', 'Mei Tanaka', '{operations,ai}', false, null, null, now() - interval '1 day 2 hours', now() - interval '240 days'),
  ('70000000-0000-4000-8000-007000000004', 'felix.brandt@example.org', 'Felix Brandt', '{content,reviewer}', false, null, null, now() - interval '5 hours', now() - interval '200 days'),
  ('70000000-0000-4000-8000-007000000005', 'aisha.karim@example.org', 'Aisha Karim', '{support}', false, null, null, now() - interval '2 hours', now() - interval '150 days'),
  ('70000000-0000-4000-8000-007000000006', 'hanna.lund@example.org', 'Hanna Lund', '{accounting}', false, now() + interval '11 minutes', null, now() - interval '6 days', now() - interval '120 days'),
  ('70000000-0000-4000-8000-007000000007', 'omar.reyes@example.org', 'Omar Reyes', '{auditor}', false, null, null, now() - interval '9 days', now() - interval '90 days'),
  ('70000000-0000-4000-8000-007000000008', 'lea.novak@example.org', 'Lea Novak', '{reviewer}', true, null, null, null, now() - interval '1 day'),
  ('70000000-0000-4000-8000-007000000009', 'victor.hale@example.org', 'Victor Hale', '{support}', false, null, now() - interval '20 days', now() - interval '24 days', now() - interval '330 days')
) as v(id, email, name, roles, pending, locked_until, disabled_at, last_login, created)
left join lateral (select totp_secret from admin.staff where email = 'robin.vale@example.org') r on true
on conflict do nothing;
insert into admin.passkeys (id, staff_id, credential_id, public_key, transports, name, created_at, last_used_at)
select v.id::uuid, s.id, v.credential, sha256(convert_to(v.credential, 'UTF8')), v.transports::text[], v.name, v.created, v.used
from (values
  ('70000001-0000-4000-8000-007000000001', 'robin.vale@example.org', 'hb70-cred-robin-laptop', '{internal}', 'Windows Hello on the work laptop', now() - interval '60 days', now() - interval '1 day'),
  ('70000001-0000-4000-8000-007000000002', 'robin.vale@example.org', 'hb70-cred-robin-key', '{usb,nfc}', 'Security key (blue)', now() - interval '45 days', null::timestamptz),
  ('70000001-0000-4000-8000-007000000003', 'sam.okoro@example.org', 'hb70-cred-sam-phone', '{hybrid,internal}', 'Phone', now() - interval '100 days', now() - interval '25 minutes'),
  ('70000001-0000-4000-8000-007000000004', 'felix.brandt@example.org', 'hb70-cred-felix-mac', '{internal}', 'Touch ID on the MacBook', now() - interval '80 days', now() - interval '5 hours'),
  ('70000001-0000-4000-8000-007000000005', 'felix.brandt@example.org', 'hb70-cred-felix-key', '{usb}', 'Security key', now() - interval '79 days', now() - interval '30 days')
) as v(id, email, credential, transports, name, created, used)
join admin.staff s on s.email = v.email
on conflict do nothing;
insert into admin.mcp_tokens (id, staff_id, name, token_hash, prefix, scope, created_at, last_used_at, expires_at, revoked_at)
select v.id::uuid, s.id, v.name, sha256(convert_to(v.id, 'UTF8')), v.prefix, v.scope, v.created, v.used, v.created + make_interval(days => v.days), v.revoked
from (values
  ('70000002-0000-4000-8000-007000000001', 'robin.vale@example.org', 'Claude on my laptop', 'iam_Qk3vT9', 'write', now() - interval '12 days', now() - interval '40 minutes', 30, null::timestamptz),
  ('70000002-0000-4000-8000-007000000002', 'sam.okoro@example.org', 'Night watch agent', 'iam_m2XpLa', 'read', now() - interval '20 days', now() - interval '2 hours', 90, null),
  ('70000002-0000-4000-8000-007000000003', 'omar.reyes@example.org', 'Audit notebook', 'iam_7hWc0e', 'read', now() - interval '70 days', now() - interval '45 days', 30, null),
  ('70000002-0000-4000-8000-007000000004', 'felix.brandt@example.org', 'Course review helper', 'iam_Zr84Nd', 'write', now() - interval '15 days', now() - interval '9 days', 30, now() - interval '8 days')
) as v(id, email, name, prefix, scope, created, used, days, revoked)
join admin.staff s on s.email = v.email
on conflict do nothing;
insert into admin.sessions (token_hash, staff_id, created_at, last_seen_at, expires_at, ip, user_agent, second_step_at)
select sha256(convert_to(v.k, 'UTF8')), s.id, now() - v.age, now() - interval '10 minutes', now() - v.age + interval '12 hours', v.ip, 'Mozilla/5.0', now() - v.age
from (values
  ('hb70-session-dana-1', 'dana.whitfield@example.org', interval '3 hours', '198.51.100.24'),
  ('hb70-session-sam-1', 'sam.okoro@example.org', interval '25 minutes', '198.51.100.31'),
  ('hb70-session-sam-2', 'sam.okoro@example.org', interval '4 hours', '203.0.113.77'),
  ('hb70-session-aisha-1', 'aisha.karim@example.org', interval '2 hours', '198.51.100.45')
) as v(k, email, age, ip)
join admin.staff s on s.email = v.email
on conflict do nothing;
do $$
declare
  robin uuid := (select id from admin.staff where email = 'robin.vale@example.org');
begin
  if exists (select 1 from admin.audit where detail->>'hb' = '70') or exists (select 1 from admin.audit where action = 'team_added' and detail->>'id' = '70000000-0000-4000-8000-007000000008') then
    return;
  end if;
  insert into admin.audit (at, staff_id, action, detail, ip)
  select now() - v.age, coalesce(s.id, robin), v.action, v.detail::jsonb, v.ip
  from (values
    (interval '330 days', 'robin.vale@example.org', 'team_added', '{"id":"70000000-0000-4000-8000-007000000009","email":"victor.hale@example.org","roles":["support"]}', '198.51.100.10'),
    (interval '24 days', 'victor.hale@example.org', 'login', '{"method":"totp"}', '203.0.113.19'),
    (interval '20 days', 'dana.whitfield@example.org', 'second_step_confirmed', '{"method":"totp"}', '198.51.100.24'),
    (interval '20 days' - interval '1 minute', 'dana.whitfield@example.org', 'team_disable', '{"id":"70000000-0000-4000-8000-007000000009"}', '198.51.100.24'),
    (interval '15 days', 'felix.brandt@example.org', 'mcp_token_created', '{"id":"70000002-0000-4000-8000-007000000004","name":"Course review helper","scope":"write","days":30}', '198.51.100.52'),
    (interval '12 days', 'robin.vale@example.org', 'mcp_token_created', '{"id":"70000002-0000-4000-8000-007000000001","name":"Claude on my laptop","scope":"write","days":30}', '198.51.100.10'),
    (interval '9 days', 'omar.reyes@example.org', 'login', '{"method":"totp"}', '203.0.113.40'),
    (interval '9 days' - interval '5 minutes', 'omar.reyes@example.org', 'logs_read', '{"kind":"access","searched":false}', '203.0.113.40'),
    (interval '8 days', 'felix.brandt@example.org', 'mcp_token_revoked', '{"id":"70000002-0000-4000-8000-007000000004"}', '198.51.100.52'),
    (interval '6 days', 'hanna.lund@example.org', 'login', '{"method":"passkey"}', '198.51.100.63'),
    (interval '6 days' - interval '20 minutes', 'hanna.lund@example.org', 'finance_exported', '{"from":"2026-10-01","to":"2026-10-31","rows":214}', '198.51.100.63'),
    (interval '3 days', 'mei.tanaka@example.org', 'organisation_ai_budget', '{"id":"a0000000-0000-4000-8000-000000000002","tokens":3000000}', '198.51.100.70'),
    (interval '2 days', 'aisha.karim@example.org', 'people_searched', '{"access":{"purpose":"sign_in_help","note":"","ticket":1042},"found":{"people":["c0000000-0000-4000-8000-000000000007"],"accounts":[]}}', '198.51.100.45'),
    (interval '2 days' - interval '4 minutes', 'aisha.karim@example.org', 'person_rights_viewed', '{"accountId":"b0000000-0000-4000-8000-000000000007","email":"sofia.nowak@lakeside.example.org","access":{"purpose":"sign_in_help","note":"","ticket":1042}}', '198.51.100.45'),
    (interval '1 day 2 hours', 'mei.tanaka@example.org', 'login', '{"method":"totp"}', '198.51.100.70'),
    (interval '1 day 1 hour', 'robin.vale@example.org', 'second_step_confirmed', '{"method":"passkey"}', '198.51.100.10'),
    (interval '1 day 1 hour' - interval '2 minutes', 'robin.vale@example.org', 'team_added', '{"id":"70000000-0000-4000-8000-007000000008","email":"lea.novak@example.org","roles":["reviewer"]}', '198.51.100.10'),
    (interval '1 day', 'robin.vale@example.org', 'organisation_owner_set', '{"id":"a0000000-0000-4000-8000-000000000003","person":"c0000000-0000-4000-8000-000000000008"}', '198.51.100.10'),
    (interval '7 hours', 'hanna.lund@example.org', 'login_failed', '{"failed":1,"how":"password"}', '203.0.113.88'),
    (interval '6 hours 50 minutes', 'hanna.lund@example.org', 'login_failed', '{"failed":2,"how":"code"}', '203.0.113.88'),
    (interval '6 hours', 'sam.okoro@example.org', 'restore_check_setting', '{"enabled":true,"system":"borgmatic","was":"restic"}', '198.51.100.31'),
    (interval '5 hours', 'felix.brandt@example.org', 'login', '{"method":"passkey"}', '198.51.100.52'),
    (interval '4 hours', 'sam.okoro@example.org', 'login', '{"method":"totp"}', '203.0.113.77'),
    (interval '3 hours', 'dana.whitfield@example.org', 'login', '{"method":"totp"}', '198.51.100.24'),
    (interval '2 hours', 'aisha.karim@example.org', 'login', '{"method":"totp"}', '198.51.100.45'),
    (interval '2 hours' - interval '1 minute', 'sam.okoro@example.org', 'mcp_tool', '{"tool":"server_status","tokenId":"70000002-0000-4000-8000-007000000002","outcome":"ok"}', '198.51.100.31'),
    (interval '1 hour 50 minutes', 'sam.okoro@example.org', 'mcp_tool', '{"tool":"set_relay_node_enabled","tokenId":"70000002-0000-4000-8000-007000000002","outcome":"refused"}', '198.51.100.31'),
    (interval '1 hour', 'aisha.karim@example.org', 'video_retried', '{"id":"70000003-0000-4000-8000-007000000002"}', '198.51.100.45'),
    (interval '40 minutes', 'robin.vale@example.org', 'mcp_tool', '{"tool":"platform_attention","tokenId":"70000002-0000-4000-8000-007000000001","outcome":"ok"}', '198.51.100.10'),
    (interval '38 minutes', 'robin.vale@example.org', 'mcp_tool', '{"tool":"set_organisation_ai_budget","tokenId":"70000002-0000-4000-8000-007000000001","outcome":"error","status":404}', '198.51.100.10'),
    (interval '25 minutes', 'sam.okoro@example.org', 'login', '{"method":"passkey"}', '198.51.100.31'),
    (interval '4 minutes', 'hanna.lund@example.org', 'login_failed', '{"failed":10,"how":"code"}', '203.0.113.88'),
    (interval '12 minutes', 'sam.okoro@example.org', 'operator_setting_changed', '{"key":"supportEmail"}', '198.51.100.31')
  ) as v(age, email, action, detail, ip)
  left join admin.staff s on s.email = v.email
  where coalesce(s.id, robin) is not null
  order by v.age desc;
end $$;
create function pg_temp.hb70_canonical(v jsonb) returns text language sql immutable as $$
  select case jsonb_typeof(v)
    when 'object' then '{' || coalesce((select string_agg(to_jsonb(k)::text || ':' || pg_temp.hb70_canonical(v -> k), ',' order by k collate "C") from jsonb_object_keys(v) k), '') || '}'
    when 'array' then '[' || coalesce((select string_agg(pg_temp.hb70_canonical(e), ',' order by n) from jsonb_array_elements(v) with ordinality as x(e, n)), '') || ']'
    else v::text end $$;

create function pg_temp.hb70_audit(p_tenant uuid, p_action text, p_target text, p_details jsonb, p_at timestamptz) returns void language plpgsql as $$
declare
  last_seq bigint;
  last_hash text;
  at timestamptz := date_trunc('milliseconds', p_at);
  at_text text := to_char(date_trunc('milliseconds', p_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  body text;
begin
  if p_tenant is null then
    if exists (select 1 from platform_audit_log where action = p_action and target = p_target) then return; end if;
    select seq, hash into last_seq, last_hash from platform_audit_log order by seq desc limit 1;
  else
    if exists (select 1 from audit_log where tenant_id = p_tenant and action = p_action and target = p_target) then return; end if;
    select seq, hash into last_seq, last_hash from audit_log where tenant_id = p_tenant order by seq desc limit 1;
  end if;
  last_seq := coalesce(last_seq, 0) + 1;
  last_hash := coalesce(last_hash, repeat('0', 64));
  body := pg_temp.hb70_canonical(jsonb_build_object(
    'tenantId', coalesce(p_tenant::text, 'platform'), 'seq', last_seq, 'actorId', null, 'action', p_action,
    'target', p_target, 'details', p_details, 'createdAt', at_text, 'prevHash', last_hash));
  if p_tenant is null then
    insert into platform_audit_log (seq, actor_id, action, target, details, created_at, prev_hash, hash)
    values (last_seq, null, p_action, p_target, p_details, at, last_hash, encode(sha256(convert_to(body, 'UTF8')), 'hex'));
  else
    insert into audit_log (tenant_id, seq, actor_id, action, target, details, created_at, prev_hash, hash)
    values (p_tenant, last_seq, null, p_action, p_target, p_details, at, last_hash, encode(sha256(convert_to(body, 'UTF8')), 'hex'));
  end if;
end $$;

do $$ begin
  perform pg_temp.hb70_audit(null, 'platform.notice_received', '70000009-0000-4000-8000-007000000001',
  '{"operator":"dana.whitfield@example.org","category":"copyright"}', now() - interval '150 days');
  perform pg_temp.hb70_audit(null, 'creative.settings', 'creative', '{"operator":"dana.whitfield@example.org","enabled":true}', now() - interval '140 days');
  perform pg_temp.hb70_audit(null, 'community_area_created', '70000009-0000-4000-8000-007000000002',
  '{"operator":"robin.vale@example.org","name":"Announcements"}', now() - interval '130 days');
  perform pg_temp.hb70_audit('a0000000-0000-4000-8000-000000000002', 'operator.ai_budget_set', 'a0000000-0000-4000-8000-000000000002',
  '{"operator":"mei.tanaka@example.org","tokens":3000000}', now() - interval '3 days');
  perform pg_temp.hb70_audit('a0000000-0000-4000-8000-000000000003', 'operator.set_owner', 'c0000000-0000-4000-8000-000000000008',
  '{"operator":"robin.vale@example.org","ticket":1038}', now() - interval '1 day');
  perform pg_temp.hb70_audit('a0000000-0000-4000-8000-000000000001', 'operator.run_credits_given', 'a0000000-0000-4000-8000-000000000001',
  '{"operator":"felix.brandt@example.org","runs":3}', now() - interval '5 hours');
end $$;
insert into platform_jobs (id, kind, payload, requested_by, status, result, error, error_detail, created_at, started_at, finished_at)
values
  ('70000007-0000-4000-8000-007000000001', 'set_owner', '{"tenantId":"a0000000-0000-4000-8000-000000000003","userId":"c0000000-0000-4000-8000-000000000008"}',
   'robin.vale@example.org', 'done', '{"tenantId":"a0000000-0000-4000-8000-000000000003","userId":"c0000000-0000-4000-8000-000000000008","notified":1}', null, null,
   now() - interval '1 day', now() - interval '1 day' + interval '2 seconds', now() - interval '1 day' + interval '3 seconds'),
  ('70000007-0000-4000-8000-007000000002', 'sign_out', '{"accountId":"b0000000-0000-4000-8000-000000000007"}',
   'aisha.karim@example.org', 'done', '{"sessions":2}', null, null,
   now() - interval '2 days', now() - interval '2 days' + interval '1 second', now() - interval '2 days' + interval '2 seconds'),
  ('70000007-0000-4000-8000-007000000003', 'access_link', '{"accountId":"b0000000-0000-4000-8000-000000000011"}',
   'aisha.karim@example.org', 'failed', null, 'mail_failed', 'The mail server refused the message: mailbox unavailable.',
   now() - interval '3 hours', now() - interval '3 hours' + interval '1 second', now() - interval '3 hours' + interval '6 seconds'),
  ('70000007-0000-4000-8000-007000000004', 'retry_video', '{"videoAssetId":"70000003-0000-4000-8000-007000000002"}',
   'aisha.karim@example.org', 'done', '{"status":"queued"}', null, null,
   now() - interval '1 hour', now() - interval '1 hour' + interval '1 second', now() - interval '1 hour' + interval '2 seconds'),
  ('70000007-0000-4000-8000-007000000005', 'reset_two_factor', '{"accountId":"b0000000-0000-4000-8000-000000000010"}',
   'robin.vale@example.org', 'queued', null, null, null, now() - interval '30 seconds', null, null)
on conflict do nothing;
insert into video_assets (id, tenant_id, status, original_filename, content_type, size_bytes, error, created_by, created_at, updated_at, title)
values
  ('70000003-0000-4000-8000-007000000001', 'a0000000-0000-4000-8000-000000000001', 'failed', 'forklift-safety-walkthrough.mov', 'video/quicktime', 734003200,
   'ffmpeg: Invalid data found when processing input (moov atom not found)', 'c0000000-0000-4000-8000-000000000002', now() - interval '2 days', now() - interval '2 days', 'Forklift safety: the walk-through'),
  ('70000003-0000-4000-8000-007000000002', 'a0000000-0000-4000-8000-000000000002', 'failed', 'dialogue-at-the-station.mp4', 'video/mp4', 98566144,
   'transcription: the provider answered 429 (rate limited)', 'c0000000-0000-4000-8000-000000000006', now() - interval '5 hours', now() - interval '50 minutes', 'Dialogue at the station')
on conflict do nothing;

insert into users (id, tenant_id, email, name, first_name, last_name, roles, created_at)
values
  ('70000005-0000-4000-8000-007000000001', 'a0000000-0000-4000-8000-000000000003', 'jo.brennan@brightpath.example.org', 'Jo Brennan', 'Jo', 'Brennan', '{student}', now() - interval '12 days'),
  ('70000005-0000-4000-8000-007000000002', 'a0000000-0000-4000-8000-000000000003', 'rui.santos@brightpath.example.org', 'Rui Santos', 'Rui', 'Santos', '{student}', now() - interval '11 days'),
  ('70000005-0000-4000-8000-007000000003', 'a0000000-0000-4000-8000-000000000003', 'ada.mensah@brightpath.example.org', 'Ada Mensah', 'Ada', 'Mensah', '{student}', now() - interval '9 days')
on conflict do nothing;
insert into ai_usage (tenant_id, feature, provider, model, input_tokens, output_tokens, created_at)
select 'a0000000-0000-4000-8000-000000000001', v.feature, 'anthropic', 'claude-sonnet', v.input, v.output,
  greatest(date_trunc('day', now() at time zone 'utc') at time zone 'utc', now() - v.ago)
from (values
  (70000001, 'companion', 620000, 80000, interval '3 hours'),
  (70000002, 'course_assistant', 540000, 60000, interval '2 hours'),
  (70000003, 'companion', 390000, 50000, interval '30 minutes')
) as v(id, feature, input, output, ago)
where not exists (select 1 from ai_usage u where u.tenant_id = 'a0000000-0000-4000-8000-000000000001' and u.input_tokens = v.input and u.output_tokens = v.output
  and u.created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc');

insert into outbox (id, tenant_id, type, topic, payload, created_at)
select v.id::uuid, 'a0000000-0000-4000-8000-000000000001', 'notification', 'mail', '{"template":"course_reminder"}', now() - v.ago
from (values
  ('70000006-0000-4000-8000-007000000001', interval '14 minutes'),
  ('70000006-0000-4000-8000-007000000002', interval '12 minutes'),
  ('70000006-0000-4000-8000-007000000003', interval '9 minutes')
) as v(id, ago)
on conflict do nothing;
insert into support_tickets (id, queue, subject, category, priority, status, context, created_at, updated_at)
values ('70000008-0000-4000-8000-007000000001', 'platform', 'Disk /var/lib on lab-1: 93 %', 'server', 'urgent', 'new', '{"page":"/server"}', now() - interval '50 minutes', now() - interval '50 minutes'),
       ('70000008-0000-4000-8000-007000000002', 'platform', 'Restore check REST failed: Sample files byte for byte the same', 'server', 'high', 'resolved', '{"page":"/server#restore"}', now() - interval '62 days', now() - interval '60 days')
on conflict do nothing;
insert into support_ticket_messages (id, ticket_id, side, body, created_at)
values ('70000008-0000-4000-8000-007000000011', '70000008-0000-4000-8000-007000000001', 'reporter',
  'Disk /var/lib on lab-1 is at 93 %, past the limit of 90 %. The console''s server status shows its history; this ticket hears when it is back to normal.', now() - interval '50 minutes')
on conflict do nothing;

delete from admin.server_samples where address in ('10.20.0.11', '10.20.0.21', '10.20.0.31', '10.20.0.41', '10.20.0.51');
insert into admin.server_samples (address, sampled_at, data) values
('10.20.0.11', now() - interval '2 minutes', jsonb_build_object(
  'source', 'probe', 'address', '10.20.0.11', 'host', 'app-1', 'roles', jsonb_build_array('portal', 'admin'), 'reachable', true,
  'platform', 'Debian 13', 'cpus', 8, 'load', jsonb_build_array(2.10, 2.42, 2.31), 'cpu', jsonb_build_object('busy', 0.31),
  'memory', jsonb_build_object('totalBytes', 34359738368, 'freeBytes', 14602888806),
  'disks', jsonb_build_array(jsonb_build_object('path', '/', 'totalBytes', 85899345920, 'freeBytes', 49392123904, 'fstype', 'ext4'),
                             jsonb_build_object('path', '/data', 'totalBytes', 536870912000, 'freeBytes', 311385128960, 'fstype', 'ext4')),
  'uptimeSeconds', 3888000,
  'services', jsonb_build_array(jsonb_build_object('name', 'Academy-api', 'state', 'active'), jsonb_build_object('name', 'academy-admin-api', 'state', 'active'),
    jsonb_build_object('name', 'academy-admin-web', 'state', 'active'), jsonb_build_object('name', 'nginx', 'state', 'active'),
    jsonb_build_object('name', 'clamav-daemon', 'state', 'active'), jsonb_build_object('name', 'ssh', 'state', 'active')),
  'releases', jsonb_build_array(jsonb_build_object('repo', 'portal', 'commit', '4f1c2a9e7b3d5f60a1c2e3d4b5a69788c7d6e5f4'),
                                jsonb_build_object('repo', 'admin', 'commit', '9a8b7c6d5e4f30211a2b3c4d5e6f7a8b9c0d1e2f')),
  'dataDirs', jsonb_build_array(jsonb_build_object('path', '/data', 'sizeBytes', 536870912000, 'freeBytes', 311385128960)),
  'dataFolders', jsonb_build_array(jsonb_build_object('folder', 'portal/uploads', 'bytes', 182536110080, 'onDataDir', true),
    jsonb_build_object('folder', 'portal/media', 'bytes', 40265318400, 'onDataDir', true),
    jsonb_build_object('folder', 'admin/handbook', 'bytes', 52428800, 'onDataDir', true)))),
('10.20.0.21', now() - interval '2 minutes', jsonb_build_object(
  'source', 'probe', 'address', '10.20.0.21', 'host', 'db-1', 'roles', jsonb_build_array('db'), 'reachable', true,
  'platform', 'Debian 13', 'cpus', 8, 'load', jsonb_build_array(1.20, 1.35, 1.28), 'cpu', jsonb_build_object('busy', 0.18),
  'memory', jsonb_build_object('totalBytes', 68719476736, 'freeBytes', 14431090278),
  'disks', jsonb_build_array(jsonb_build_object('path', '/', 'totalBytes', 53687091200, 'freeBytes', 37580963840, 'fstype', 'ext4'),
                             jsonb_build_object('path', '/var/lib/postgresql', 'totalBytes', 1099511627776, 'freeBytes', 692692325171, 'fstype', 'xfs')),
  'uptimeSeconds', 7776000,
  'services', jsonb_build_array(jsonb_build_object('name', 'postgresql@17-main', 'state', 'active'), jsonb_build_object('name', 'redis-server', 'state', 'active'),
    jsonb_build_object('name', 'ssh', 'state', 'active')),
  'database', jsonb_build_object('version', '17.6', 'sizeBytes', 96636764160, 'connections', 64, 'maxConnections', 300),
  'redis', jsonb_build_object('reachable', true, 'tls', true, 'error', null))),
('10.20.0.31', now() - interval '3 minutes', jsonb_build_object(
  'source', 'probe', 'address', '10.20.0.31', 'host', 'lab-1', 'roles', jsonb_build_array('lab'), 'labNode', 'lab-node-1', 'reachable', true,
  'platform', 'Debian 13', 'cpus', 16, 'load', jsonb_build_array(9.80, 10.40, 9.95), 'cpu', jsonb_build_object('busy', 0.58),
  'memory', jsonb_build_object('totalBytes', 68719476736, 'freeBytes', 24051816857),
  'disks', jsonb_build_array(jsonb_build_object('path', '/', 'totalBytes', 53687091200, 'freeBytes', 30064771072, 'fstype', 'ext4'),
                             jsonb_build_object('path', '/var/lib', 'totalBytes', 429496729600, 'freeBytes', 30064771072, 'fstype', 'xfs')),
  'uptimeSeconds', 1209600,
  'services', jsonb_build_array(jsonb_build_object('name', 'academy-lab-agent', 'state', 'active'), jsonb_build_object('name', 'containerd', 'state', 'active'),
    jsonb_build_object('name', 'docker', 'state', 'active'), jsonb_build_object('name', 'ssh', 'state', 'active')),
  'releases', jsonb_build_array(jsonb_build_object('repo', 'lab-node', 'commit', '1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e')))),
('10.20.0.41', now() - interval '2 minutes', jsonb_build_object(
  'source', 'probe', 'address', '10.20.0.41', 'host', 'live-1', 'roles', jsonb_build_array('live'), 'reachable', true,
  'platform', 'Debian 13', 'cpus', 4, 'load', jsonb_build_array(0.60, 0.72, 0.66), 'cpu', jsonb_build_object('busy', 0.12),
  'memory', jsonb_build_object('totalBytes', 17179869184, 'freeBytes', 11166914969),
  'disks', jsonb_build_array(jsonb_build_object('path', '/', 'totalBytes', 85899345920, 'freeBytes', 71940702208, 'fstype', 'ext4')),
  'uptimeSeconds', 2592000,
  'services', jsonb_build_array(jsonb_build_object('name', 'livekit', 'state', 'active'), jsonb_build_object('name', 'coturn', 'state', 'active'),
    jsonb_build_object('name', 'academy-relay', 'state', 'active'), jsonb_build_object('name', 'ssh', 'state', 'active')))),
('10.20.0.51', now() - interval '2 minutes', jsonb_build_object(
  'source', 'probe', 'address', '10.20.0.51', 'host', 'www-1', 'roles', jsonb_build_array('web'), 'reachable', true,
  'platform', 'Debian 13', 'cpus', 2, 'load', jsonb_build_array(0.15, 0.20, 0.18), 'cpu', jsonb_build_object('busy', 0.06),
  'memory', jsonb_build_object('totalBytes', 4294967296, 'freeBytes', 2147483648),
  'disks', jsonb_build_array(jsonb_build_object('path', '/', 'totalBytes', 42949672960, 'freeBytes', 31138512896, 'fstype', 'ext4')),
  'uptimeSeconds', 2592000,
  'services', jsonb_build_array(jsonb_build_object('name', 'Academy', 'state', 'active'), jsonb_build_object('name', 'nginx', 'state', 'active'),
    jsonb_build_object('name', 'ssh', 'state', 'active')),
  'releases', jsonb_build_array(jsonb_build_object('repo', 'site', 'commit', '7e6d5c4b3a2918f7e6d5c4b3a2918f7e6d5c4b3a'))));
insert into admin.server_alerts (key, host, metric, detail, value, limit_value, since, ticket_id)
values ('disk:10.20.0.31:/var/lib', 'lab-1', 'disk', '/var/lib', 0.93, 0.9, now() - interval '50 minutes', '70000008-0000-4000-8000-007000000001')
on conflict do nothing;
delete from admin.server_history where address in ('10.20.0.11', '10.20.0.21', '10.20.0.31', '10.20.0.41', '10.20.0.51');
insert into admin.server_history (address, host, sampled_at, load, memory, disk, db_size_bytes)
select h.address, h.host, t,
  greatest(0.01, h.load * (1 + 0.35 * sin(extract(epoch from t) / 13750) + 0.1 * sin(extract(epoch from t) / 1700)))::real,
  least(0.99, h.memory + 0.05 * sin(extract(epoch from t) / 21600))::real,
  least(0.99, h.disk - h.growth * extract(epoch from (now() - t)) / 2592000)::real,
  case when h.host = 'db-1' then (96636764160 - 2147483648 * extract(epoch from (now() - t)) / 2592000)::bigint end
from (values
  ('10.20.0.11', 'app-1', 0.29, 0.57, 0.42, 0.04),
  ('10.20.0.21', 'db-1', 0.16, 0.79, 0.37, 0.03),
  ('10.20.0.31', 'lab-1', 0.62, 0.62, 0.93, 0.18),
  ('10.20.0.41', 'live-1', 0.17, 0.35, 0.16, 0.01),
  ('10.20.0.51', 'www-1', 0.10, 0.50, 0.27, 0.01)
) as h(address, host, load, memory, disk, growth)
cross join lateral (
  select generate_series(now() - interval '24 hours', now() - interval '2 minutes', interval '5 minutes') as t
  union all
  select generate_series(now() - interval '30 days', now() - interval '24 hours 30 minutes', interval '1 hour')
) s;
insert into platform_settings (key, value, updated_by, updated_at)
values ('restoreCheck', jsonb_build_object('enabled', true, 'system', 'borgmatic', 'since', to_char((now() - interval '100 days') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')), null, now() - interval '6 hours')
on conflict do nothing;
insert into restore_checks (id, trigger, status, started_at, finished_at, backup_taken_at, checks, portal_commit, ticket_id, evidence_year, evidence_seq)
select v.id::uuid, v.trigger, v.status, now() - v.ago, now() - v.ago + interval '23 minutes', now() - v.ago - interval '5 hours',
  v.checks::jsonb, '4f1c2a9e7b3d5f60a1c2e3d4b5a69788c7d6e5f4', v.ticket::uuid, 0, 0
from (values
  ('70000010-0000-4000-8000-007000000003', 'manual', 'failed', interval '62 days', '70000008-0000-4000-8000-007000000002',
   '[{"key":"dump","ok":true,"detail":"1 dump"},{"key":"database","ok":true,"detail":"restored"},{"key":"files","ok":false,"detail":"18 of 20"},{"key":"cleanup","ok":true,"detail":"deleted"},{"key":"finished","ok":true,"detail":"yes"}]'),
  ('70000010-0000-4000-8000-007000000002', 'timer', 'passed', interval '32 days', null,
   '[{"key":"dump","ok":true,"detail":"1 dump"},{"key":"database","ok":true,"detail":"restored"},{"key":"files","ok":true,"detail":"20 of 20"},{"key":"cleanup","ok":true,"detail":"deleted"},{"key":"finished","ok":true,"detail":"yes"}]'),
  ('70000010-0000-4000-8000-007000000001', 'timer', 'passed', interval '2 days', null,
   '[{"key":"dump","ok":true,"detail":"1 dump"},{"key":"database","ok":true,"detail":"restored"},{"key":"schema","ok":true,"detail":"0512"},{"key":"tables","ok":true,"detail":"412 tables"},{"key":"rows","ok":true,"detail":"9 of 9"},{"key":"files","ok":true,"detail":"20 of 20"},{"key":"age","ok":true,"detail":"5 h"},{"key":"cleanup","ok":true,"detail":"deleted"},{"key":"finished","ok":true,"detail":"yes"}]')
) as v(id, trigger, status, ago, ticket, checks)
order by v.ago desc
on conflict do nothing;
