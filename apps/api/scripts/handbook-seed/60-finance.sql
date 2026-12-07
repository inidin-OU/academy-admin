
insert into pricing_plans (key, position, monthly_cents, yearly_cents, learners, extra_learners_cents, support_minutes, base_share_cents, quotas, features) values
  ('free', 1, 0, null, 0, null, 0, 0,
    '{"knowledgeSources":0,"knowledgeDocuments":0,"knowledgeMb":0,"knowledgePages":0,"mediaGb":0,"deliveryGb":0,"liveHours":0,"liveRoomSize":0,"creativeRooms":0,"labPlaces":0,"labStorageGb":0,"factoryRuns":0}', '{}'),
  ('pro', 2, 0, 0, 0, 0, 0, 0,
    '{"knowledgeSources":0,"knowledgeDocuments":0,"knowledgeMb":0,"knowledgePages":0,"mediaGb":0,"deliveryGb":0,"liveHours":0,"liveRoomSize":0,"creativeRooms":0,"labPlaces":0,"labStorageGb":0,"factoryRuns":0}', '{}'),
  ('business', 3, 0, 0, 0, 0, 0, 0,
    '{"knowledgeSources":0,"knowledgeDocuments":0,"knowledgeMb":0,"knowledgePages":0,"mediaGb":0,"deliveryGb":0,"liveHours":0,"liveRoomSize":0,"creativeRooms":0,"labPlaces":0,"labStorageGb":0,"factoryRuns":0}', '{}'),
  ('enterprise', 4, 0, 0, 0, 0, 0, 0,
    '{"knowledgeSources":0,"knowledgeDocuments":0,"knowledgeMb":0,"knowledgePages":0,"mediaGb":0,"deliveryGb":0,"liveHours":0,"liveRoomSize":0,"creativeRooms":0,"labPlaces":0,"labStorageGb":0,"factoryRuns":0}', '{}')
on conflict do nothing;

insert into pricing_costs (id, costs) values (true, '{"aiInputPerMillion":0,"aiOutputPerMillion":0,"requestInputTokens":0,"requestOutputTokens":0,"companionRequestsPerLearner":0,"learnerRequestsHeavy":0,"deeplPerMillionChars":0,"translationCheckPerMillionChars":0,"languageAdaptPerMillionChars":0,"charsPerTranslation":0,"translationsPerLearner":0,"serverBase":0,"storagePerGb":0,"deliveryPerGb":0,"livePerHour":0,"knowledgePerPage":0,"supportPerHour":0,"paymentPercent":0,"paymentFixed":0,"vatPercent":0,"proFeaturesPerLearner":0,"proSupportPerLearner":0,"buffer":0,"targetMargin":0}') on conflict do nothing;

insert into premium_settings (id, month_cents, year_cents, trial_days, terms_url, ai_daily_requests, ai_daily_budget_eur, voice_minutes_free, voice_minutes_pro)
values (true, 0, 0, 0, 'https://www.example.org/terms/pro', 0, 0, 0, 0)
on conflict do nothing;

insert into course_features (key, prices, position, published) values
  ('read_aloud',     '{"short":{"points":0,"cents":0},"medium":{"points":0,"cents":0},"long":{"points":0,"cents":0}}', 1, false),
  ('audio_narrated', '{"short":{"points":0,"cents":0},"medium":{"points":0,"cents":0},"long":{"points":0,"cents":0}}', 2, false),
  ('audio_dialog',   '{"short":{"points":0,"cents":0},"medium":{"points":0,"cents":0},"long":{"points":0,"cents":0}}', 3, false)
on conflict do nothing;

insert into organisation_addons (key, kind, position, monthly_cents, yearly_cents, once_cents, effect, plans, max_quantity, cost_cents) values
  ('lab_node',              'recurring',  1, 0, 0, null, '{}',                   '{business,enterprise}',          5,   0),
  ('storage_100gb',         'recurring',  2,  0,  0, null, '{"mediaGb":0}',     '{pro,business,enterprise}',     20,    0),
  ('factory_runs_25',       'one_time',   3,  null,   null,  0, '{"factoryRuns":0}',  '{free,pro,business,enterprise}', 20,  0),
  ('onboarding_team',       'one_time',   4,  null,   null, 0, '{}',                   '{pro}',                          1, 0),
  ('onboarding_business',   'one_time',   5,  null,   null, 0, '{}',                  '{business}',                     1, 0),
  ('onboarding_enterprise', 'on_request', 6,  null,   null,  null, '{}',                   '{enterprise}',                   1,      0),
  ('consulting_hour',       'on_request', 7,  null,   null, 0, '{}',                   '{free,pro,business,enterprise}', 200, 0),
  ('subject_review_hour',   'on_request', 8,  null,   null,  0, '{}',                   '{free,pro,business,enterprise}', 200, 0)
on conflict do nothing;
insert into organisation_plans (tenant_id, plan, extra_packs, until, note, set_at, addons) values
  ('a0000000-0000-4000-8000-000000000001', 'enterprise', 2, (now() + interval '220 days')::date, 'Contract EC-2026-014', now() - interval '150 days', '{"lab_node": 1}')
on conflict do nothing;

insert into organisation_subscriptions (id, tenant_id, plan, "interval", amount_cents, currency, stripe_live, status, subscription_status, period_end, started_at, created_at) values
  ('d0000000-0000-4000-8000-006000000201', 'a0000000-0000-4000-8000-000000000002', 'business', 'month', 69900, 'eur', true, 'active', 'active', now() + interval '12 days', now() - interval '108 days', now() - interval '108 days'),
  ('d0000000-0000-4000-8000-006000000202', 'a0000000-0000-4000-8000-000000000003', 'pro', 'month', 19900, 'eur', true, 'past_due', 'past_due', now() + interval '25 days', now() - interval '35 days', now() - interval '35 days')
on conflict do nothing;

insert into premium_subscriptions (id, account_id, "interval", amount_cents, currency, stripe_live, status, subscription_status, period_end, trial_end, terms_url, terms_accepted_at, created_at, started_at) values
  ('d0000000-0000-4000-8000-006000000211', 'b0000000-0000-4000-8000-000000000010', 'month', 2490, 'eur', true, 'active', 'active', now() + interval '20 days', null, 'https://www.example.org/terms/pro', now() - interval '70 days', now() - interval '70 days', now() - interval '70 days'),
  ('d0000000-0000-4000-8000-006000000212', 'b0000000-0000-4000-8000-000000000011', 'month', 2490, 'eur', true, 'trialing', 'trialing', now() + interval '6 days', now() + interval '6 days', 'https://www.example.org/terms/pro', now() - interval '8 days', now() - interval '8 days', now() - interval '8 days')
on conflict do nothing;
insert into platform_plans (account_id, until, note, set_at) values
  ('b0000000-0000-4000-8000-000000000012', (now() + interval '60 days')::date, 'Beta tester, thanks for the reports', now() - interval '10 days')
on conflict do nothing;

insert into platform_payments (id, stripe_id, kind, account_id, tenant_id, customer_email, customer_name, description, amount_cents, tax_cents, refunded_cents, currency, status, live, occurred_at, sale_model, commission_cents, share_cents) values
  ('d0000000-0000-4000-8000-006000000101', 'in_hb60_0101', 'premium', 'b0000000-0000-4000-8000-000000000010', null, null, null, 'Pro, monthly', 2490, 482, 0, 'eur', 'paid', true, now() - interval '70 days', null, null, null),
  ('d0000000-0000-4000-8000-006000000102', 'in_hb60_0102', 'premium', 'b0000000-0000-4000-8000-000000000010', null, null, null, 'Pro, monthly', 2490, 482, 0, 'eur', 'paid', true, now() - interval '40 days', null, null, null),
  ('d0000000-0000-4000-8000-006000000103', 'in_hb60_0103', 'premium', 'b0000000-0000-4000-8000-000000000010', null, null, null, 'Pro, monthly', 2490, 482, 0, 'eur', 'paid', true, now() - interval '10 days', null, null, null),
  ('d0000000-0000-4000-8000-006000000104', 'pi_hb60_0104', 'course_order', 'b0000000-0000-4000-8000-000000000010', null, null, null, 'Course on request (long), withdrawn', 4041, 782, 4041, 'eur', 'refunded', true, now() - interval '60 days', null, null, null),
  ('d0000000-0000-4000-8000-006000000105', 'pi_hb60_0105', 'course_order', 'b0000000-0000-4000-8000-000000000011', null, null, null, 'Course on request (short)', 1690, 327, 0, 'eur', 'paid', true, now() - interval '30 days', null, null, null),
  ('d0000000-0000-4000-8000-006000000106', 'pi_hb60_0106', 'course_feature', 'b0000000-0000-4000-8000-000000000011', null, null, null, 'Audio version (one voice), short course', 390, 75, 0, 'eur', 'paid', true, now() - interval '28 days', null, null, null),
  ('d0000000-0000-4000-8000-006000000111', 'in_hb60_0111', 'organisation_plan', null, 'a0000000-0000-4000-8000-000000000002', 'elena.rossi@lakeside.example.org', 'Elena Rossi', 'Business, monthly', 86676, 16776, 0, 'eur', 'paid', true, now() - interval '108 days', null, null, null),
  ('d0000000-0000-4000-8000-006000000112', 'in_hb60_0112', 'organisation_plan', null, 'a0000000-0000-4000-8000-000000000002', 'elena.rossi@lakeside.example.org', 'Elena Rossi', 'Business, monthly', 86676, 16776, 0, 'eur', 'paid', true, now() - interval '78 days', null, null, null),
  ('d0000000-0000-4000-8000-006000000113', 'in_hb60_0113', 'organisation_plan', null, 'a0000000-0000-4000-8000-000000000002', 'elena.rossi@lakeside.example.org', 'Elena Rossi', 'Business, monthly', 86676, 16776, 0, 'eur', 'paid', true, now() - interval '48 days', null, null, null),
  ('d0000000-0000-4000-8000-006000000114', 'in_hb60_0114', 'organisation_plan', null, 'a0000000-0000-4000-8000-000000000002', 'elena.rossi@lakeside.example.org', 'Elena Rossi', 'Business, monthly', 86676, 16776, 0, 'eur', 'paid', true, now() - interval '18 days', null, null, null),
  ('d0000000-0000-4000-8000-006000000115', 'in_hb60_0115', 'organisation_plan', null, 'a0000000-0000-4000-8000-000000000003', 'amir.haddad@brightpath.example.org', 'Amir Haddad', 'Pro, monthly', 24676, 4776, 0, 'eur', 'paid', true, now() - interval '35 days', null, null, null),
  ('d0000000-0000-4000-8000-006000000116', 'in_hb60_0116', 'organisation_plan', null, 'a0000000-0000-4000-8000-000000000003', 'amir.haddad@brightpath.example.org', 'Amir Haddad', 'Pro, monthly', 24676, 4776, 0, 'eur', 'failed', true, now() - interval '5 days', null, null, null),
  ('d0000000-0000-4000-8000-006000000121', 'pi_hb60_0121', 'organisation_addon', null, 'a0000000-0000-4000-8000-000000000002', 'elena.rossi@lakeside.example.org', 'Elena Rossi', '25 course factory runs', 7316, 1416, 0, 'eur', 'paid', true, now() - interval '25 days', null, null, null),
  ('d0000000-0000-4000-8000-006000000122', 'in_hb60_0122', 'organisation_addon', null, 'a0000000-0000-4000-8000-000000000002', 'elena.rossi@lakeside.example.org', 'Elena Rossi', 'Subject review (hour) × 3', 33480, 6480, 0, 'eur', 'paid', true, now() - interval '12 days', null, null, null),
  ('d0000000-0000-4000-8000-006000000123', 'in_hb60_0123', 'organisation_addon', null, 'a0000000-0000-4000-8000-000000000003', 'amir.haddad@brightpath.example.org', 'Amir Haddad', 'Consulting (hour) × 2, sent again', 37200, 7200, 0, 'eur', 'void', true, now() - interval '9 days', null, null, null),
  ('d0000000-0000-4000-8000-006000000131', 'pi_hb60_0131', 'organisation_sale', null, 'a0000000-0000-4000-8000-000000000002', 'hanna.virtanen@example.com', 'Hanna Virtanen', 'Business English B2', 14900, 2884, 0, 'eur', 'paid', true, now() - interval '20 days', 'agency', 1202, 13698),
  ('d0000000-0000-4000-8000-006000000132', 'pi_hb60_0132', 'organisation_sale', null, 'a0000000-0000-4000-8000-000000000002', 'marco.bianchi@example.com', 'Marco Bianchi', 'Spanish for Travel A1', 7900, 1529, 0, 'eur', 'paid', true, now() - interval '8 days', 'agency', 637, 7263),
  ('d0000000-0000-4000-8000-006000000133', 'pi_hb60_0133', 'organisation_sale', null, 'a0000000-0000-4000-8000-000000000002', 'aiko.tanaka@example.com', 'Aiko Tanaka', 'Business English B2', 14900, 2884, 0, 'eur', 'paid', true, now() - interval '3 days', 'agency', 1202, 13698),
  ('d0000000-0000-4000-8000-006000000141', 'in_hb60_0141', 'premium', null, null, 'test.buyer@example.com', 'Test Buyer', 'Pro, monthly', 2490, 482, 0, 'eur', 'paid', false, now() - interval '2 days', null, null, null)
on conflict do nothing;

insert into course_point_lots (id, account_id, source, period, points_total, points_left, expires_at, created_at, reason) values
  ('d0000000-0000-4000-8000-006000000601', 'b0000000-0000-4000-8000-000000000010', 'pro_month', (date_trunc('month', now()) - interval '2 months')::date, 40, 0, now() - interval '5 days', now() - interval '70 days', null),
  ('d0000000-0000-4000-8000-006000000602', 'b0000000-0000-4000-8000-000000000010', 'pro_month', (date_trunc('month', now()) - interval '1 month')::date, 40, 12, now() + interval '25 days', now() - interval '40 days', null),
  ('d0000000-0000-4000-8000-006000000603', 'b0000000-0000-4000-8000-000000000010', 'pro_month', date_trunc('month', now())::date, 40, 40, now() + interval '55 days', now() - interval '10 days', null),
  ('d0000000-0000-4000-8000-006000000604', 'b0000000-0000-4000-8000-000000000010', 'goodwill', null, 10, 10, now() + interval '80 days', now() - interval '10 days', 'Sorry that your audio version came two days late.'),
  ('d0000000-0000-4000-8000-006000000605', 'b0000000-0000-4000-8000-000000000011', 'voucher', null, 40, 40, now() + interval '84 days', now() - interval '6 days', null)
on conflict do nothing;

insert into platform_vouchers (id, code, percent_off, amount_off_cents, currency, applies_to, account_id, tenant_id, duration, duration_months, valid_until, max_redemptions, note, created_at, revoked_at, points, points_days) values
  ('d0000000-0000-4000-8000-006000000301', 'WELCOME-PRO', 20, null, null, 'premium', null, null, 'months', 3, now() + interval '60 days', 500, 'Autumn newsletter', now() - interval '45 days', null, null, null),
  ('d0000000-0000-4000-8000-006000000302', 'LAKESIDE-PLAN', null, 10000, 'eur', 'organisation_plan', null, 'a0000000-0000-4000-8000-000000000002', 'once', null, null, 1, 'Moved from the old school portal', now() - interval '110 days', null, null, null),
  ('d0000000-0000-4000-8000-006000000303', 'SPRING-COURSES', 15, null, null, 'course_request', null, null, 'once', null, now() - interval '30 days', null, 'Spring campaign', now() - interval '200 days', null, null, null),
  ('d0000000-0000-4000-8000-006000000304', 'GIFT-40-POINTS', null, null, null, 'points', 'b0000000-0000-4000-8000-000000000011', null, 'once', null, null, 1, 'Ticket 1187: course came late', now() - interval '7 days', null, 40, 90),
  ('d0000000-0000-4000-8000-006000000305', 'BETA-THANKS', 100, null, null, 'premium', null, null, 'months', 1, null, 50, 'Beta testers, replaced by Premium set by hand', now() - interval '60 days', now() - interval '10 days', null, null)
on conflict do nothing;

insert into platform_voucher_redemptions (id, voucher_id, kind, target_id, account_id, tenant_id, way, discount_cents, created_at) values
  ('d0000000-0000-4000-8000-006000000311', 'd0000000-0000-4000-8000-006000000301', 'premium', 'd0000000-0000-4000-8000-006000000211', 'b0000000-0000-4000-8000-000000000010', null, 'checkout', 498, now() - interval '70 days'),
  ('d0000000-0000-4000-8000-006000000312', 'd0000000-0000-4000-8000-006000000301', 'premium', 'd0000000-0000-4000-8000-006000000212', 'b0000000-0000-4000-8000-000000000011', null, 'checkout', 498, now() - interval '8 days'),
  ('d0000000-0000-4000-8000-006000000313', 'd0000000-0000-4000-8000-006000000302', 'organisation_plan', 'd0000000-0000-4000-8000-006000000201', null, 'a0000000-0000-4000-8000-000000000002', 'checkout', 10000, now() - interval '108 days'),
  ('d0000000-0000-4000-8000-006000000314', 'd0000000-0000-4000-8000-006000000304', 'points', 'd0000000-0000-4000-8000-006000000605', 'b0000000-0000-4000-8000-000000000011', null, 'later', null, now() - interval '6 days')
on conflict do nothing;

insert into premium_terminations (id, kind, contract, name, email, account_id, extraordinary, reason, reference, received_at, outcome, effective_at, needs_review, handled_at) values
  ('d0000000-0000-4000-8000-006000000401', 'cancel', 'premium', 'Laura Pérez', 'laura.perez@example.com', null, false, '', '', now() - interval '4 days', 'cancelled', now() + interval '22 days', false, null),
  ('d0000000-0000-4000-8000-006000000402', 'withdraw', 'premium', 'Jonas Weber', 'jonas.weber@example.com', null, false, 'I forgot to cancel the trial.', '', now() - interval '2 days', 'late_withdrawal', null, true, null),
  ('d0000000-0000-4000-8000-006000000403', 'cancel', 'academy', 'Kai Müller', 'kai.muller@example.com', 'b0000000-0000-4000-8000-000000000010', true, 'The course was made in the wrong language twice.', 'Course on request of 29 September', now() - interval '61 days', 'received', null, true, now() - interval '60 days'),
  ('d0000000-0000-4000-8000-006000000404', 'withdraw', 'academy', 'Sven Lund', 'sven.lund@example.com', null, false, '', 'Audio version, order of last Tuesday', now() - interval '1 day', 'received', null, true, null),
  ('d0000000-0000-4000-8000-006000000405', 'cancel', 'premium', 'Unknown sender', 'no.contract@example.com', null, false, '', 'Pro', now() - interval '15 days', 'not_found', null, false, null)
on conflict do nothing;

insert into organisation_addon_orders (id, tenant_id, addon, quantity, amount_cents, currency, status, message, created_by, created_at, paid_at) values
  ('d0000000-0000-4000-8000-006000000501', 'a0000000-0000-4000-8000-000000000002', 'consulting_hour', 4, null, 'eur', 'requested',
    'We would like help to set up our placement tests for the spring term: about four hours, ideally in January.', 'c0000000-0000-4000-8000-000000000005', now() - interval '3 days', null),
  ('d0000000-0000-4000-8000-006000000502', 'a0000000-0000-4000-8000-000000000001', 'onboarding_enterprise', 1, null, 'eur', 'requested',
    'Onboarding for our three depots, as agreed in the contract call.', 'c0000000-0000-4000-8000-000000000001', now() - interval '6 days', null),
  ('d0000000-0000-4000-8000-006000000503', 'a0000000-0000-4000-8000-000000000002', 'subject_review_hour', 3, 27000, 'eur', 'fulfilled',
    'A review of our new grammar course by a subject expert.', 'c0000000-0000-4000-8000-000000000005', now() - interval '20 days', now() - interval '12 days'),
  ('d0000000-0000-4000-8000-006000000504', 'a0000000-0000-4000-8000-000000000003', 'consulting_hour', 2, 30000, 'eur', 'fulfilled',
    'Two hours on setting up our compliance trainings.', 'c0000000-0000-4000-8000-000000000008', now() - interval '10 days', null),
  ('d0000000-0000-4000-8000-006000000505', 'a0000000-0000-4000-8000-000000000002', 'factory_runs_25', 1, 5900, 'eur', 'fulfilled',
    '', 'c0000000-0000-4000-8000-000000000005', now() - interval '25 days', now() - interval '25 days')
on conflict do nothing;

insert into admin.addon_invoices (order_id, tenant_id, lines, amount_cents, currency, invoice_id, number, stripe_status, live, state, created_at, sent_at, checked_at) values
  ('d0000000-0000-4000-8000-006000000502', 'a0000000-0000-4000-8000-000000000001',
    '[{"description": "Onboarding, Enterprise: kick-off and admin training", "quantity": 1, "unitCents": 290000}, {"description": "Depot sessions (hours)", "quantity": 6, "unitCents": 15000}]',
    380000, 'eur', null, null, null, true, 'sending', now() - interval '1 day', null, null),
  ('d0000000-0000-4000-8000-006000000503', 'a0000000-0000-4000-8000-000000000002',
    '[{"description": "Subject review (hour)", "quantity": 3, "unitCents": 9000}]',
    27000, 'eur', 'in_hb60_0503', 'B7F3C21D-0002', 'paid', true, 'sent', now() - interval '19 days', now() - interval '19 days', now() - interval '2 days'),
  ('d0000000-0000-4000-8000-006000000504', 'a0000000-0000-4000-8000-000000000003',
    '[{"description": "Consulting (hour)", "quantity": 2, "unitCents": 15000}]',
    30000, 'eur', 'in_hb60_0504', 'B7F3C21D-0003', 'open', true, 'sent', now() - interval '9 days', now() - interval '9 days', now() - interval '1 day')
on conflict do nothing;

insert into accounting_archive (id, source, source_id, tenant_id, account_id, organisation, record, occurred_at, reason, archived_at) values
  ('d0000000-0000-4000-8000-006000000701', 'marketplace_invoices', 'd0000000-0000-4000-8000-006000000791', null, null,
    '{"name": "Old Mill Crafts", "legal_name": "Old Mill Crafts OÜ", "country": "EE"}',
    '{"number": "OMC-2025-00012", "gross_cents": 4900, "currency": "eur", "buyer_name": "Petra Novak", "item": "Pottery for beginners"}',
    now() - interval '420 days', 'organisation_erased', now() - interval '90 days'),
  ('d0000000-0000-4000-8000-006000000702', 'marketplace_payouts', 'd0000000-0000-4000-8000-006000000792', null, null,
    '{"name": "Old Mill Crafts", "legal_name": "Old Mill Crafts OÜ", "country": "EE"}',
    '{"number": "MP-2025-000004", "amount_cents": 4410, "currency": "eur"}',
    now() - interval '400 days', 'organisation_erased', now() - interval '90 days'),
  ('d0000000-0000-4000-8000-006000000703', 'course_orders', 'd0000000-0000-4000-8000-006000000793', null, null, null,
    '{"amount_cents": 2290, "currency": "eur", "buyerName": "Rui Almeida", "item": "Course on request (medium)"}',
    now() - interval '150 days', 'account_erased', now() - interval '20 days')
on conflict do nothing;

insert into platform_marketplace (id, enabled, allow_own, allow_marketplace, enabled_at, sale_model, providers, commission_bps, commission_fixed_cents,
  hold_days, payout_interval, payout_minimum_cents, payout_release, refund_commission, dispute_costs_by, claim_days, statements,
  payout_debtor_name, payout_debtor_iban, payout_debtor_bic, invoicing, issuer_name, issuer_address, issuer_vat_number, issuer_registration)
values (true, true, true, true, now() - interval '620 days', 'agency', '{manual,stripe}', 1000, 0,
  14, 'monthly', 2000, 'approval', 'proportional', 'organisation', 90, 'self_billing',
  'Northwind Learning OÜ', 'EE382200221020145685', 'HABAEE2X', 'academy', 'Northwind Learning OÜ', 'Example street 1, 10111 UTC, Estonia', 'EE999999999', '19999999')
on conflict do nothing;

insert into marketplace_tax_rates (country, kind, rate_bps, note) values
  ('EE', '*', 2400, 'VAT 24 %'),
  ('DE', '*', 1900, 'USt. 19 %'),
  ('AT', 'course', 2000, 'USt. 20 %'),
  ('*', 'commission', 0, 'Reverse charge: the recipient owes the VAT')
on conflict do nothing;
insert into organisation_payments (tenant_id, allow_own, commission_bps, exception_note, exception_at) values
  ('a0000000-0000-4000-8000-000000000003', true, 800, 'Pilot partner, contract BP-2026-03', now() - interval '30 days')
on conflict do nothing;

insert into marketplace_sellers (tenant_id, legal_name, address_line1, postal_code, city, country, tax_number, tax_number_hint, vat_number, registration_number, iban, iban_hint, self_billing_agreed_at, updated_at) values
  ('a0000000-0000-4000-8000-000000000002', 'Lakeside Language School OÜ', 'Järve 12', '10112', 'UTC', 'EE', 'sealed by the portal', '…4821', 'EE100200300', '16000001', 'sealed by the portal', '…7731', now() - interval '600 days', now() - interval '600 days'),
  ('a0000000-0000-4000-8000-000000000003', 'Brightpath Training GmbH', 'Musterweg 5', '20095', 'Hamburg', 'DE', 'sealed by the portal', '…0917', 'DE999999999', 'HRB 99999', null, null, null, now() - interval '400 days')
on conflict do nothing;

insert into courses (id, tenant_id, slug, title, created_by) values
  ('d0000000-0000-4000-8000-006000000801', 'a0000000-0000-4000-8000-000000000002', 'hb60-business-english-b2', 'Business English B2', 'c0000000-0000-4000-8000-000000000005'),
  ('d0000000-0000-4000-8000-006000000802', 'a0000000-0000-4000-8000-000000000002', 'hb60-spanish-travel-a1', 'Spanish for Travel A1', 'c0000000-0000-4000-8000-000000000005'),
  ('d0000000-0000-4000-8000-006000000803', 'a0000000-0000-4000-8000-000000000003', 'hb60-forklift-refresher', 'Forklift Safety Refresher', 'c0000000-0000-4000-8000-000000000008')
on conflict do nothing;
insert into orders (id, tenant_id, course_id, amount_cents, currency, status, customer_email, created_at, paid_at, refunded_at, tax_cents, sale_model, stripe_account, payment_provider, commission_bps, commission_cents, share_cents)
select ('d0000000-0000-4000-8000-0060000009' || lpad(n::text, 2, '0'))::uuid, tenant, course, gross, 'eur', status, email,
  now() - make_interval(days => days), now() - make_interval(days => days), case when status = 'refunded' then now() - interval '100 days' end,
  tax, 'agency', 'platform', 'stripe', bps, commission, gross - commission
from (values
  (1,  'a0000000-0000-4000-8000-000000000002'::uuid, 'd0000000-0000-4000-8000-006000000801'::uuid, 14900, 2884, 1000, 1202, 'paid', 'hanna.virtanen@example.com', 600),
  (2,  'a0000000-0000-4000-8000-000000000002'::uuid, 'd0000000-0000-4000-8000-006000000802'::uuid,  7900, 1529, 1000,  637, 'paid', 'marco.bianchi@example.com', 500),
  (3,  'a0000000-0000-4000-8000-000000000002'::uuid, 'd0000000-0000-4000-8000-006000000801'::uuid, 14900, 2884, 1000, 1202, 'paid', 'lea.schmidt@example.com', 380),
  (4,  'a0000000-0000-4000-8000-000000000002'::uuid, 'd0000000-0000-4000-8000-006000000802'::uuid,  7900, 1529, 1000,  637, 'paid', 'tomas.kral@example.com', 360),
  (5,  'a0000000-0000-4000-8000-000000000002'::uuid, 'd0000000-0000-4000-8000-006000000801'::uuid, 14900, 2884, 1000, 1202, 'paid', 'ana.silva@example.com', 340),
  (6,  'a0000000-0000-4000-8000-000000000002'::uuid, 'd0000000-0000-4000-8000-006000000801'::uuid, 14900, 2884, 1000, 1202, 'paid', 'jan.dvorak@example.com', 120),
  (7,  'a0000000-0000-4000-8000-000000000002'::uuid, 'd0000000-0000-4000-8000-006000000802'::uuid,  7900, 1529, 1000,  637, 'paid', 'mia.larsen@example.com', 90),
  (8,  'a0000000-0000-4000-8000-000000000002'::uuid, 'd0000000-0000-4000-8000-006000000801'::uuid, 14900, 2884, 1000, 1202, 'paid', 'paul.martin@example.com', 60),
  (9,  'a0000000-0000-4000-8000-000000000002'::uuid, 'd0000000-0000-4000-8000-006000000802'::uuid,  7900, 1529, 1000,  637, 'paid', 'eva.horak@example.com', 45),
  (10, 'a0000000-0000-4000-8000-000000000002'::uuid, 'd0000000-0000-4000-8000-006000000801'::uuid, 14900, 2884, 1000, 1202, 'paid', 'hanna.virtanen@example.com', 20),
  (11, 'a0000000-0000-4000-8000-000000000002'::uuid, 'd0000000-0000-4000-8000-006000000802'::uuid,  7900, 1529, 1000,  637, 'paid', 'marco.bianchi@example.com', 8),
  (12, 'a0000000-0000-4000-8000-000000000002'::uuid, 'd0000000-0000-4000-8000-006000000801'::uuid, 14900, 2884, 1000, 1202, 'paid', 'aiko.tanaka@example.com', 3),
  (13, 'a0000000-0000-4000-8000-000000000003'::uuid, 'd0000000-0000-4000-8000-006000000803'::uuid,  5900,  942,  800,  397, 'paid', 'leon.becker@example.com', 400),
  (14, 'a0000000-0000-4000-8000-000000000003'::uuid, 'd0000000-0000-4000-8000-006000000803'::uuid,  5900,  942,  800,  397, 'paid', 'nora.klein@example.com', 200),
  (15, 'a0000000-0000-4000-8000-000000000003'::uuid, 'd0000000-0000-4000-8000-006000000803'::uuid,  5900,  942,  800,  397, 'refunded', 'finn.wolf@example.com', 150)
) as s(n, tenant, course, gross, tax, bps, commission, status, email, days)
on conflict do nothing;
insert into marketplace_payout_runs (id, number, provider, status, cutoff, prepared_at, released_at, cancelled_at) values
  ('d0000000-0000-4000-8000-006000001101', 1, 'manual', 'released', now() - interval '50 days', now() - interval '50 days', now() - interval '50 days', null),
  ('d0000000-0000-4000-8000-006000001102', 2, 'stripe', 'cancelled', now() - interval '21 days', now() - interval '21 days', null, now() - interval '21 days'),
  ('d0000000-0000-4000-8000-006000001103', 3, 'manual', 'prepared', now() - interval '1 day', now() - interval '1 day', null, null)
on conflict do nothing;
select setval('marketplace_payout_runs_number_seq', greatest(3, (select max(number) from marketplace_payout_runs)));
insert into admin.audit (at, staff_id, action, detail, ip) values
  (now() - interval '50 days', null, 'payout_run_released', '{"runId": "d0000000-0000-4000-8000-006000001101", "provider": "manual", "automatic": true, "scheduled": true}', null);

insert into marketplace_payouts (id, run_id, tenant_id, amount_cents, currency, status, withheld, statement_number, paid_at, created_at) values
  ('d0000000-0000-4000-8000-006000001201', 'd0000000-0000-4000-8000-006000001101', 'a0000000-0000-4000-8000-000000000002', 76581, 'eur', 'paid', '{}', 'MP-2026-000001', now() - interval '48 days', now() - interval '50 days'),
  ('d0000000-0000-4000-8000-006000001202', 'd0000000-0000-4000-8000-006000001101', 'a0000000-0000-4000-8000-000000000003', 11006, 'eur', 'withheld', '{iban,self_billing}', null, null, now() - interval '50 days'),
  ('d0000000-0000-4000-8000-006000001203', 'd0000000-0000-4000-8000-006000001102', 'a0000000-0000-4000-8000-000000000002', 20961, 'eur', 'cancelled', '{stripe_account}', null, null, now() - interval '21 days'),
  ('d0000000-0000-4000-8000-006000001204', 'd0000000-0000-4000-8000-006000001103', 'a0000000-0000-4000-8000-000000000002', 34659, 'eur', 'prepared', '{}', null, null, now() - interval '1 day')
on conflict do nothing;
insert into marketplace_entries (id, tenant_id, order_id, kind, source_id, gross_cents, tax_cents, net_cents, commission_cents, share_cents, currency, available_at, occurred_at, payout_id, note)
select ('d0000000-0000-4000-8000-0060000010' || lpad(o.n::text, 2, '0'))::uuid, o.tenant_id, o.id, 'sale', 'hb60-sale-' || o.n,
  o.amount_cents, o.tax_cents, o.amount_cents - o.tax_cents, o.commission_cents, o.share_cents, 'eur',
  o.paid_at + interval '14 days', o.paid_at,
  case when o.tenant_id = 'a0000000-0000-4000-8000-000000000002' and o.paid_at + interval '14 days' <= now() - interval '50 days'
    then 'd0000000-0000-4000-8000-006000001201'::uuid end, null
from (select *, substring(id::text from 35)::int as n from orders where id::text like 'd0000000-0000-4000-8000-0060000009%') o
on conflict do nothing;

insert into marketplace_entries (id, tenant_id, order_id, kind, source_id, gross_cents, tax_cents, net_cents, commission_cents, share_cents, currency, available_at, occurred_at, payout_id, note) values
  ('d0000000-0000-4000-8000-006000001051', 'a0000000-0000-4000-8000-000000000002', null, 'payout', 'payout:d0000000-0000-4000-8000-006000001201', 0, 0, 0, 0, -76581, 'eur', now() - interval '50 days', now() - interval '50 days', 'd0000000-0000-4000-8000-006000001201', null),
  ('d0000000-0000-4000-8000-006000001052', 'a0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-006000000915', 'refund', 'hb60-refund-15', -5900, -942, -4958, -397, -5503, 'eur', now() - interval '100 days', now() - interval '100 days', null, 'Withdrawal within 14 days'),
  ('d0000000-0000-4000-8000-006000001053', 'a0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-006000000914', 'dispute', 'hb60-dispute-14', -5900, -942, -4958, 0, -7003, 'eur', now() - interval '40 days', now() - interval '40 days', null, 'Card dispute lost, fee 15.00'),
  ('d0000000-0000-4000-8000-006000001054', 'a0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-006000000913', 'dispute', 'hb60-dispute-13', -5900, -942, -4958, 0, -7003, 'eur', now() - interval '30 days', now() - interval '30 days', null, 'Card dispute lost, fee 15.00')
on conflict do nothing;
insert into marketplace_term_changes (id, tenant_id, terms, previous, note, requested_by, requested_at, notified_at, notified, effective_at) values
  ('d0000000-0000-4000-8000-006000001301', null, '{"commissionBps": 1200}', '{"commissionBps": 1000}', null, 'robin.vale@example.org',
    now() - interval '3 days', now() - interval '3 days', 2, now() + interval '12 days')
on conflict do nothing;
update pricing_plans p set monthly_cents = v.monthly, yearly_cents = v.yearly, learners = v.learners, extra_learners_cents = v.extra,
  support_minutes = v.support, base_share_cents = v.base, quotas = v.quotas::jsonb, features = v.features::text[], updated_at = now()
from (values
  ('free', 0, null::int, 0, null::int, 0, 0,
    '{"knowledgeSources": 0, "knowledgeDocuments": 0, "knowledgeMb": 0, "knowledgePages": 0, "mediaGb": 0, "deliveryGb": 0, "liveHours": 0, "liveRoomSize": 0, "creativeRooms": 0, "labPlaces": 0, "labStorageGb": 0, "factoryRuns": 0}', '{}'),
  ('pro', 0, 0, 0, 0, 0, 0,
    '{"knowledgeSources": 0, "knowledgeDocuments": 0, "knowledgeMb": 0, "knowledgePages": 0, "mediaGb": 0, "deliveryGb": 0, "liveHours": 0, "liveRoomSize": 0, "creativeRooms": 0, "labPlaces": 0, "labStorageGb": 0, "factoryRuns": 0}', '{}'),
  ('business', 0, 0, 0, 0, 0, 0,
    '{"knowledgeSources": 0, "knowledgeDocuments": 0, "knowledgeMb": 0, "knowledgePages": 0, "mediaGb": 0, "deliveryGb": 0, "liveHours": 0, "liveRoomSize": 0, "creativeRooms": 0, "labPlaces": 0, "labStorageGb": 0, "factoryRuns": 0}', '{own_mascot}'),
  ('enterprise', 0, 0, 0, 0, 0, 0,
    '{"knowledgeSources": 0, "knowledgeDocuments": 0, "knowledgeMb": 0, "knowledgePages": 0, "mediaGb": 0, "deliveryGb": 0, "liveHours": 0, "liveRoomSize": 0, "creativeRooms": 0, "labPlaces": 0, "labStorageGb": 0, "factoryRuns": 0}', '{own_mascot}')
) as v(key, monthly, yearly, learners, extra, support, base, quotas, features)
where p.key = v.key;

update organisation_addons a set kind = v.kind, position = v.pos, monthly_cents = v.monthly, yearly_cents = v.yearly, once_cents = v.once,
  effect = v.effect::jsonb, plans = v.plans::text[], max_quantity = v.maxq, cost_cents = v.cost, updated_at = now()
from (values
  ('lab_node',              'recurring',  1, 24900, 249000, null::int, '{}',                   '{business,enterprise}',          5,   8700),
  ('storage_100gb',         'recurring',  2,  1900,  19000, null::int, '{"mediaGb": 100}',     '{pro,business,enterprise}',     20,    200),
  ('factory_runs_25',       'one_time',   3,  null::int, null::int, 5900, '{"factoryRuns": 25}', '{free,pro,business,enterprise}', 20,  1000),
  ('onboarding_team',       'one_time',   4,  null::int, null::int, 49000, '{}',               '{pro}',                          1, 28500),
  ('onboarding_business',   'one_time',   5,  null::int, null::int, 149000, '{}',              '{business}',                     1, 85500),
  ('onboarding_enterprise', 'on_request', 6,  null::int, null::int, null::int, '{}',           '{enterprise}',                   1,      0),
  ('consulting_hour',       'on_request', 7,  null::int, null::int, 15000, '{}',               '{free,pro,business,enterprise}', 200, 9500),
  ('subject_review_hour',   'on_request', 8,  null::int, null::int,  9000, '{}',               '{free,pro,business,enterprise}', 200, 9500)
) as v(key, kind, pos, monthly, yearly, once, effect, plans, maxq, cost)
where a.key = v.key;
