insert into platform_providers (id, position, name, legal_name, address, country, area, purpose, transfer, retention_days,
  no_training, privacy_url, in_privacy, active, dpa_sub_processor, dpa_service, dpa_location, dpa_when, dpa_since, note, created_at, updated_at)
values
  ('5e000000-0000-4000-8000-003500000001', 1, 'Northbay Cloud', 'Northbay Cloud SAS', '12 rue des Docks, 59000 Lille, France', 'FR', 'hosting',
   '{"en":"Runs the servers, the database and the stored files of the platform.","de":"Betreibt die Server, die Datenbank und die gespeicherten Dateien der Plattform."}',
   'eea', null, false, 'https://northbay.example.com/privacy', true, true, true, 'Servers, database and file storage', 'France (EU)', null, (current_date - 400), null, now() - interval '400 days', now() - interval '20 days'),
  ('5e000000-0000-4000-8000-003500000002', 2, 'Keyvault EU', 'Northbay Cloud SAS', '12 rue des Docks, 59000 Lille, France', 'FR', 'hosting',
   '{"en":"Keeps the key that signs AI-made files; the key never leaves it."}',
   'eea', 0, false, 'https://northbay.example.com/privacy', true, true, true, 'Key management for Content Credentials', 'France (EU)', 'When AI-made files are signed', (current_date - 60), 'Same contract as the hosting.', now() - interval '60 days', now() - interval '60 days'),
  ('5e000000-0000-4000-8000-003500000003', 1, 'Postwise', 'Postwise Mail GmbH', 'Hafenstraße 4, 20457 Hamburg, Germany', 'DE', 'email',
   '{"en":"Delivers the platform''s emails: sign-in links, invitations and notices."}',
   'eea', 30, false, 'https://postwise.example.com/privacy', true, true, true, 'Email delivery', 'Germany (EU)', null, (current_date - 300), null, now() - interval '300 days', now() - interval '90 days'),
  ('5e000000-0000-4000-8000-003500000004', 1, 'Meridian AI', 'Meridian AI SAS', '8 avenue de l''Opéra, 75001 Paris, France', 'FR', 'ai_language',
   '{"en":"Answers learners'' and trainers'' questions and drafts course material.","fr":"Répond aux questions des apprenants et des formateurs et prépare le matériel de cours."}',
   'eea', 30, true, 'https://meridian-ai.example.com/privacy', true, true, true, 'AI language model', 'France (EU)', 'When an organisation uses the platform''s AI', (current_date - 200), null, now() - interval '200 days', now() - interval '10 days'),
  ('5e000000-0000-4000-8000-003500000005', 2, 'Lumen Models', 'Lumen Models Inc.', '500 Market Street, San Francisco, CA 94105, USA', 'US', 'ai_language',
   '{"en":"Runs the AI models an organisation chooses for its own key."}',
   'dpf_scc', 30, true, 'https://lumen-models.example.com/privacy', true, true, false, null, null, null, null, 'Only with the organisation''s own key: not a sub-processor of ours.', now() - interval '150 days', now() - interval '40 days'),
  ('5e000000-0000-4000-8000-003500000006', 1, 'Clearvoice', 'Clearvoice Oy', 'Satamakatu 3, 00160 Helsinki, Finland', 'FI', 'speech',
   '{"en":"Turns speech into text in live sessions and reads lessons aloud."}',
   'eea', 0, true, 'https://clearvoice.example.com/privacy', true, true, true, 'Speech recognition and speech synthesis', 'Finland (EU)', 'In live sessions with captions, and for read-aloud', (current_date - 120), null, now() - interval '120 days', now() - interval '30 days'),
  ('5e000000-0000-4000-8000-003500000007', 1, 'Wordbridge', 'Wordbridge Translation BV', 'Keizersgracht 100, 1015 AA Amsterdam, Netherlands', 'NL', 'translation',
   '{"en":"Translates course texts and legal texts on request."}',
   'eea', 0, true, 'https://wordbridge.example.com/privacy', true, true, false, null, null, null, null, null, now() - interval '180 days', now() - interval '180 days'),
  ('5e000000-0000-4000-8000-003500000008', 1, 'Tallypay', 'Tallypay Payments UAB', 'Gedimino pr. 20, 01103 Vilnius, Lithuania', 'LT', 'payments',
   '{"en":"Takes card and bank payments for courses and Pro."}',
   'eea', null, false, 'https://tallypay.example.com/privacy', true, true, false, null, null, null, null, 'Its own controller for the payment data.', now() - interval '250 days', now() - interval '25 days'),
  ('5e000000-0000-4000-8000-003500000009', 1, 'Countly Stats', 'Countly Stats OÜ', 'Narva mnt 7, 10117 UTC, Estonia', 'EE', 'statistics',
   '{"en":"Counts visits to the website after consent, without cookies of third parties."}',
   'eea', 395, false, 'https://countly-stats.example.com/privacy', true, true, false, null, null, null, null, null, now() - interval '90 days', now() - interval '90 days'),
  ('5e000000-0000-4000-8000-003500000010', 2, 'Pixelmint', 'Pixelmint Ltd', '1 Canal Street, Manchester M1 3HE, United Kingdom', 'GB', 'ai_pictures',
   '{"en":"Made course covers from a description."}',
   'adequacy', 30, false, 'https://pixelmint.example.com/privacy', true, false, false, null, null, null, null, 'Replaced in October; kept on record.', now() - interval '320 days', now() - interval '45 days'),
  ('5e000000-0000-4000-8000-003500000011', 1, 'Canvasly', 'Canvasly SAS', '3 quai Saint-Antoine, 69002 Lyon, France', 'FR', 'ai_pictures',
   '{"en":"Makes course covers and slide pictures from a description."}',
   'eea', 0, true, 'https://canvasly.example.com/privacy', true, true, true, 'AI pictures', 'France (EU)', 'When a course cover or slide picture is made', (current_date - 45), null, now() - interval '45 days', now() - interval '45 days'),
  ('5e000000-0000-4000-8000-003500000012', 1, 'Opensign ID', 'Opensign ID AB', 'Kungsgatan 9, 111 43 Stockholm, Sweden', 'SE', 'sign_in',
   '{"en":"Lets people sign in with an account they already have."}',
   'eea', 0, false, 'https://opensign.example.com/privacy', false, true, false, null, null, null, null, 'Not in the privacy policy: named in the sign-in notice instead.', now() - interval '70 days', now() - interval '70 days')
on conflict do nothing;

insert into companion_catalog_state (id, version) values (true, 14) on conflict (id) do nothing;
insert into authority_orders (id, kind, received_at, authority, member_state, legal_basis, reference, items, deadline_at, status,
  action_taken, action_at, answer, answered_at, person_informed_at, person_not_informed_reason, person_inform_after, notes, created_at, updated_at)
values
  ('5e000000-0000-4000-8000-003500000101', 'content', now() - interval '1 day', 'Consumer Protection and Technical Regulatory Authority', 'EE',
   'Art. 9 Regulation (EU) 2022/2065; national consumer protection law', 'TTJA 7.2-4/26-118',
   'https://portal.academy.example.com/catalogue/courses/quick-loans-masterclass', now() + interval '2 days', 'open',
   '', null, '', null, null, '', null, 'Course of an external organisation; check with support who sells it.', now() - interval '1 day', now() - interval '20 hours'),
  ('5e000000-0000-4000-8000-003500000102', 'information', now() - interval '24 days', 'Federal Criminal Police Office', 'DE',
   'Art. 10 Regulation (EU) 2022/2065; § 100k StPO', 'SO 41-2026-0973',
   'Account of the seller of the course "Fast Track Trading" (one account)', now() - interval '10 days', 'done',
   'Name, email and sign-in times of the one account named, nothing beyond it.', now() - interval '20 days',
   'Sent the three data points asked for by email to the address in the order.', now() - interval '20 days',
   null, '', now() + interval '60 days', '', now() - interval '24 days', now() - interval '20 days'),
  ('5e000000-0000-4000-8000-003500000103', 'art18', now() - interval '45 days', 'Police and Border Guard Board', 'EE',
   '', 'PPA-26-55120', 'Message in the community board of Lakeside Language School', null, 'done',
   'Message hidden, account suspended, content and data kept.', now() - interval '45 days', '', null,
   null, 'Agreed with the police not to tell the person while they investigate.', null, 'Called the duty officer, then sent the template by email.', now() - interval '45 days', now() - interval '44 days')
on conflict do nothing;
insert into dsa_recipient_months (month, recipients, outside_eu, unknown, excluded, computed_at)
select (date_trunc('month', now()) - make_interval(months => m))::date, r, o, u, x,
  date_trunc('month', now()) - make_interval(months => m - 1) + interval '1 hour'
from (values (7, 1180, 40, 22, 9), (6, 1342, 45, 25, 9), (5, 1497, 51, 27, 10), (4, 1655, 58, 31, 11),
             (3, 1802, 63, 30, 11), (2, 1968, 70, 34, 12), (1, 2131, 77, 36, 12)) as v(m, r, o, u, x)
on conflict do nothing;
insert into mail_settings (id, route, smtp_host, smtp_port, smtp_tls, smtp_user, from_address, from_name,
  answers_mode, answers_address, inbound_authserv_id, maildir_path, updated_at)
values (true, 'smtp', '127.0.0.1', 25, 'none', '', 'no-reply@academy.example.com', 'Academy',
  'maildir', 'support@answers.academy.example.com', 'answers.academy.example.com', '/var/mail/academy/Maildir', now() - interval '6 days')
on conflict (id) do nothing;
insert into mail_senders (app, route, last_ok_at, last_error, last_error_at, reported_at) values
  ('console', 'smtp', now() - interval '35 minutes', null, null, now() - interval '35 minutes'),
  ('portal', 'smtp', now() - interval '4 minutes', 'connect ECONNREFUSED 127.0.0.1:25', now() - interval '3 days', now() - interval '4 minutes')
on conflict (app) do update set route = excluded.route, last_ok_at = excluded.last_ok_at, last_error = excluded.last_error,
  last_error_at = excluded.last_error_at, reported_at = excluded.reported_at
where mail_senders.reported_at is null;
insert into mail_answers_state (id, checked_at, taken, refused, error) values (true, now() - interval '40 seconds', 3, 1, null)
on conflict (id) do update set checked_at = excluded.checked_at, taken = excluded.taken, refused = excluded.refused
where mail_answers_state.checked_at is null;
insert into legal_documents (key, source, termly_id, sync, default_language, checked_at, check_error, updated_at) values
  ('imprint', 'own', null, true, 'en', null, null, now() - interval '30 days'),
  ('terms', 'termly', '7b1e4c2a-35d0-4f6e-9a11-003500000201', true, 'en', now() - interval '3 hours', null, now() - interval '60 days'),
  ('sales', 'own', null, true, 'en', null, null, now() - interval '20 days'),
  ('privacy', 'termly', '7b1e4c2a-35d0-4f6e-9a11-003500000202', true, 'en', now() - interval '3 hours', null, now() - interval '60 days'),
  ('withdrawal', 'own', null, true, 'de', null, null, now() - interval '50 days'),
  ('cookies', 'termly', '7b1e4c2a-35d0-4f6e-9a11-003500000203', false, 'en', now() - interval '2 days', 'Termly answered 404: no published policy with this id', now() - interval '40 days')
on conflict (key) do nothing;
insert into legal_document_texts (termly_id, locale, locales, name, document_version, released_at, html, content_hash, fetched_at, checked_at)
select v.termly_id::uuid, 'en', '{en,de}', v.name, v.version, now() - v.released, '<h1>' || v.name || '</h1><p>Made-up text for the handbook.</p>', v.hash,
  now() - v.fetched, now() - interval '3 hours'
from (values
  ('7b1e4c2a-35d0-4f6e-9a11-003500000201', 'Terms of Use', 6, interval '75 days', interval '75 days', '1111111111111111111111111111111111111111111111111111111111110035'),
  ('7b1e4c2a-35d0-4f6e-9a11-003500000202', 'Privacy Policy', 11, interval '18 days', interval '18 days', '2222222222222222222222222222222222222222222222222222222222220035'),
  ('7b1e4c2a-35d0-4f6e-9a11-003500000203', 'Cookie Policy', 3, interval '120 days', interval '90 days', '3333333333333333333333333333333333333333333333333333333333330035')
) as v(termly_id, name, version, released, fetched, hash)
where not exists (select 1 from legal_document_texts x where x.content_hash = v.hash);
insert into platform_legal_texts (key, language, title, markdown, translated_from, updated_at) values
  ('imprint', 'en', 'Imprint', E'## Operator\n\n{company}  \n{address}\n\nEmail: {email}  \nPhone: {phone}', null, now() - interval '30 days'),
  ('imprint', 'de', 'Impressum', E'## Betreiber\n\n{company}  \n{address}\n\nE-Mail: {email}  \nTelefon: {phone}', 'en', now() - interval '30 days'),
  ('imprint', 'fr', 'Mentions légales', E'## Exploitant\n\n{company}  \n{address}\n\nCourriel : {email}', 'en', now() - interval '30 days'),
  ('sales', 'en', 'Terms of sale', E'## Scope\n\nThese terms apply to every purchase of {product} on this platform.', null, now() - interval '20 days'),
  ('withdrawal', 'de', 'Widerrufsbelehrung', E'## Widerrufsrecht\n\nSie haben das Recht, binnen vierzehn Tagen ohne Angabe von Gründen diesen Vertrag zu widerrufen. Widerruf: {cancelUrl}', null, now() - interval '50 days')
on conflict do nothing;
insert into platform_proxies (id, name, enabled, proxy_url, proxy_host, monthly_requests, position, updated_at) values
  ('5e000000-0000-4000-8000-003500000301', 'Relaybright EU', true, '\x00', 'gw.relaybright.example.com:8080', 2000, 1, now() - interval '50 days'),
  ('5e000000-0000-4000-8000-003500000302', 'Hopline residential', true, '\x00', 'proxy.hopline.example.com:3128', 500, 2, now() - interval '20 days'),
  ('5e000000-0000-4000-8000-003500000303', 'Spare (old provider)', false, '\x00', '203.0.113.40:8000', 1000, 3, now() - interval '90 days')
on conflict do nothing;
insert into platform_proxy_settings (id, areas, updated_at) values (true, '{commons,materials}', now() - interval '50 days')
on conflict (id) do nothing;
insert into platform_proxy_uses (at, host, url, reason, outcome, proxy_id, area)
select now() - v.ago, v.host, v.url, v.reason, v.outcome, v.proxy::uuid, v.area
from (values
  (interval '25 minutes', 'www.wikipedia.org', 'https://www.wikipedia.org/robots.txt', 'check', 'HTTP 200, 2.1 KB in 640 ms', '5e000000-0000-4000-8000-003500000301', 'commons'),
  (interval '2 hours', 'shop.example.com', 'https://shop.example.com/products/whiteboard-markers-12', '403 from the server''s address', 'HTTP 200 through the proxy', '5e000000-0000-4000-8000-003500000301', 'materials'),
  (interval '5 hours', 'docs.example.org', 'https://docs.example.org/handbook/safety-at-work.pdf', '429 from the server''s address', 'HTTP 200 through the proxy', '5e000000-0000-4000-8000-003500000301', 'commons'),
  (interval '1 day', 'images.example.com', 'https://images.example.com/catalogue/flipchart-paper.jpg', 'timeout from the server''s address', 'HTTP 403 through the proxy too', '5e000000-0000-4000-8000-003500000302', 'materials'),
  (interval '3 days', 'research.example.org', 'https://research.example.org/papers/learning-at-work', '403 from the server''s address', 'HTTP 200 through the proxy', '5e000000-0000-4000-8000-003500000302', 'commons')
) as v(ago, host, url, reason, outcome, proxy, area)
where not exists (select 1 from platform_proxy_uses u where u.url = v.url and u.proxy_id = v.proxy::uuid);
insert into relay_nodes (id, name, region, public_url, capacity, public_key, enabled, version, active_sessions, last_seen_at, created_at) values
  ('5e000000-0000-4000-8000-003500000401', 'relay-main-1', 'eu-west', 'wss://relay1.academy.example.com', 200,
   'MCowBQYDK2VwAyEAq0Wk8n5c1Jm2s7vXo4Lr9tBfYhE3uPzN6dGa0035aaaa', true, '2026.11.27', 3, now() + interval '1 year', now() - interval '80 days'),
  ('5e000000-0000-4000-8000-003500000402', 'relay-par-2', 'eu-central', 'wss://relay2.academy.example.com', 100,
   'MCowBQYDK2VwAyEAr1Xl9o6d2Kn3t8wYp5Ms0uCgZiF4vQaO7eHb1035bbbb', false, '2026.11.20', 0, now() - interval '3 days', now() - interval '30 days')
on conflict do nothing;
insert into relay_sessions (id, node_id, tenant_id, user_id, provider, mode, upstream_host, connect_by, max_seconds, created_at, connected_at, ended_at, seconds, end_reason)
select v.id::uuid, '5e000000-0000-4000-8000-003500000401', v.tenant::uuid, v.usr::uuid, v.provider, v.mode, 'live.provider.example.com',
  now() - v.ago + interval '1 minute', 3600, now() - v.ago, now() - v.ago + interval '3 seconds',
  case when v.secs is null then null else now() - v.ago + make_interval(secs => v.secs) end, v.secs, v.ending
from (values
  ('5e000000-0000-4000-8000-003500000411', 'a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000007', 'openai', 'live_conversation', interval '6 minutes', null::int, null::text),
  ('5e000000-0000-4000-8000-003500000412', 'a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000003', 'mistral', 'live_transcription', interval '14 minutes', null, null),
  ('5e000000-0000-4000-8000-003500000413', null, 'c0000000-0000-4000-8000-000000000011', 'openai', 'live_conversation', interval '2 minutes', null, null),
  ('5e000000-0000-4000-8000-003500000414', 'a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000005', 'openai', 'live_conversation', interval '2 hours', 1260, 'client_closed'),
  ('5e000000-0000-4000-8000-003500000415', 'a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000004', 'liveavatar', 'live_avatar', interval '5 hours', 540, 'time'),
  ('5e000000-0000-4000-8000-003500000416', 'a0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000009', 'mistral', 'live_transcription', interval '9 hours', 75, 'upstream_error'),
  ('5e000000-0000-4000-8000-003500000417', null, 'c0000000-0000-4000-8000-000000000012', 'openai', 'live_conversation', interval '20 hours', 900, 'client_gone')
) as v(id, tenant, usr, provider, mode, ago, secs, ending)
on conflict do nothing;

insert into rtc_targets (id, kind, name, urls, api_url, api_key, username, secret, deployment, state, region, note,
  probed_at, probe_ok, probe_ms, probe_error, probe_rooms, probe_participants, created_at, updated_at) values
  ('5e000000-0000-4000-8000-003500000501', 'livekit', 'rtc-main-1', '{wss://rtc1.academy.example.com}', 'http://10.0.0.21:7880', 'APIk3yMain1', null, '\x00',
   'standalone', 'active', 'eu-west', 'The media server of its own since November.', now() + interval '1 year', true, 38, null, 4, 27, now() - interval '25 days', now() - interval '25 days'),
  ('5e000000-0000-4000-8000-003500000502', 'livekit', 'rtc-portal-old', '{wss://rtc.academy.example.com}', null, 'APIk3yOld', null, '\x00',
   'standalone', 'draining', 'eu-west', 'LiveKit beside the portal: being moved out.', now() + interval '1 year', true, 12, null, 1, 3, now() - interval '200 days', now() - interval '2 hours'),
  ('5e000000-0000-4000-8000-003500000503', 'turn', 'turn-main-1', '{turns:turn1.academy.example.com:5349?transport=tcp,turn:turn1.academy.example.com:3478?transport=udp}', null, null, null, '\x00',
   'standalone', 'active', 'eu-west', '', now() + interval '1 year', true, 21, null, null, null, now() - interval '25 days', now() - interval '25 days'),
  ('5e000000-0000-4000-8000-003500000504', 'ice', 'turn-hosted-backup', '{turns:global.turn.example.net:443?transport=tcp}', null, null, 'academy-backup', null,
   'standalone', 'off', null, 'A hosted TURN service, kept for an emergency.', null, null, null, null, null, null, now() - interval '120 days', now() - interval '25 days')
on conflict do nothing;
insert into platform_settings (key, value) values ('rtcTargets', jsonb_build_object('since', (now() - interval '25 days')::text, 'by', 'handbook'))
on conflict (key) do nothing;
insert into platform_content_credentials_settings (id, mode, key_source, compress, ingest_signed, updated_at, loaded_for, loaded_at,
  key_protection, time_stamps_missed, status_at, samples_requested_at, samples_made_at)
values (true, 'test', 'server', true, false, now() - interval '2 days', now() - interval '2 days', now() - interval '2 days',
  'software key on the portal''s server', 0, now() - interval '1 minute', now() - interval '1 day', now() - interval '1 day' + interval '40 seconds')
on conflict (id) do nothing;
insert into platform_content_credentials_samples (format, media_type, data, bytes, outcome, state, signer, says_ai, time_stamped, version, error, made_at)
select v.format, v.media, null, v.bytes, v.outcome, v.state, v.signer, v.ai, v.stamped, '1.4.0', v.err, now() - interval '1 day' + interval '40 seconds'
from (values
  ('png', 'image/png', 18432, 'ours', 'unrecognised', 'Academy test signer', true, false, null::text),
  ('jpeg', 'image/jpeg', 21504, 'ours', 'unrecognised', 'Academy test signer', true, false, null),
  ('mp4', 'video/mp4', 96256, 'ours', 'unrecognised', 'Academy test signer', true, false, null),
  ('mp3', 'audio/mpeg', 30720, 'ours', 'unrecognised', 'Academy test signer', true, false, null),
  ('wav', 'audio/wav', 44160, 'ours', 'unrecognised', 'Academy test signer', true, false, null),
  ('pdf', 'application/pdf', 12288, 'ours', 'unrecognised', 'Academy test signer', true, false, null),
  ('m4a', 'audio/mp4', 28672, 'ours', 'unrecognised', 'Academy test signer', true, false, null),
  ('png-upload', 'image/png', 19456, 'ours', 'unrecognised', 'Academy test signer', true, false, null),
  ('jpeg-derived', 'image/jpeg', 22528, 'ours', 'unrecognised', 'Academy test signer', true, false, null)
) as v(format, media, bytes, outcome, state, signer, ai, stamped, err)
where not exists (select 1 from platform_content_credentials_samples s where s.format = v.format);
insert into content_credentials_log (at, kind, generator, media_type, bytes, came_state, came_signer, came_ai, outcome, reason, mode, key_source)
select now() - v.ago, v.kind, v.gen, v.media, v.bytes, v.came, v.signer, v.ai, v.outcome, v.reason, 'test', 'server'
from (values
  (interval '12 minutes', 'cover', 'canvasly', 'image/png', 412000, 'none', null::text, null::boolean, 'ours', null::text),
  (interval '40 minutes', 'slide', 'canvasly', 'image/png', 288000, 'none', null, null, 'ours', null),
  (interval '2 hours', 'slide', 'lumen-models', 'image/png', 301000, 'trusted', 'Lumen Models Inc.', true, 'provider', null),
  (interval '3 hours', 'lessonAudio', 'clearvoice', 'audio/mpeg', 1840000, 'none', null, null, 'ours', null),
  (interval '6 hours', 'avatarVideo', 'presenter-studio', 'video/mp4', 18400000, 'unrecognised', 'Presenter Studio', true, 'provider-unrecognised', null),
  (interval '20 hours', 'narration', 'clearvoice', 'audio/mpeg', 2210000, 'none', null, null, 'ours', null),
  (interval '2 days', 'upload', 'upload', 'image/jpeg', 640000, 'invalid', null, null, 'provider-invalid', null),
  (interval '4 days', 'cover', 'canvasly', 'image/png', 398000, 'none', null, null, 'ours', null),
  (interval '6 days', 'readAloud', 'clearvoice', 'audio/mpeg', 520000, 'none', null, null, 'ours', null)
) as v(ago, kind, gen, media, bytes, came, signer, ai, outcome, reason)
where not exists (select 1 from content_credentials_log l where l.generator = v.gen and l.bytes = v.bytes);
insert into maintenance_windows (id, starts_at, planned_end_at, reason, public_note, short_notice, announced_at, announced_by, locked_at, locked_by,
  testing_since, test_accounts, ended_at, ended_by, cancelled_at, cancelled_by, created_by, created_at, updated_at) values
  ('5e000000-0000-4000-8000-003500000601', date_trunc('hour', now()) + interval '5 days 2 hours', date_trunc('hour', now()) + interval '5 days 3 hours 30 minutes',
   'Move the portal''s database to PostgreSQL 17 on the new database server; restore check before opening again.',
   '{"en":"The Academy is closed for an update of its database. Please save your work before.","de":"Die Academy ist für ein Update ihrer Datenbank geschlossen. Bitte speichern Sie vorher Ihre Arbeit."}',
   null, null, null, null, null, null, '{}', null, null, null, null, 'Robin Vale', now() - interval '1 hour', now() - interval '1 hour'),
  ('5e000000-0000-4000-8000-003500000602', now() - interval '12 days', now() - interval '12 days' + interval '90 minutes',
   'Portal update with the new lab images; backup first.',
   '{"en":"The Academy is closed for an update."}',
   null, now() - interval '15 days', 'Robin Vale', null, null, now() - interval '12 days' + interval '50 minutes', '{}',
   now() - interval '12 days' + interval '75 minutes', 'Robin Vale', null, null, 'Robin Vale', now() - interval '16 days', now() - interval '12 days'),
  ('5e000000-0000-4000-8000-003500000603', now() - interval '30 days', now() - interval '30 days' + interval '2 hours',
   'Planned server move; postponed by the provider.', '{}', null, now() - interval '34 days', 'Robin Vale', null, null, null, '{}',
   null, null, now() - interval '32 days', 'Robin Vale', 'Robin Vale', now() - interval '35 days', now() - interval '32 days')
on conflict do nothing;
insert into maintenance_backups (id, window_id, status, started_at, finished_at, location, size_bytes, checksum, commits) values
  ('5e000000-0000-4000-8000-003500000611', '5e000000-0000-4000-8000-003500000602', 'done', now() - interval '12 days' + interval '6 minutes',
   now() - interval '12 days' + interval '19 minutes', '/var/backups/academy/maintenance/handbook-example', 7340032000,
   '9d4e2f71c0a35b8e6f1d2c3b4a5968778695a4b3c2d1e0f9a8b7c6d5e4f30035', '{}')
on conflict do nothing;
insert into maintenance_notices (window_id, account_id, kind, sent_at)
select '5e000000-0000-4000-8000-003500000602', a.id, 'announced', now() - interval '15 days'
from accounts a where a.id::text like 'b0000000-0000-4000-8000-%'
on conflict do nothing;
insert into maintenance_notices (window_id, account_id, kind, sent_at)
select '5e000000-0000-4000-8000-003500000603', a.id, k.kind, now() - k.ago
from accounts a, (values ('announced', interval '34 days'), ('cancelled', interval '32 days')) as k(kind, ago)
where a.id::text like 'b0000000-0000-4000-8000-%'
on conflict do nothing;
insert into live_sessions (id, tenant_id, title, status, scheduled_start, host_id, duration_minutes, created_at)
values ('5e000000-0000-4000-8000-003500000621', 'a0000000-0000-4000-8000-000000000001', 'Forklift safety: questions and answers', 'scheduled',
  date_trunc('hour', now()) + interval '5 days 2 hours 30 minutes', 'c0000000-0000-4000-8000-000000000002', 45, now() - interval '9 days')
on conflict do nothing;
