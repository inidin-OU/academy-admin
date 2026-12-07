insert into accounts (id, email, name, created_at, tenant_id)
values ('b0000000-0000-4000-8000-004000000001', 'felix.brandt@harbour.example.org', 'Felix Brandt', now() - interval '4 days', 'a0000000-0000-4000-8000-000000000001')
on conflict do nothing;

insert into users (id, tenant_id, email, name, first_name, last_name, roles, account_id, external, joined_at, created_at, last_sign_in_at)
values
  ('c0000000-0000-4000-8000-004000000001', 'a0000000-0000-4000-8000-000000000002', 'ines.costa@example.com', 'Inês Costa', 'Inês', 'Costa', '{student}', 'b0000000-0000-4000-8000-000000000011', true, now() - interval '40 days', now() - interval '40 days', now() - interval '3 hours'),
  ('c0000000-0000-4000-8000-004000000002', 'a0000000-0000-4000-8000-000000000001', 'felix.brandt@harbour.example.org', 'Felix Brandt', 'Felix', 'Brandt', '{student}', 'b0000000-0000-4000-8000-004000000001', false, null, now() - interval '4 days', null)
on conflict do nothing;

insert into user_identities (id, provider, subject, email, account_id, created_at)
values
  ('a1000000-0000-4000-8000-004000000001', 'microsoft', 'ms-harbour-0001', 'mara.lindqvist@harbour.example.org', 'b0000000-0000-4000-8000-000000000001', now() - interval '200 days'),
  ('a1000000-0000-4000-8000-004000000002', 'google', 'g-lakeside-0005', 'elena.rossi@lakeside.example.org', 'b0000000-0000-4000-8000-000000000005', now() - interval '110 days')
on conflict do nothing;
update accounts set totp_enabled_at = now() - interval '70 days'
  where id in ('b0000000-0000-4000-8000-000000000010', 'b0000000-0000-4000-8000-000000000012') and totp_enabled_at is null;
insert into support_tickets (id, number, tenant_id, reporter_account_id, reporter_user_id, queue, escalated_at, subject, category, priority, status, context, created_at, updated_at, first_response_at, resolved_at, rating, rating_comment, rated_at, merged_into)
overriding system value values
  ('e1000000-0000-4000-8000-004000000001', 4001, 'a0000000-0000-4000-8000-000000000002', null, 'c0000000-0000-4000-8000-000000000005', 'platform', null,
    'Two-step sign-in lost after a phone change', 'access', 'high', 'open', '{"page": "/settings/security"}', now() - interval '26 hours', now() - interval '3 hours', now() - interval '24 hours', null, null, null, null, null),
  ('e1000000-0000-4000-8000-004000000002', 4002, 'a0000000-0000-4000-8000-000000000003', null, 'c0000000-0000-4000-8000-000000000008', 'platform', null,
    'October invoice shows our old VAT number', 'billing', 'normal', 'waiting', '{"page": "/admin/billing"}', now() - interval '3 days', now() - interval '1 day', now() - interval '2 days', null, null, null, null, null),
  ('e1000000-0000-4000-8000-004000000003', 4003, 'a0000000-0000-4000-8000-000000000001', null, 'c0000000-0000-4000-8000-000000000001', 'platform', null,
    'SCORM import stops at 80 %', 'problem', 'normal', 'new', '{"page": "/admin/courses/import"}', now() - interval '11 hours', now() - interval '11 hours', null, null, null, null, null, null),
  ('e1000000-0000-4000-8000-004000000004', 4004, null, 'b0000000-0000-4000-8000-000000000010', null, 'platform', null,
    'My certificate does not show my name', 'question', 'low', 'new', '{"page": "/learn/certificates"}', now() - interval '5 hours', now() - interval '2 hours', null, null, null, null, null, null),
  ('e1000000-0000-4000-8000-004000000005', 4005, 'a0000000-0000-4000-8000-000000000001', null, 'c0000000-0000-4000-8000-000000000003', 'platform', now() - interval '2 hours',
    'Lab environment does not start', 'problem', 'normal', 'new', '{"page": "/learn/lab"}', now() - interval '20 hours', now() - interval '2 hours', null, null, null, null, null, null),
  ('e1000000-0000-4000-8000-004000000006', 4006, null, 'b0000000-0000-4000-8000-000000000011', null, 'platform', null,
    'A platform account restricted processing', 'privacy', 'normal', 'new', '{}', now() - interval '3 days', now() - interval '3 days', null, null, null, null, null, null),
  ('e1000000-0000-4000-8000-004000000007', 4007, null, 'b0000000-0000-4000-8000-000000000012', null, 'platform', null,
    'I was signed out and did not ask for it', 'complaint', 'high', 'open', '{"page": "/help"}', now() - interval '6 hours', now() - interval '1 hour', now() - interval '4 hours', null, null, null, null, null),
  ('e1000000-0000-4000-8000-004000000008', 4008, 'a0000000-0000-4000-8000-000000000002', null, 'c0000000-0000-4000-8000-000000000007', 'platform', null,
    'Reported message: “You will regret this”', 'report', 'high', 'new', '{}', now() - interval '90 minutes', now() - interval '90 minutes', null, null, null, null, null, null),
  ('e1000000-0000-4000-8000-004000000009', 4009, null, null, null, 'platform', null,
    'Disk of the web server above 90 %', 'server', 'urgent', 'resolved', '{}', now() - interval '4 days', now() - interval '4 days' + interval '3 hours', now() - interval '4 days' + interval '20 minutes', now() - interval '4 days' + interval '3 hours', null, null, null, null),
  ('e1000000-0000-4000-8000-004000000010', 4010, null, 'b0000000-0000-4000-8000-000000000010', null, 'platform', null,
    'Password reset email does not arrive', 'access', 'normal', 'resolved', '{"page": "/login"}', now() - interval '12 days', now() - interval '10 days', now() - interval '12 days' + interval '2 hours', now() - interval '11 days', 5, 'Quick and friendly, thank you.', now() - interval '10 days', null),
  ('e1000000-0000-4000-8000-004000000011', 4011, null, 'b0000000-0000-4000-8000-000000000010', null, 'platform', null,
    'Name on the certificate', 'question', 'low', 'closed', '{"page": "/learn/certificates"}', now() - interval '4 hours', now() - interval '2 hours', null, now() - interval '2 hours', null, null, null, 'e1000000-0000-4000-8000-004000000004'),
  ('e1000000-0000-4000-8000-004000000012', 4012, null, 'b0000000-0000-4000-8000-000000000012', null, 'platform', null,
    'Please send me a copy of my data', 'data_request', 'normal', 'open', '{"page": "/account/data"}', now() - interval '2 days', now() - interval '1 day', now() - interval '1 day', null, null, null, null, null)
on conflict do nothing;

insert into support_ticket_messages (id, ticket_id, author_account_id, author_user_id, side, body, internal, created_at)
values
  ('e2000000-0000-4000-8000-004000000001', 'e1000000-0000-4000-8000-004000000001', 'b0000000-0000-4000-8000-000000000005', 'c0000000-0000-4000-8000-000000000005', 'reporter',
    'I changed my phone last week and the authenticator app did not move with it. I can no longer sign in as our school''s administrator, and I have no recovery codes left. Can you help?', false, now() - interval '26 hours'),
  ('e2000000-0000-4000-8000-004000000002', 'e1000000-0000-4000-8000-004000000001', null, null, 'platform',
    'Thank you, Elena. Before we reset the second step we have to be sure it is you. Please reply from your school address and tell us the name of the last course you published.', false, now() - interval '24 hours'),
  ('e2000000-0000-4000-8000-004000000003', 'e1000000-0000-4000-8000-004000000001', 'b0000000-0000-4000-8000-000000000005', 'c0000000-0000-4000-8000-000000000005', 'reporter',
    'Sure. The last one was “Italian for travellers, A2”. Screenshot of the error attached.', false, now() - interval '20 hours'),
  ('e2000000-0000-4000-8000-004000000004', 'e1000000-0000-4000-8000-004000000001', null, null, 'platform',
    'Course name matches the catalogue. Pieter de Vries (trainer at Lakeside) confirmed by phone that Elena asked. OK to reset.', true, now() - interval '3 hours'),
  ('e2000000-0000-4000-8000-004000000005', 'e1000000-0000-4000-8000-004000000002', 'b0000000-0000-4000-8000-000000000008', 'c0000000-0000-4000-8000-000000000008', 'reporter',
    'Our October invoice still shows the VAT number we had before the merger. Could you send a corrected invoice?', false, now() - interval '3 days'),
  ('e2000000-0000-4000-8000-004000000006', 'e1000000-0000-4000-8000-004000000002', null, null, 'platform',
    'We can correct it. Please enter the new VAT number under Manage → Organisation → Billing first and tell us when it is done.', false, now() - interval '2 days'),
  ('e2000000-0000-4000-8000-004000000007', 'e1000000-0000-4000-8000-004000000003', 'b0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', 'reporter',
    'Importing our forklift safety package stops at 80 % every time, without an error message. The file is 180 MB.', false, now() - interval '11 hours'),
  ('e2000000-0000-4000-8000-004000000008', 'e1000000-0000-4000-8000-004000000004', 'b0000000-0000-4000-8000-000000000010', null, 'reporter',
    'I finished “Excel basics” but the certificate says “Learner” instead of my name.', false, now() - interval '5 hours'),
  ('e2000000-0000-4000-8000-004000000009', 'e1000000-0000-4000-8000-004000000005', 'b0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000003', 'reporter',
    'The lab of lesson 4 has been loading for ten minutes. Yesterday it worked.', false, now() - interval '20 hours'),
  ('e2000000-0000-4000-8000-004000000010', 'e1000000-0000-4000-8000-004000000005', 'b0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', 'organisation',
    'We tried with two other learners: same problem. It looks like the platform''s lab, so we hand it on.', false, now() - interval '2 hours'),
  ('e2000000-0000-4000-8000-004000000011', 'e1000000-0000-4000-8000-004000000006', 'b0000000-0000-4000-8000-000000000011', null, 'reporter',
    'The account restricted the processing of its data (Art. 18 GDPR): AI processing, evaluating learning, reminders and notifications. Ground: accuracy contested.', false, now() - interval '3 days'),
  ('e2000000-0000-4000-8000-004000000012', 'e1000000-0000-4000-8000-004000000007', 'b0000000-0000-4000-8000-000000000012', null, 'reporter',
    'I got an email that support signed me out everywhere. I never asked for that.', false, now() - interval '6 hours'),
  ('e2000000-0000-4000-8000-004000000013', 'e1000000-0000-4000-8000-004000000007', null, null, 'platform',
    'Thank you for telling us. We are checking who did it and why, and will answer today.', false, now() - interval '4 hours'),
  ('e2000000-0000-4000-8000-004000000014', 'e1000000-0000-4000-8000-004000000008', 'b0000000-0000-4000-8000-000000000007', 'c0000000-0000-4000-8000-000000000007', 'reporter',
    'A message reported in the portal. Reason given: threatening.', false, now() - interval '90 minutes'),
  ('e2000000-0000-4000-8000-004000000015', 'e1000000-0000-4000-8000-004000000009', null, null, 'reporter',
    'The web server''s disk is 91 % full.', false, now() - interval '4 days'),
  ('e2000000-0000-4000-8000-004000000016', 'e1000000-0000-4000-8000-004000000010', 'b0000000-0000-4000-8000-000000000010', null, 'reporter',
    'I asked for a password reset three times and nothing arrives.', false, now() - interval '12 days'),
  ('e2000000-0000-4000-8000-004000000017', 'e1000000-0000-4000-8000-004000000010', null, null, 'platform',
    'Your mail provider held our emails back. We emailed you an access link instead; please check the spam folder too.', false, now() - interval '12 days' + interval '2 hours'),
  ('e2000000-0000-4000-8000-004000000018', 'e1000000-0000-4000-8000-004000000004', 'b0000000-0000-4000-8000-000000000010', null, 'reporter',
    'Sorry, I opened a second ticket about this by mistake.', false, now() - interval '4 hours'),
  ('e2000000-0000-4000-8000-004000000019', 'e1000000-0000-4000-8000-004000000012', 'b0000000-0000-4000-8000-000000000012', null, 'reporter',
    'Under the GDPR I would like a copy of all data you hold about me.', false, now() - interval '2 days'),
  ('e2000000-0000-4000-8000-004000000020', 'e1000000-0000-4000-8000-004000000012', null, null, 'platform',
    'You can download it yourself under My account → My data → Download. If anything is missing there, tell us what.', false, now() - interval '1 day')
on conflict do nothing;

insert into support_ticket_files (id, ticket_id, message_id, filename, content_type, size_bytes, storage_key, created_at)
values ('e3000000-0000-4000-8000-004000000001', 'e1000000-0000-4000-8000-004000000001', 'e2000000-0000-4000-8000-004000000003',
  'sign-in-error.png', 'image/png', 184320, 'tickets/handbook/sign-in-error.png', now() - interval '20 hours')
on conflict do nothing;

insert into support_ticket_events (ticket_id, actor_account_id, actor_user_id, kind, value, created_at)
select e.ticket_id::uuid, e.actor::uuid, null, e.kind, e.value, now() - e.ago::interval
from (values
  ('e1000000-0000-4000-8000-004000000001', 'b0000000-0000-4000-8000-000000000005', 'opened', 'platform', '26 hours'),
  ('e1000000-0000-4000-8000-004000000001', null, 'status', 'open', '24 hours'),
  ('e1000000-0000-4000-8000-004000000001', null, 'priority', 'high', '24 hours'),
  ('e1000000-0000-4000-8000-004000000002', 'b0000000-0000-4000-8000-000000000008', 'opened', 'platform', '3 days'),
  ('e1000000-0000-4000-8000-004000000002', null, 'status', 'open', '2 days'),
  ('e1000000-0000-4000-8000-004000000002', null, 'status', 'waiting', '2 days'),
  ('e1000000-0000-4000-8000-004000000003', 'b0000000-0000-4000-8000-000000000001', 'opened', 'platform', '11 hours'),
  ('e1000000-0000-4000-8000-004000000004', 'b0000000-0000-4000-8000-000000000010', 'opened', 'platform', '5 hours'),
  ('e1000000-0000-4000-8000-004000000004', null, 'merged', '4011', '2 hours'),
  ('e1000000-0000-4000-8000-004000000005', 'b0000000-0000-4000-8000-000000000003', 'opened', 'organisation', '20 hours'),
  ('e1000000-0000-4000-8000-004000000005', 'b0000000-0000-4000-8000-000000000001', 'assigned', 'b0000000-0000-4000-8000-000000000001', '19 hours'),
  ('e1000000-0000-4000-8000-004000000005', 'b0000000-0000-4000-8000-000000000001', 'escalated', null, '2 hours'),
  ('e1000000-0000-4000-8000-004000000006', null, 'opened', 'platform', '3 days'),
  ('e1000000-0000-4000-8000-004000000007', 'b0000000-0000-4000-8000-000000000012', 'opened', 'platform', '6 hours'),
  ('e1000000-0000-4000-8000-004000000007', null, 'status', 'open', '4 hours'),
  ('e1000000-0000-4000-8000-004000000008', null, 'opened', 'platform', '90 minutes'),
  ('e1000000-0000-4000-8000-004000000009', null, 'opened', 'platform', '4 days'),
  ('e1000000-0000-4000-8000-004000000009', null, 'status', 'resolved', '3 days 21 hours'),
  ('e1000000-0000-4000-8000-004000000010', 'b0000000-0000-4000-8000-000000000010', 'opened', 'platform', '12 days'),
  ('e1000000-0000-4000-8000-004000000010', null, 'status', 'resolved', '11 days'),
  ('e1000000-0000-4000-8000-004000000010', 'b0000000-0000-4000-8000-000000000010', 'rated', '5', '10 days'),
  ('e1000000-0000-4000-8000-004000000011', 'b0000000-0000-4000-8000-000000000010', 'opened', 'platform', '4 hours'),
  ('e1000000-0000-4000-8000-004000000011', null, 'merged', '4004', '2 hours'),
  ('e1000000-0000-4000-8000-004000000012', 'b0000000-0000-4000-8000-000000000012', 'opened', 'platform', '2 days'),
  ('e1000000-0000-4000-8000-004000000012', null, 'status', 'open', '1 day')
) as e(ticket_id, actor, kind, value, ago)
where not exists (select 1 from support_ticket_events x where x.ticket_id = e.ticket_id::uuid);
insert into ticket_assignments (ticket_id, staff_id, assigned_at)
select 'e1000000-0000-4000-8000-004000000001', s.id, now() - interval '24 hours'
from (select id from admin.staff where roles && array['admin', 'support']::text[] order by created_at limit 1) s
on conflict do nothing;

insert into support_canned_replies (id, tenant_id, title, body, created_at)
values
  ('e4000000-0000-4000-8000-004000000001', null, 'Second step: check who it is',
    'Before we reset the second step we have to be sure it is you. Please reply from the address of your account and tell us the name of the last course you took or published.', now() - interval '90 days'),
  ('e4000000-0000-4000-8000-004000000002', null, 'Mail held back by the provider',
    'Some mail providers hold our emails back at first. Please check the spam folder; we have also emailed you a one-time access link.', now() - interval '60 days'),
  ('e4000000-0000-4000-8000-004000000003', null, 'Copy of your data',
    'You can download a copy of your data yourself under My account → My data → Download. If anything is missing there, tell us what.', now() - interval '30 days')
on conflict do nothing;
insert into person_rights (account_id, restricted_at, restriction_ground, restriction_purposes, profiling_objected_at, updated_at)
values
  ('b0000000-0000-4000-8000-000000000011', date_trunc('second', now() - interval '3 days'), 'accuracy', '{ai,evaluation,reminders}', null, now() - interval '3 days'),
  ('b0000000-0000-4000-8000-000000000004', null, null, null, now() - interval '20 days', now() - interval '20 days'),
  ('b0000000-0000-4000-8000-000000000007', date_trunc('second', now() - interval '9 days'), 'objection', '{ai}', now() - interval '9 days', now() - interval '9 days')
on conflict do nothing;

insert into person_restriction_exceptions (id, account_id, tenant_id, restriction_since, purpose, basis, reason, decided_by_operator, created_at)
select 'b1000000-0000-4000-8000-004000000001', r.account_id, null, r.restricted_at, 'evaluation', 'legal_claims',
  'Her final assessment is the evidence in an open dispute about the course fee; the result must stay usable until it is settled.', 'Robin Vale', now() - interval '1 day'
from person_rights r where r.account_id = 'b0000000-0000-4000-8000-000000000011'
on conflict do nothing;
insert into person_restriction_exceptions (id, account_id, tenant_id, restriction_since, purpose, basis, reason, decided_by_user, created_at)
select 'b1000000-0000-4000-8000-004000000002', r.account_id, 'a0000000-0000-4000-8000-000000000002', r.restricted_at, 'ai', 'consent',
  'Sofia asked us to keep the speaking practice with the AI tutor running for her exam.', 'c0000000-0000-4000-8000-000000000005', now() - interval '8 days'
from person_rights r where r.account_id = 'b0000000-0000-4000-8000-000000000007'
on conflict do nothing;

insert into person_consents (id, tenant_id, user_id, kind, text_version, text_hash, locale, given_at, given_via, withdrawn_at, withdrawn_via)
values
  ('b2000000-0000-4000-8000-004000000001', 'a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-004000000001', 'keep_recordings', '2026-09', repeat('a', 64), 'pt', now() - interval '38 days', 'learning', null, null),
  ('b2000000-0000-4000-8000-004000000002', 'a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-004000000001', 'course_recommendations', '2026-06', repeat('b', 64), 'pt', now() - interval '40 days', 'booking', now() - interval '35 days', 'replaced'),
  ('b2000000-0000-4000-8000-004000000003', 'a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-004000000001', 'course_recommendations', '2026-10', repeat('c', 64), 'pt', now() - interval '35 days', 'account', now() - interval '6 days', 'unsubscribe_link'),
  ('b2000000-0000-4000-8000-004000000004', 'a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000006', 'trainer_listing', '2026-09', repeat('d', 64), 'en', now() - interval '90 days', 'account', null, null),
  ('b2000000-0000-4000-8000-004000000005', 'a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000006', 'photo_public', '2026-09', repeat('e', 64), 'en', now() - interval '90 days', 'account', null, null),
  ('b2000000-0000-4000-8000-004000000006', 'a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000007', 'keep_recordings', '2026-09', repeat('f', 64), 'pl', now() - interval '50 days', 'learning', null, null),
  ('b2000000-0000-4000-8000-004000000007', 'a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002', 'trainer_listing', '2026-09', repeat('1', 64), 'en', now() - interval '150 days', 'account', null, null),
  ('b2000000-0000-4000-8000-004000000008', 'a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000003', 'organisation_offers', 'unrecorded', null, 'en', now() - interval '140 days', 'migration', now() - interval '20 days', 'unproven'),
  ('b2000000-0000-4000-8000-004000000009', 'a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000004', 'course_recommendations', '2026-10', repeat('2', 64), 'pt', now() - interval '12 days', 'account', null, null),
  ('b2000000-0000-4000-8000-004000000010', 'a0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000009', 'photo_public', '2026-09', repeat('3', 64), 'en', now() - interval '25 days', 'account', now() - interval '10 days', 'person')
on conflict do nothing;

insert into person_rights_notices (id, account_id, tenant_id, user_id, change, fields, ticket_id, created_at)
values
  ('b3000000-0000-4000-8000-004000000001', 'b0000000-0000-4000-8000-000000000011', null, null, 'restricted', '{}', 'e1000000-0000-4000-8000-004000000006', now() - interval '3 days'),
  ('b3000000-0000-4000-8000-004000000002', 'b0000000-0000-4000-8000-000000000011', 'a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-004000000001', 'restricted', '{}', null, now() - interval '3 days'),
  ('b3000000-0000-4000-8000-004000000003', 'b0000000-0000-4000-8000-000000000011', 'a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-004000000001', 'rectified', '{name}', null, now() - interval '30 days')
on conflict do nothing;

insert into person_rights_events (id, account_id, kind, ground, purposes, tenant_id, by_platform, created_at)
values
  ('b4000000-0000-4000-8000-004000000001', 'b0000000-0000-4000-8000-000000000011', 'restricted', 'accuracy', '{ai,evaluation}', null, false, now() - interval '3 days'),
  ('b4000000-0000-4000-8000-004000000002', 'b0000000-0000-4000-8000-000000000011', 'restriction_changed', 'accuracy', '{ai,evaluation,reminders}', null, false, now() - interval '2 days'),
  ('b4000000-0000-4000-8000-004000000003', 'b0000000-0000-4000-8000-000000000011', 'exception_granted', null, '{evaluation}', null, true, now() - interval '1 day'),
  ('b4000000-0000-4000-8000-004000000004', 'b0000000-0000-4000-8000-000000000004', 'profiling_objected', null, null, null, false, now() - interval '20 days'),
  ('b4000000-0000-4000-8000-004000000005', 'b0000000-0000-4000-8000-000000000007', 'restricted', 'objection', '{ai}', null, false, now() - interval '9 days'),
  ('b4000000-0000-4000-8000-004000000006', 'b0000000-0000-4000-8000-000000000007', 'exception_granted', null, '{ai}', 'a0000000-0000-4000-8000-000000000002', false, now() - interval '8 days')
on conflict do nothing;
insert into content_notices (id, ref, source, reporter_account_id, reporter_name, reporter_email, reporter_locale, item_kind, item_id, item_label, item_link, item_excerpt,
  tenant_id, affected_account_id, affected_user_id, ground, category, explanation, good_faith, received_at, handler, escalated_at, receipt_sent_at, status, decided_at, decision, reporter_told_at, entered_by, created_at)
overriding system value values
  ('f1000000-0000-4000-8000-004000000001', 4001, 'portal', 'b0000000-0000-4000-8000-000000000010', '', null, 'en', 'community_post', 'f9000000-0000-4000-8000-004000000003', 'Post in “Show and tell”',
    '/community/t/f9200000-0000-4000-8000-004000000002', 'Nobody asked for your opinion. Post that again and you will regret it.',
    null, 'b0000000-0000-4000-8000-000000000012', null, 'terms', 'terms_harassment', 'This reply threatens me after I shared my project. It is the second time.', true,
    now() - interval '7 hours', 'platform', null, now() - interval '7 hours', 'open', null, null, null, null, now() - interval '7 hours'),
  ('f1000000-0000-4000-8000-004000000002', 4002, 'email', null, 'Hanna Lehtinen', 'hanna.lehtinen@example.com', 'en', 'course', 'f9000000-0000-4000-8000-004000000001', 'Photography basics',
    'https://portal.example.org/courses/f9000000-0000-4000-8000-004000000001', null,
    null, null, null, 'illegal', 'illegal_intellectual_property', 'Lesson 3 of this course uses twelve of my photographs without permission. I hold the copyright; the originals are on my website.', true,
    now() - interval '2 days', 'platform', null, now() - interval '2 days', 'open', null, null, null, 'Robin Vale', now() - interval '2 days'),
  ('f1000000-0000-4000-8000-004000000003', 4003, 'portal', 'b0000000-0000-4000-8000-000000000011', '', null, 'pt', 'lesson', 'f9000000-0000-4000-8000-004000000002', 'Earn 5,000 € a month with day trading',
    '/learn/f9000000-0000-4000-8000-004000000009/f9000000-0000-4000-8000-004000000002', null,
    'a0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000008', 'c0000000-0000-4000-8000-000000000008', 'terms', 'terms_misleading', 'The lesson promises guaranteed income and asks learners to send money to a private account.', true,
    now() - interval '9 days', 'platform', now() - interval '2 days', now() - interval '9 days', 'open', null, null, null, null, now() - interval '9 days'),
  ('f1000000-0000-4000-8000-004000000004', 4004, 'portal', 'b0000000-0000-4000-8000-000000000004', '', null, 'en', 'video', 'f9000000-0000-4000-8000-004000000004', 'Warehouse walkthrough',
    '/videos/f9000000-0000-4000-8000-004000000004', null,
    'a0000000-0000-4000-8000-000000000001', null, 'c0000000-0000-4000-8000-000000000002', 'illegal', 'illegal_privacy', 'The video shows colleagues'' faces and a list of home addresses on the whiteboard. Nobody was asked.', true,
    now() - interval '2 days', 'organisation', null, now() - interval '2 days', 'open', null, null, null, null, now() - interval '2 days'),
  ('f1000000-0000-4000-8000-004000000005', 4005, 'portal', 'b0000000-0000-4000-8000-000000000007', '', null, 'pl', 'presentation', 'f9000000-0000-4000-8000-004000000005', 'Spanish verbs, week 6',
    '/presentations/f9000000-0000-4000-8000-004000000005', null,
    'a0000000-0000-4000-8000-000000000002', null, 'c0000000-0000-4000-8000-000000000006', 'terms', 'terms_spam', 'Every slide ends with an advert for a private tutoring site.', true,
    now() - interval '1 day', 'organisation', null, now() - interval '1 day', 'open', null, null, null, null, now() - interval '1 day'),
  ('f1000000-0000-4000-8000-004000000006', 4006, 'portal', 'b0000000-0000-4000-8000-000000000011', '', null, 'pt', 'message', 'f9000000-0000-4000-8000-004000000006', 'Message',
    null, 'You will regret this. I know where you study.',
    null, 'b0000000-0000-4000-8000-000000000012', null, 'terms', 'terms_harassment', 'He keeps writing to me after I asked him to stop.', true,
    now() - interval '6 days', 'platform', null, now() - interval '6 days', 'decided', now() - interval '5 days', 'account_restricted', now() - interval '5 days', null, now() - interval '6 days'),
  ('f1000000-0000-4000-8000-004000000007', 4007, 'portal', 'b0000000-0000-4000-8000-000000000009', '', null, 'en', 'creative_artifact', 'f9000000-0000-4000-8000-004000000007', 'Poster draft',
    '/creative/f9000000-0000-4000-8000-004000000007', null,
    'a0000000-0000-4000-8000-000000000002', null, 'c0000000-0000-4000-8000-000000000007', 'terms', 'terms_inappropriate', 'The poster looks offensive to me.', true,
    now() - interval '14 days', 'organisation', null, now() - interval '14 days', 'decided', now() - interval '12 days', 'no_action', now() - interval '12 days', null, now() - interval '14 days'),
  ('f1000000-0000-4000-8000-004000000008', 4008, 'portal', 'b0000000-0000-4000-8000-000000000003', '', null, 'en', 'course_file', 'f9000000-0000-4000-8000-004000000008', 'Forklift manual (scan).pdf',
    '/courses/f9000000-0000-4000-8000-004000000010/files/f9000000-0000-4000-8000-004000000008', null,
    'a0000000-0000-4000-8000-000000000001', null, 'c0000000-0000-4000-8000-000000000002', 'illegal', 'illegal_intellectual_property', 'This is the manufacturer''s whole paid manual, scanned.', true,
    now() - interval '20 days', 'organisation', null, now() - interval '20 days', 'decided', now() - interval '18 days', 'removed', now() - interval '18 days', null, now() - interval '20 days')
on conflict do nothing;

insert into statements_of_reasons (id, ref, account_id, user_id, tenant_id, decided_by, actor_user_id, operator, action, item_kind, item_id, item_label, facts, ground, rule, until, notice_id,
  automated_detection, automated_decision, created_at, sent_at, send_attempts, undeliverable)
overriding system value values
  ('f3000000-0000-4000-8000-004000000001', 4001, 'b0000000-0000-4000-8000-000000000012', null, null, 'platform', null, 'Robin Vale', 'account_restricted', 'message', 'f9000000-0000-4000-8000-004000000006', 'Message',
    'You sent repeated threatening messages to another learner after she asked you to stop. You can''t post or send messages for 14 days.', 'terms', 'Terms of use § 5', now() + interval '9 days', 'f1000000-0000-4000-8000-004000000006',
    false, false, now() - interval '5 days', now() - interval '5 days', 1, false),
  ('f3000000-0000-4000-8000-004000000002', 4002, null, 'c0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'organisation', 'c0000000-0000-4000-8000-000000000001', null, 'content_removed', 'course_file', 'f9000000-0000-4000-8000-004000000008', 'Forklift manual (scan).pdf',
    'The file is a complete copy of the manufacturer''s paid manual, shared without a licence.', 'law', 'Copyright Act § 13', null, 'f1000000-0000-4000-8000-004000000008',
    false, false, now() - interval '18 days', now() - interval '18 days', 1, false),
  ('f3000000-0000-4000-8000-004000000003', 4003, 'b0000000-0000-4000-8000-000000000012', null, null, 'platform', null, null, 'content_hidden', 'community_post', 'f9000000-0000-4000-8000-004000000011', 'Post in “Getting started”',
    'A community moderator hid the post: it insulted another member.', 'terms', 'Terms of use § 5', null, null,
    false, false, now() - interval '30 days', null, 3, false),
  ('f3000000-0000-4000-8000-004000000004', 4004, null, null, 'a0000000-0000-4000-8000-000000000002', 'platform', null, 'Robin Vale', 'visibility_restricted', 'organisation_mascot', null, 'Picture emoji.wink of the mascot “Pip”',
    'The winking picture shows the figure making a rude hand gesture, which breaks the terms for content shown to learners.', 'terms', 'Terms of use § 7', null, null,
    false, false, now() - interval '2 days', null, 0, false),
  ('f3000000-0000-4000-8000-004000000005', 4005, 'b0000000-0000-4000-8000-000000000012', null, null, 'platform', null, 'Robin Vale', 'muted', 'community_post', null, 'Show and tell',
    'Muted in “Show and tell” for 7 days after repeated personal attacks.', 'terms', 'Terms of use § 5', now() + interval '5 days', null,
    false, false, now() - interval '2 days', now() - interval '2 days', 1, false),
  ('f3000000-0000-4000-8000-004000000006', 4006, null, 'c0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000002', 'organisation', null, null, 'video_hidden', 'video', null, 'Class recording, 14 October',
    'A learner withdrew her consent to being filmed; the recording is hidden.', 'law', 'GDPR Art. 7(3)', null, null,
    false, false, now() - interval '25 days', null, 5, true)
on conflict do nothing;

insert into content_notice_decisions (id, notice_id, decided_by, actor_user_id, actor_account_id, operator, decision, facts, ground, rule, automated, statement_id, created_at)
values
  ('f2000000-0000-4000-8000-004000000001', 'f1000000-0000-4000-8000-004000000006', 'platform', null, null, 'Robin Vale', 'account_restricted',
    'You sent repeated threatening messages to another learner after she asked you to stop. You can''t post or send messages for 14 days.', 'terms', 'Terms of use § 5', false, 'f3000000-0000-4000-8000-004000000001', now() - interval '5 days'),
  ('f2000000-0000-4000-8000-004000000002', 'f1000000-0000-4000-8000-004000000007', 'organisation', 'c0000000-0000-4000-8000-000000000005', null, null, 'no_action',
    'The poster is a satirical drawing for the class''s debate unit. It breaks no rule.', null, '', false, null, now() - interval '12 days'),
  ('f2000000-0000-4000-8000-004000000003', 'f1000000-0000-4000-8000-004000000008', 'organisation', 'c0000000-0000-4000-8000-000000000001', null, null, 'removed',
    'The file is a complete copy of the manufacturer''s paid manual, shared without a licence.', 'law', 'Copyright Act § 13', false, 'f3000000-0000-4000-8000-004000000002', now() - interval '18 days')
on conflict do nothing;

insert into account_moderation (id, account_id, kind, facts, ground, rule, until, notice_id, statement_id, operator, created_at, lifted_at, lifted_by, lift_note)
values
  ('f4000000-0000-4000-8000-004000000001', 'b0000000-0000-4000-8000-000000000012', 'restricted',
    'You sent repeated threatening messages to another learner after she asked you to stop. You can''t post or send messages for 14 days.', 'terms', 'Terms of use § 5', now() + interval '9 days',
    'f1000000-0000-4000-8000-004000000006', 'f3000000-0000-4000-8000-004000000001', 'Robin Vale', now() - interval '5 days', null, null, null),
  ('f4000000-0000-4000-8000-004000000002', 'b0000000-0000-4000-8000-000000000012', 'suspended',
    'Several accounts were signed in from this account at once and sent the same advert.', 'terms', 'Terms of use § 4', now() - interval '50 days',
    null, null, 'Robin Vale', now() - interval '60 days', now() - interval '58 days', 'Robin Vale', 'The account had been taken over; the owner secured it.')
on conflict do nothing;
insert into community_areas (id, kind, title, description, moderators_post, questions, position, archived, created_at)
values
  ('f9100000-0000-4000-8000-004000000001', 'general', 'Announcements', 'News from the platform team.', true, false, 0, false, now() - interval '200 days'),
  ('f9100000-0000-4000-8000-004000000002', 'general', 'Getting started', 'Questions about learning on the platform.', false, true, 1, false, now() - interval '200 days'),
  ('f9100000-0000-4000-8000-004000000003', 'general', 'Show and tell', 'Share what you built in a course.', false, false, 2, false, now() - interval '150 days'),
  ('f9100000-0000-4000-8000-004000000004', 'general', 'Beta feedback', 'Feedback from the closed beta.', false, false, 3, true, now() - interval '300 days')
on conflict do nothing;

insert into community_topics (id, area_id, title, author_id, posts, last_post_at, created_at)
values
  ('f9200000-0000-4000-8000-004000000001', 'f9100000-0000-4000-8000-004000000002', 'Where do I find my certificates?', 'b0000000-0000-4000-8000-000000000011', 3, now() - interval '1 day', now() - interval '3 days'),
  ('f9200000-0000-4000-8000-004000000002', 'f9100000-0000-4000-8000-004000000003', 'My first spreadsheet dashboard', 'b0000000-0000-4000-8000-000000000010', 4, now() - interval '7 hours', now() - interval '2 days'),
  ('f9200000-0000-4000-8000-004000000003', 'f9100000-0000-4000-8000-004000000001', 'New: courses in Estonian', null, 1, now() - interval '10 days', now() - interval '10 days')
on conflict do nothing;

insert into community_posts (id, topic_id, author_id, body, hidden, created_at)
values
  ('f9300000-0000-4000-8000-004000000001', 'f9200000-0000-4000-8000-004000000002', 'b0000000-0000-4000-8000-000000000010', 'Here is the dashboard I made in lesson 6. Feedback welcome!', false, now() - interval '2 days'),
  ('f9300000-0000-4000-8000-004000000002', 'f9200000-0000-4000-8000-004000000002', 'b0000000-0000-4000-8000-000000000012', 'Nobody asked for your opinion. Post that again and you will regret it.', false, now() - interval '7 hours'),
  ('f9300000-0000-4000-8000-004000000003', 'f9200000-0000-4000-8000-004000000001', 'b0000000-0000-4000-8000-000000000012', 'Buy cheap certificates at certs-fast.example.com, no course needed!', false, now() - interval '1 day')
on conflict do nothing;

insert into community_reports (id, post_id, reporter_id, reason, created_at, notice_id)
values
  ('f9400000-0000-4000-8000-004000000001', 'f9300000-0000-4000-8000-004000000002', 'b0000000-0000-4000-8000-000000000010', 'Threat after I shared my project', now() - interval '7 hours', 'f1000000-0000-4000-8000-004000000001'),
  ('f9400000-0000-4000-8000-004000000002', 'f9300000-0000-4000-8000-004000000003', 'b0000000-0000-4000-8000-000000000011', 'Spam: sells fake certificates', now() - interval '20 hours', null)
on conflict do nothing;

insert into community_mutes (area_id, account_id, until, reason, created_at)
values ('f9100000-0000-4000-8000-004000000003', 'b0000000-0000-4000-8000-000000000012', now() + interval '5 days', 'Repeated personal attacks', now() - interval '2 days')
on conflict do nothing;

insert into community_moderators (account_id, granted_at)
values ('b0000000-0000-4000-8000-000000000010', now() - interval '40 days')
on conflict do nothing;
insert into platform_retention_plan (kind, position, period_hours, period_days, period_months, counted_from, notice_days, action, done_by, basis) values
  ('inactive_accounts', 1, null, null, 24, 'last_sign_in', 30, 'erase', 'sweep',
    'Storage limitation (Art. 5(1)(e) GDPR): a free account nobody signed in to for 24 months is erased like a deletion by the person, after an email 30 days before. Signing in starts the period again. Organisations'' accounts are theirs.'),
  ('accounting_records', 2, null, null, 84, 'financial_year_end', null, 'lock_then_delete', 'sweep',
    'applicable accounting requirements § 12: source documents seven years from the end of the financial year (Art. 17(3)(b) GDPR). Records of erased people and organisations are moved to the locked accounting archive, readable only for accounting; then deleted.'),
  ('server_logs', 3, null, 30, null, 'created', null, 'delete', 'server',
    'Server and access logs (journald, nginx) for security and fault finding (Art. 6(1)(f), Art. 32 GDPR); rotated by the server.'),
  ('ai_usage', 4, null, null, 13, 'created', null, 'delete', 'sweep',
    'Records of AI calls the platform served (provider, model, tokens, cost; no content), for costs and limits a year back.'),
  ('companion_conversations', 5, null, null, null, null, null, 'with_account', 'person',
    'Kept in the person''s encrypted vault until they delete them, at most until the account is erased.'),
  ('support_tickets', 6, null, null, 36, 'closed', null, 'delete', 'sweep',
    'Three years after closing, the limitation period for claims (General Part of the Civil Code Act § 146); with their attachments. The platform''s queue; an organisation''s queue is the organisation''s.'),
  ('declarations', 7, null, null, 36, 'received', null, 'delete', 'sweep',
    'Declarations to cancel or withdraw: three years, the limitation period for claims (General Part of the Civil Code Act § 146).'),
  ('backups', 8, null, null, 12, 'created', null, 'overwrite', 'backups',
    'Backups only to recover from a fault, at most 12 months; erasures are run again after a restore.'),
  ('account_erasure', 9, 48, null, null, 'request', null, 'erase', 'erasure',
    'An account is erased at once when the person deletes it, at the latest within 48 hours, and finally: accounts never go to a trash.')
on conflict do nothing;

insert into platform_retention_runs (id, day, started_at, finished_at, counts, forecast, failed)
select ('c1000000-0000-4000-8000-00400000000' || n)::uuid, current_date - n, date_trunc('day', now()) - make_interval(days => n) + interval '3 hours 10 minutes',
  date_trunc('day', now()) - make_interval(days => n) + interval '3 hours 12 minutes',
  case n
    when 0 then '{"inactive_accounts": 1, "inactive_accounts_notified": 2, "accounting_records": 0, "ai_usage": 812, "support_tickets": 3, "declarations": 0}'
    when 2 then '{"inactive_accounts": 0, "inactive_accounts_notified": 1, "accounting_records": 0, "ai_usage": 0, "support_tickets": 0, "declarations": 0}'
    else '{"inactive_accounts": 0, "inactive_accounts_notified": 0, "accounting_records": 0, "ai_usage": 640, "support_tickets": 1, "declarations": 0}'
  end::jsonb,
  jsonb_build_object(
    'inactive_accounts', jsonb_build_object('dueNow', 0, 'within30Days', 2, 'nextAt', to_char(now() + interval '6 days', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'notified', 3, 'toNotify30Days', 4),
    'accounting_records', jsonb_build_object('dueNow', 0, 'within30Days', 0, 'nextAt', '2033-01-01T00:00:00Z'),
    'ai_usage', jsonb_build_object('dueNow', 0, 'within30Days', 18420, 'nextAt', to_char(now() + interval '1 day', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
    'support_tickets', jsonb_build_object('dueNow', 0, 'within30Days', 7, 'nextAt', to_char(now() + interval '3 days', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
    'declarations', jsonb_build_object('dueNow', 0, 'within30Days', 0, 'nextAt', null)),
  case when n = 3 then '{ai_usage}'::text[] else '{}'::text[] end
from generate_series(0, 5) n
on conflict do nothing;
insert into erasure_log (id, kind, tenant_id, user_id, account_id, erased_at)
values
  ('c2000000-0000-4000-8000-004000000001', 'account', null, null, 'c0400000-0000-4000-8000-004000000101', now() - interval '3 days'),
  ('c2000000-0000-4000-8000-004000000002', 'membership', 'a0000000-0000-4000-8000-000000000001', 'c0400000-0000-4000-8000-004000000102', null, now() - interval '1 day'),
  ('c2000000-0000-4000-8000-004000000003', 'account', null, null, 'c0400000-0000-4000-8000-004000000103', now() - interval '20 days'),
  ('c2000000-0000-4000-8000-004000000004', 'membership', 'a0000000-0000-4000-8000-000000000002', 'c0400000-0000-4000-8000-004000000104', null, now() - interval '18 days')
on conflict do nothing;

insert into erasure_file_cleanup (object_key, erasure_id, queued_at, attempts, retry_at, last_error, ticket_id, last_tried_at)
values
  ('avatars/c0400000-0000-4000-8000-004000000001.webp', 'c2000000-0000-4000-8000-004000000001', now() - interval '3 days', 6, now() + interval '40 minutes', 'store_unavailable', 'e1000000-0000-4000-8000-004000000009', now() - interval '20 minutes'),
  ('avatars/c0400000-0000-4000-8000-004000000002.webp', 'c2000000-0000-4000-8000-004000000001', now() - interval '3 days', 6, now() + interval '40 minutes', 'store_unavailable', 'e1000000-0000-4000-8000-004000000009', now() - interval '20 minutes'),
  ('assignments/c0400000-0000-4000-8000-004000000003/report.pdf', 'c2000000-0000-4000-8000-004000000001', now() - interval '3 days', 2, now() + interval '25 minutes', 'store_unavailable', null, now() - interval '35 minutes'),
  ('lab-states/c0400000-0000-4000-8000-004000000004.tar.zst', 'c2000000-0000-4000-8000-004000000002', now() - interval '1 day', 1, now() + interval '8 minutes', 'timeout', null, now() - interval '2 minutes'),
  ('videos/c0400000-0000-4000-8000-004000000005.mp4', 'c2000000-0000-4000-8000-004000000002', now() - interval '10 minutes', 0, now() + interval '1 minute', null, null, null),
  ('presentations/c0400000-0000-4000-8000-004000000006.json', 'c2000000-0000-4000-8000-004000000002', now() - interval '10 minutes', 0, now() + interval '1 minute', null, null, null)
on conflict do nothing;

insert into erasure_replays (erasure_id, kind, status, attempts, first_tried_at, last_tried_at, next_try_at, error, job_id, ticket_id)
values
  ('c2000000-0000-4000-8000-004000000003', 'account', 'failed', 3, now() - interval '5 hours', now() - interval '25 minutes', now() + interval '35 minutes', 'object_store_unreachable', null, 'e1000000-0000-4000-8000-004000000009'),
  ('c2000000-0000-4000-8000-004000000004', 'membership', 'pending', 1, now() - interval '5 hours', now() - interval '5 hours', now() + interval '5 minutes', null, null, 'e1000000-0000-4000-8000-004000000009')
on conflict do nothing;
insert into pricing_plans (key, position, monthly_cents, yearly_cents, learners, support_minutes, published, features)
values ('business', 3, 0, 0, 0, 0, true, '{}')
on conflict do nothing;
update pricing_plans set features = array['own_mascot']
  where key in ('business', 'enterprise') and not ('own_mascot' = any(features));
insert into organisation_plans (tenant_id, plan, note, set_at)
values ('a0000000-0000-4000-8000-000000000002', 'business', 'Handbook pictures', now() - interval '100 days')
on conflict do nothing;
update tenants set mascot = 'own' where id in ('a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000003') and mascot = 'operator';
insert into tenant_mascot (tenant_id, name, spoken_name, manifest, version, pending_manifest, pending_version, rights_by, rights_at, updated_by, updated_at)
values
  ('a0000000-0000-4000-8000-000000000002', 'Pip', 'Pip', '{"stillScale":0.9,"stills":{"emoji.smile":{"alt":{"en":"Pip smiles.","de":"Pip lächelt."},"files":{"256":"emoji.smile.256.png"}},"emoji.wink":{"alt":{"en":"Pip winks.","de":"Pip zwinkert."},"files":{"256":"emoji.wink.256.png"}},"emoji.laugh":{"alt":{"en":"Pip laughs.","de":"Pip lacht."},"files":{"256":"emoji.laugh.256.png"}},"pose.hello":{"alt":{"en":"Pip waves hello.","de":"Pip winkt zur Begrüßung."},"files":{"256":"pose.hello.256.png"}},"role.courses.portrait":{"alt":{"en":"Pip with a stack of course books.","de":"Pip mit einem Stapel Kursbücher."},"files":{"256":"role.courses.portrait.256.png"}},"portrait":{"alt":{"en":"Pip, the school''s owl.","de":"Pip, die Eule der Schule."},"files":{"256":"portrait.256.png"}},"symbol.colour":{"alt":{"en":"Pip''s sign in colour.","de":"Pips Zeichen in Farbe."},"files":{"256":"symbol.colour.256.png"}}},"speech":[],"files":[{"path":"emoji.smile.256.png","sha256":"7f96ef7c99700c4ec2dc1f591de22c4945ad8e2e626310cf1822f980cd23c73f","bytes":679},{"path":"emoji.wink.256.png","sha256":"05e18c62aca646faf07f43b7644b4de6f2eab9a4bf51af1d162d857f1facb8d6","bytes":658},{"path":"emoji.laugh.256.png","sha256":"181a5121c2431ba0061b4f883d094eeabbadecccca80f6523170ebcb5943afcb","bytes":644},{"path":"pose.hello.256.png","sha256":"6404e78da31c9208d2c255d75f9358eeb3a2c98cf194bd521efb9e249e9afd6c","bytes":721},{"path":"role.courses.portrait.256.png","sha256":"b6b8523ae4145e08b94e08bf457d7607a676e042e91d78e9ea4c963fc08575b1","bytes":678},{"path":"portrait.256.png","sha256":"aaba4f50536cbbf36ecff99020e4dc8f2041d6e722b6a4cfb1d966e08f1f0e96","bytes":894},{"path":"symbol.colour.256.png","sha256":"bc29687b064f798d8d1e6c8eeac20f3ad525e22211770076f2e0e785ebda9805","bytes":642}],"persona":{"about":{"en":"Pip is Lakeside''s owl. She helps learners practise a little every day and never laughs at a mistake.","de":"Pip ist die Eule von Lakeside. Sie hilft beim täglichen Üben und lacht nie über Fehler."}}}'::jsonb, 'lk3', null, null, 'c0000000-0000-4000-8000-000000000005', now() - interval '45 days', 'c0000000-0000-4000-8000-000000000005', now() - interval '45 days'),
  ('a0000000-0000-4000-8000-000000000001', 'Hooky', 'Hooky', '{"stillScale":0.9,"stills":{"emoji.smile":{"alt":{"en":"Pip smiles.","de":"Pip lächelt."},"files":{"256":"emoji.smile.256.png"}},"portrait":{"alt":{"en":"Pip, the school''s owl.","de":"Pip, die Eule der Schule."},"files":{"256":"portrait.256.png"}},"symbol.colour":{"alt":{"en":"Pip''s sign in colour.","de":"Pips Zeichen in Farbe."},"files":{"256":"symbol.colour.256.png"}}},"speech":[],"files":[{"path":"emoji.smile.256.png","sha256":"7f96ef7c99700c4ec2dc1f591de22c4945ad8e2e626310cf1822f980cd23c73f","bytes":679},{"path":"portrait.256.png","sha256":"aaba4f50536cbbf36ecff99020e4dc8f2041d6e722b6a4cfb1d966e08f1f0e96","bytes":894},{"path":"symbol.colour.256.png","sha256":"bc29687b064f798d8d1e6c8eeac20f3ad525e22211770076f2e0e785ebda9805","bytes":642}]}'::jsonb, 'hb1', '{"stillScale":0.9,"stills":{"emoji.smile":{"alt":{"en":"Pip smiles.","de":"Pip lächelt."},"files":{"256":"emoji.smile.256.png"}},"portrait":{"alt":{"en":"Pip, the school''s owl.","de":"Pip, die Eule der Schule."},"files":{"256":"portrait.256.png"}},"symbol.colour":{"alt":{"en":"Pip''s sign in colour.","de":"Pips Zeichen in Farbe."},"files":{"256":"symbol.colour.256.png"}}},"speech":[],"files":[{"path":"emoji.smile.256.png","sha256":"7f96ef7c99700c4ec2dc1f591de22c4945ad8e2e626310cf1822f980cd23c73f","bytes":679},{"path":"portrait.256.png","sha256":"aaba4f50536cbbf36ecff99020e4dc8f2041d6e722b6a4cfb1d966e08f1f0e96","bytes":894},{"path":"symbol.colour.256.png","sha256":"bc29687b064f798d8d1e6c8eeac20f3ad525e22211770076f2e0e785ebda9805","bytes":642}],"draft":{"slots":["pose.hello","emoji.laugh"],"speech":[]}}'::jsonb, 'hb2', 'c0000000-0000-4000-8000-000000000001', now() - interval '30 days', 'c0000000-0000-4000-8000-000000000001', now() - interval '1 day')
on conflict do nothing;

insert into tenant_mascot_files (tenant_id, version, name, content_type, bytes, sha256, byte_size)
values
  ('a0000000-0000-4000-8000-000000000002', 'lk3', 'emoji.smile.256.png', 'image/png', '\x89504e470d0a1a0a0000000d4948445200000080000000800806000000c33e61cb0000026e4944415478daeddd3d4ec3401006501f27756aea9c8ef3d173036a1a10124860e2fc79bc3beb799fb415c896e67b0eb113e369121111111111111111111111111111c99797e7d3c7d7aab66fc57f0f3f0300103a0d3c1b00183a0c3a2b00101a0c770400303418ec280020d868a8230180000000a2073a1a00080000207298230280000000a206b934cc88ed6ebd7ded070e32b2f056fb537ec3d2b22e0000503e040000a07c08000040f910000080f221000000e543e04f82b2950f010000281f02e543a07c08000040f910281f020000503e040000a07c082a01381c8e8bab4521adf70fc00d836f5144affd2bffcee1cf4b787f7b7d7845ecbf2c821600cee5e7676b8a9faf47f65f1a40aba37f9ec8d26fc170094069043d00b4287f8e008004005a163f5f007406d0b3fc2504e501b43afdca50feb5378925af09b40090a9fc4b0800d80040c6f2971000108c2073f97304652f0b6f056084f27f230020788d04a0f42783d5cbdf124149002396bf150200000000804200462e7f0b0400005007c01eca8f46000000000000c0ea753a1eff2d0000000000000000200702008a7f29d459000000000040d9dbc300287e73e89a813f1d0e7f56af6d9406b016c1daa32e1240cf578069e46401706f8991473f008321c8547ef97f1415f1066c5ee852a9b7fe9ea37fc0b38173e55e5bdefdefe855e05e04194effa63d25d3f58016c503901c41f68b3fd35ee3de400f8c00c06363f68d40f9851128bf3002e517feb8d8059fc208945f1881f28b7e85cce3600a2350fe0010a23178fccba008a29e18a2fcc11178f217088a8740f920281e04c5c3a07410140f84c24544444444444444444444444464b7f90415c1cb642f4b6ab60000000049454e44ae426082'::bytea, '7f96ef7c99700c4ec2dc1f591de22c4945ad8e2e626310cf1822f980cd23c73f', 679),
  ('a0000000-0000-4000-8000-000000000002', 'lk3', 'emoji.wink.256.png', 'image/png', '\x89504e470d0a1a0a0000000d4948445200000080000000800806000000c33e61cb000002594944415478daeddd3d4eeb401486612fc7756aeaac8ef5d1b3036a1a10121498383f783c3e67cef34aaeee1548f33d812410324d9224499224499224499224c5ebe5f9fcf17555fbdc86ff3efc08004038e8c0a30180e180838e0a00840e879b01000c1d0e360b0008763ad44c0020000080d6079a0d00040000d0f2303302800000005a1de4da61b6f8b87b7f7ceb373cc89683f7fa7cc6ef385ad40b00008c0f010000181f020000303e040000607c080000c0f810f896606ce343000000c687c0f810181f020000303e04c6870000008c0f010000181f824a00e6f9b47a013030806bc38f0cc1f80f8ebf44f0fef6faef0b82e0002ef5f36f5b868f06c1f8770268397a340c00dc00d063fc231100b002a0e7f0cbabe71d51002e5c478e7f0b415900bd1ef74718ff1a82b2df067a0088347ecffb0500041dbf1782f24fff461ebf0782d200328cbf3782d23f0104a030804ce3ef89a024808ce3ef850000000000a01080cce3ef81000000ea001861fcd608000000000000d87c9d4fa73f17000000000000000010030100c57f29d4a3000000000080b22f0f03a0f88b43b71cf8d33cffba8efa18a5016c45b0f556d712c0915f01a6cc4501f0e8882d6ffd0024431069fcf27f28aac51db0e5a06ba3defbffdcfa133e1ab834eeadcbbdff81be0a3c8a20c2c3bf69a4223d1fd0637800822388fee4cf346a5e1be80d2300f0b6316323307e6104c62f8cc0f8857f5cec099fc2088c5f1881f18bfe0a99b783298cc0f80920b4c6e0ed5f922288f48e21563d108177fc00c1f010181f04c3836078188c0e82e18130b8244992244992244992a461fb046179ebbc51fb28730000000049454e44ae426082'::bytea, '05e18c62aca646faf07f43b7644b4de6f2eab9a4bf51af1d162d857f1facb8d6', 658),
  ('a0000000-0000-4000-8000-000000000002', 'lk3', 'emoji.laugh.256.png', 'image/png', '\x89504e470d0a1a0a0000000d4948445200000080000000800806000000c33e61cb0000024b4944415478daeddd314eeb401486d12cc7756aeaac8ef5d1b3036a1a101248c8e06092993b777ccf27b97a1296e63fc02384e4749224499224499224499224295f4f8f97b78fabdabd0dff79f819008030e8c0b3018061c04167050042c0e1ce00008680839d0500049d0e75260010000040eb039d0d00040000d0f230670400010000b43ac8adc36cf1717b7f7ceb373cc8968347ddcff881a365bd0000c0f810000080f121000000e343000000c6870000008c0f816f09c6363e040000607c088c0f81f121000000e343607c080000c0f810000080f121a8046059ce9b57c420d1f70760c7c1470c31eafec6ffe7e1af47787d79bef96a71ffb2082200fcd6d7bfdd33fcfabae5fea501447df6af6b39fa1e0cd7009446300240c4f86b040024001039fcfa0260308091e36f21280f20eac7af0ce3fff59fc4928f094400c834fe35040074009071fc2d040034469079fc3582b20f0bf70230c3f8df1100d0f89a0940e9df0c561fbf27829200661cbf170200000000804200661ebf07020000a803e008e3b746000000000000c0ddd7e57cfe7101000000000000000039100050fc49a17e0a000000000028fbe7610014ffe3d05e633c2ccbe605402204d1e3f744e005221200d8337e2f04002440300a80178a02c0cbc46540300280d7094cf455603600a7230580178c1e8e201a80f1274560fcc2df0a7ce92ff8e8a0077d20303e04c6f7db420ff840607c088cef29649ee20581f1e786d01a83b77f991441ab770c31fee408bcf317088687c0f820181e04c3c36074100c0f84c1254992244992244992241db677ebd1760a334f7e830000000049454e44ae426082'::bytea, '181a5121c2431ba0061b4f883d094eeabbadecccca80f6523170ebcb5943afcb', 644),
  ('a0000000-0000-4000-8000-000000000002', 'lk3', 'pose.hello.256.png', 'image/png', '\x89504e470d0a1a0a0000000d4948445200000080000000800806000000c33e61cb000002984944415478daeddd3b6edb501005502e47b56ad75a9dea2ccd7d76903a4d0c0331e030a2c4cfe3701ee75c602a1b7ac2dc235ba2fc19061111111111111111111111111111917c79bfdffe7c4eb5b315ff77f919008070d0c2b30180e1804567050042c0727b000043c0627b0100c14e4bed0900040000d07aa1bd01800000005a2eb3470010000040ab454e2db3c5edee7dfbda6fb8c89685479da7fcc0d2b20e0000281f020000503e040000a07c08000040f910000080f221f02d41d9ca87000000940f81f221503e040000a07c08940f010000281f020000503e0495005c2ed7c9892824fa7c00662c3ea288a3ce57fec2e58f4bf8fdebe7ea69717e590411001ee5eb635b8a1fcf9af34b03887af48fd3b2f439189e01288de0080011e58f110090004064f1e301e0600047963f85a03c80a8975f19ca7ff524b1e43581080099ca7f8600801d00642c7f0a01008d11642e7f8ca0ec65e1bd00f450fe770400349e9e00947e67b07af97b222809a0c7f2f7420000000000500840cfe5ef81000000ea003843f9ad11000000000000b0796ed7eb7f030000000000000000e4400040f11f0af52a0000000000a0ecaf870150fc9743b72cfced72f9678eba8dd200b622d8faa86b09e0c8af0043cfc9026069892d1ffd00748660cff2df7edc5f8e3f14d5f889e0b8d0a952e77ede1a00738a7f0461384332bc1a7854eeab6972ee8ae2bfcf7096647839185dfe5600c39992e97a4044f10024471031ca2f8c40f90000501581f20b23507e61046b2ff8942cff6c6f172fb9d40bc0c9102cbdd6affc132118df17e517f911b2a9fba0fc02089e9daffc24105a63987ba6e2932168f51f43968cf21322881ce583a0f8ea08945f1882968a42d04a410cb65f14826d1703619b22222222222222222222222222d2573e00938a864e8268dec00000000049454e44ae426082'::bytea, '6404e78da31c9208d2c255d75f9358eeb3a2c98cf194bd521efb9e249e9afd6c', 721),
  ('a0000000-0000-4000-8000-000000000002', 'lk3', 'role.courses.portrait.256.png', 'image/png', '\x89504e470d0a1a0a0000000d4948445200000080000000800806000000c33e61cb0000026d4944415478daeddd414ec2401805608ed3356bd71c823379304fe0de1bb876a331d184540aa54ea7337ddf4bfe950943fef7a950010f07111111111111111111111111111191f6f2fa7cfafc9eb4b315ffb3fc160080b0d1c25b0300c3068b6e1500081596db0300182a2cb6170010acb4d49e0040000000a517da1b00080000a0e4327b0400010000945ae4d4324bdceedab7affd828b2c5978adf3945fb1b456070000940f010000281f020000503e040000a07c08000040f910f895a06ce543000000ca8740f910281f020000503e04ca87000000940f010000281f822400c3709c9c1a85d43e1f80198baf51c456e72bffc1e58f4bf8787f5b3c25ce8f455003c0b5fc7eed3fc58f67c9f9d1006a7df78f53b2f439186e018846b005801ae58f1100d000809ac58f07808d016c59fe14827800b59e7eb550febd078991d7046a0068a9fc5b08005801408be54f2100a0308296cb1f2388bd2cbc16801ecabf440040e1e90940f45f06d3cb5f134124801ecb5f0b01000000004010809ecb5f03010000e400d843f9a511000000000000f0ef391d8f7f06000000000000000068030100e12f0af52c000000000020f6ed610084bf391480f0b7880310fe011100f88490dd957f3ebfdc1d1f145518c0d3302c9e5200e6147f0dc2610fd9faa7c0960096147f3987bd0480e0f2931f0c02108c40f9c108940f0000a908941f8c40f9c108965ef0892c7f6f97891fb9d40bc0ce103c7aad5ff93b4230be2fca0f7909d9d47d507e00825be72bbf1108a531cc3d53f18d2128f51f431e19e53788a0e6281f04c5a723507e30042d8542d04a2006db0f8560db61206c5344444444444444444444444444faca172cc5dcb691d886d60000000049454e44ae426082'::bytea, 'b6b8523ae4145e08b94e08bf457d7607a676e042e91d78e9ea4c963fc08575b1', 678),
  ('a0000000-0000-4000-8000-000000000002', 'lk3', 'portrait.256.png', 'image/png', '\x89504e470d0a1a0a0000000d4948445200000080000000800806000000c33e61cb000003454944415478daed9d4b4ec3500c45b39c8e3b66dcd5b13ee66c0031665224a44a109a7edfb37d7d8f258f404dea73ec364993b72c044110ade2fdf3e3382ba9ae197084003842001d19008f08804704c02302e01101f088007844003e12001f09008f08b9f0df5e0f3f99012862dbc0bf52fc0a02ccde07e06f14bc9a0033f707f057b29a00b622441657418019fb087c51015a4b9059542501da4a8000c6026417544d805612742ba8e2fedac35714405e82cec554dd67dbeedf2ae688d79dfdfa920254eba4532147028fda9edc14a8085f3d6524a8f8398a00811200df780ad0fde65300f8c65380ee379f02c0379e0274bff91400bef114a0fbcda700f08da780ca1535604f9200f8fd24a0fb990247ba9f29902f00b0f324003e121c11000172efe527732528713f3f992701ddcf1438d2fd4c01044000aefe717550b1fb77bbfd66460089de7ec8145010e052e12340646d5f5680ace2af217c7dbe3f9c23b62ff131a02ac0b938fded19f0eb7c64fbd6024475ff3a4642bf45864b025497a09d0011f0d7122040010122c1af13019205c884bf2581bd0051875f15e05ffb9258f99c80b40095e05f92000126085011fe960408305882caf0d712543f2d2c278002fcdf1220c0e0541240e1caa094004af0674a60298022fc59122000022000021809a00c7f86040880003e0274803f5a02044000044080e23f0d5710e0b0dfff4b2701caaefe850008800008800069eb0d5692000112169b741140f12800011000011040e8517108304e00c90745660af0b2dbfdc9acd7b016e059099eedba9102644e00e907465711e05e8823bbbf8a00298f8bcffe1ef008c84af0d304e83205ce01dd827aebffb5effe8e4703e7e05e4bbb6fff9da7c0bd125438fc6bb56c5ca5f30111e0db08d05582ea277fda2e1dcbbd81458ffb9902743f5380ee4702e08b2c250bfc0401aadd3fc0e5de60f848007c24007edd278bbafec42b45006709802fb2ce40f79b3bd3e1ab2c36d1f1e10e65e0b3e218f05975b4e21ac04800fc7612a88890bafcbb830455458878df8b524414245b86a8f7b8a8465481a245887c5f8b7a44166b961059ef61e912590554cea56300d6143c12001f09808f08804704c0bb8b00655311a06a2a02144d45809aa10cd0311382ea9b0941758956f10d269ac5f7fed9b8210000000049454e44ae426082'::bytea, 'aaba4f50536cbbf36ecff99020e4dc8f2041d6e722b6a4cfb1d966e08f1f0e96', 894),
  ('a0000000-0000-4000-8000-000000000002', 'lk3', 'symbol.colour.256.png', 'image/png', '\x89504e470d0a1a0a0000000d4948445200000080000000800806000000c33e61cb000002494944415478daeddd3b4ec3501005502fc7756a6a5647cdfed801350d0809a4c8e01092799ff19c2bbd0a2996e69e0462ece765111111111111111111111111111111992f0fcf4fef9fabdab115ff35fc1900803068e0b3018061c0a06705004287e16600004387c166010041a3a1660200010000440f341b000800002072981901400000005183dc1b66c4ebb67e7ded070e32b2f05ec7537ec7d2665d0000a07c08000040f910000080f221000000e543000000ca87c0af04652b1f020000503e04ca8740f910000080f221503e040000a07c08000040f9105402b0aea7ddd5a390dec707e08ac1f72862d4f195ffcfe16f4b787b7db979451cbf2c821e007ecbf7cfee297ebb6e397e6900bddefddb44967e0d864b004a231801a047f95b04004c00a067f1db05c0600023cbdf43501e40afaf5f3394ffd71f8925cf09f4003053f9971000d000c08ce5ef21002018c1cce56f11943d2ddc0a4086f2cf110010bc320128fd9fc1eae5b744501240c6f25b21000000000028042073f92d100000401d0047283f1a0100000000000077afc7d3e9c7020000000000000000e6400040f18b427d0b0000000000287b7b1800c56f0e05a0f82de20014df2002003b84f8f8afbe51544801eb7af3f2ee3fc0a7c04800f6099ce053202b80e5487155b00da3177706d9327e716fa0074600e0b131c746a0fcc208945f1881f20b9f2676c2a73002e51746a0fca29790791c4c6104ca4f00211a83c7bf244510f5c410e52747e0c95f20281e02e583a07810140f83d241503c100a1711111111111111111111111191c3e603eaf82156122a50870000000049454e44ae426082'::bytea, 'bc29687b064f798d8d1e6c8eeac20f3ad525e22211770076f2e0e785ebda9805', 642),
  ('a0000000-0000-4000-8000-000000000001', 'hb1', 'emoji.smile.256.png', 'image/png', '\x89504e470d0a1a0a0000000d4948445200000080000000800806000000c33e61cb0000026e4944415478daeddd3d4ec3401006501f27756aea9c8ef3d173036a1a10124860e2fc79bc3beb799fb415c896e67b0eb113e369121111111111111111111111111111c99797e7d3c7d7aab66fc57f0f3f0300103a0d3c1b00183a0c3a2b00101a0c770400303418ec280020d868a8230180000000a2073a1a00080000207298230280000000a206b934cc88ed6ebd7ded070e32b2f056fb537ec3d2b22e0000503e040000a07c08000040f910000080f221000000e543e04f82b2950f010000281f02e543a07c08000040f910281f020000503e040000a07c082a01381c8e8bab4521adf70fc00d836f5144affd2bffcee1cf4b787f7b7d7845ecbf2c821600cee5e7676b8a9faf47f65f1a40aba37f9ec8d26fc170094069043d00b4287f8e008004005a163f5f007406d0b3fc2504e501b43afdca50feb5378925af09b40090a9fc4b0800d80040c6f2971000108c2073f97304652f0b6f056084f27f230020788d04a0f42783d5cbdf124149002396bf150200000000804200462e7f0b0400005007c01eca8f46000000000000c0ea753a1eff2d0000000000000000200702008a7f29d459000000000040d9dbc300287e73e89a813f1d0e7f56af6d9406b016c1daa32e1240cf578069e46401706f8991473f008321c8547ef97f1415f1066c5ee852a9b7fe9ea37fc0b38173e55e5bdefdefe855e05e04194effa63d25d3f58016c503901c41f68b3fd35ee3de400f8c00c06363f68d40f9851128bf3002e517feb8d8059fc208945f1881f28b7e85cce3600a2350fe0010a23178fccba008a29e18a2fcc11178f217088a8740f920281e04c5c3a07410140f84c24544444444444444444444444464b7f90415c1cb642f4b6ab60000000049454e44ae426082'::bytea, '7f96ef7c99700c4ec2dc1f591de22c4945ad8e2e626310cf1822f980cd23c73f', 679),
  ('a0000000-0000-4000-8000-000000000001', 'hb1', 'portrait.256.png', 'image/png', '\x89504e470d0a1a0a0000000d4948445200000080000000800806000000c33e61cb000003454944415478daed9d4b4ec3500c45b39c8e3b66dcd5b13ee66c0031665224a44a109a7edfb37d7d8f258f404dea73ec364993b72c044110ade2fdf3e3382ba9ae197084003842001d19008f08804704c02302e01101f088007844003e12001f09008f08b9f0df5e0f3f99012862dbc0bf52fc0a02ccde07e06f14bc9a0033f707f057b29a00b622441657418019fb087c51015a4b9059542501da4a8000c6026417544d805612742ba8e2fedac35714405e82cec554dd67dbeedf2ae688d79dfdfa920254eba4532147028fda9edc14a8085f3d6524a8f8398a00811200df780ad0fde65300f8c65380ee379f02c0379e0274bff91400bef114a0fbcda700f08da780ca1535604f9200f8fd24a0fb990247ba9f29902f00b0f324003e121c11000172efe527732528713f3f992701ddcf1438d2fd4c01044000aefe717550b1fb77bbfd66460089de7ec8145010e052e12340646d5f5680ace2af217c7dbe3f9c23b62ff131a02ac0b938fded19f0eb7c64fbd6024475ff3a4642bf45864b025497a09d0011f0d7122040010122c1af13019205c884bf2581bd0051875f15e05ffb9258f99c80b40095e05f92000126085011fe960408305882caf0d712543f2d2c278002fcdf1220c0e0541240e1caa094004af0674a60298022fc59122000022000021809a00c7f86040880003e0274803f5a02044000044080e23f0d5710e0b0dfff4b2701caaefe850008800008800069eb0d5692000112169b741140f12800011000011040e8517108304e00c90745660af0b2dbfdc9acd7b016e059099eedba9102644e00e907465711e05e8823bbbf8a00298f8bcffe1ef008c84af0d304e83205ce01dd827aebffb5effe8e4703e7e05e4bbb6fff9da7c0bd125438fc6bb56c5ca5f30111e0db08d05582ea277fda2e1dcbbd81458ffb9902743f5380ee4702e08b2c250bfc0401aadd3fc0e5de60f848007c24007edd278bbafec42b45006709802fb2ce40f79b3bd3e1ab2c36d1f1e10e65e0b3e218f05975b4e21ac04800fc7612a88890bafcbb830455458878df8b524414245b86a8f7b8a8465481a245887c5f8b7a44166b961059ef61e912590554cea56300d6143c12001f09808f08804704c0bb8b00655311a06a2a02144d45809aa10cd0311382ea9b0941758956f10d269ac5f7fed9b8210000000049454e44ae426082'::bytea, 'aaba4f50536cbbf36ecff99020e4dc8f2041d6e722b6a4cfb1d966e08f1f0e96', 894),
  ('a0000000-0000-4000-8000-000000000001', 'hb1', 'symbol.colour.256.png', 'image/png', '\x89504e470d0a1a0a0000000d4948445200000080000000800806000000c33e61cb000002494944415478daeddd3b4ec3501005502fc7756a6a5647cdfed801350d0809a4c8e01092799ff19c2bbd0a2996e69e0462ece765111111111111111111111111111111992f0fcf4fef9fabdab115ff35fc1900803068e0b3018061c0a06705004287e16600004387c166010041a3a1660200010000440f341b000800002072981901400000005183dc1b66c4ebb67e7ded070e32b2f05ec7537ec7d2665d0000a07c08000040f910000080f221000000e543000000ca87c0af04652b1f020000503e04ca8740f910000080f221503e040000a07c08000040f9105402b0aea7ddd5a390dec707e08ac1f72862d4f195ffcfe16f4b787b7db979451cbf2c821e007ecbf7cfee297ebb6e397e6900bddefddb44967e0d864b004a231801a047f95b04004c00a067f1db05c0600023cbdf43501e40afaf5f3394ffd71f8925cf09f4003053f9971000d000c08ce5ef21002018c1cce56f11943d2ddc0a4086f2cf110010bc320128fd9fc1eae5b744501240c6f25b21000000000028042073f92d100000401d0047283f1a0100000000000077afc7d3e9c7020000000000000000e6400040f18b427d0b0000000000287b7b1800c56f0e05a0f82de20014df2002003b84f8f8afbe51544801eb7af3f2ee3fc0a7c04800f6099ce053202b80e5487155b00da3177706d9327e716fa0074600e0b131c746a0fcc208945f1881f20b9f2676c2a73002e51746a0fca29790791c4c6104ca4f00211a83c7bf244510f5c410e52747e0c95f20281e02e583a07810140f83d241503c100a1711111111111111111111111191c3e603eaf82156122a50870000000049454e44ae426082'::bytea, 'bc29687b064f798d8d1e6c8eeac20f3ad525e22211770076f2e0e785ebda9805', 642)
on conflict do nothing;

insert into tenant_mascot_blocks (id, tenant_id, part, key, facts, ground, rule, statement_id, name, version, blocked_by, blocked_at, lifted_by, lifted_at, lift_note, lift_notified_at)
values
  ('c3000000-0000-4000-8000-004000000001', 'a0000000-0000-4000-8000-000000000002', 'slot', 'emoji.wink',
    'The winking picture shows the figure making a rude hand gesture, which breaks the terms for content shown to learners.', 'terms', 'Terms of use § 7',
    'f3000000-0000-4000-8000-004000000004', 'Pip', 'lk3', 'Robin Vale', now() - interval '2 days', null, null, null, null),
  ('c3000000-0000-4000-8000-004000000002', 'a0000000-0000-4000-8000-000000000002', 'slot', 'symbol.colour',
    'The sign copied the logo of a well-known publisher, whose rights the organisation did not hold.', 'law', 'Trademarks Act § 14',
    null, 'Pip', 'lk2', 'Robin Vale', now() - interval '60 days', 'Robin Vale', now() - interval '46 days', 'Lakeside replaced the sign with its own drawing.', now() - interval '46 days')
on conflict do nothing;
