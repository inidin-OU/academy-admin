insert into pricing_plans (key, position, monthly_cents, yearly_cents, learners, extra_learners_cents, support_minutes, base_share_cents, quotas, published) values
  ('free', 1, 0, null, 0, null, 0, 0, '{"knowledgeSources":0,"knowledgeDocuments":0,"knowledgeMb":0}', true),
  ('pro', 2, 0, 0, 0, 0, 0, 0, '{"knowledgeSources":0,"knowledgeDocuments":0,"knowledgeMb":0}', true),
  ('business', 3, 0, 0, 0, 0, 0, 0, '{"knowledgeSources":0,"knowledgeDocuments":0,"knowledgeMb":0}', true),
  ('enterprise', 4, 0, 0, 0, 0, 0, 0, '{"knowledgeSources":0,"knowledgeDocuments":0,"knowledgeMb":0}', true)
on conflict do nothing;
insert into organisation_addons (key, kind, position, monthly_cents, yearly_cents, once_cents, plans, max_quantity, cost_cents, published, effect) values
  ('lab_node', 'recurring', 10, 0, 0, null, '{business,enterprise}', 5, 0, true, '{}'),
  ('storage_100gb', 'recurring', 20, 0, null, null, '{pro,business,enterprise}', 10, 0, false, '{}'),
  ('factory_runs_25', 'one_time', 30, null, null, 0, '{pro,business,enterprise}', 10, 0, true, '{}'),
  ('onboarding_business', 'on_request', 40, null, null, null, '{business}', 1, 0, true, '{}'),
  ('consulting_hour', 'on_request', 50, null, null, null, '{pro,business,enterprise}', 40, 0, true, '{}')
on conflict do nothing;
insert into tenants (id, slug, name, created_at, kind, audience, knowledge_sources, knowledge_allowed, knowledge_protection)
values
  ('d0000000-0000-4000-8000-003000000001', 'northwind-crafts', 'Northwind Crafts', now() - interval '400 days', 'business', 'external', false, true, 'off'),
  ('d0000000-0000-4000-8000-003000000002', 'quayside-studio', 'Quayside Design Studio', now() - interval '300 days', 'business', 'external', false, true, 'off'),
  ('d0000000-0000-4000-8000-003000000003', 'riverside-physio', 'Riverside Physiotherapy', now() - interval '50 days', 'business', 'internal', true, true, 'requested'),
  ('d0000000-0000-4000-8000-003000000004', 'alder-moss', 'Alder & Moss Tax Advisers', now() - interval '80 days', 'business', 'internal', true, true, 'on')
on conflict do nothing;

insert into users (id, tenant_id, email, name, first_name, last_name, roles, joined_at, created_at, last_sign_in_at)
values
  ('d1000000-0000-4000-8000-003000000001', 'd0000000-0000-4000-8000-003000000001', 'hanna.voss@northwind.example.org', 'Hanna Voss', 'Hanna', 'Voss', '{global_admin}', now() - interval '400 days', now() - interval '400 days', now() - interval '60 days'),
  ('d1000000-0000-4000-8000-003000000002', 'd0000000-0000-4000-8000-003000000001', 'per.lund@northwind.example.org', 'Per Lund', 'Per', 'Lund', '{student}', now() - interval '380 days', now() - interval '380 days', now() - interval '90 days'),
  ('d1000000-0000-4000-8000-003000000003', 'd0000000-0000-4000-8000-003000000002', 'iris.bakker@quayside.example.org', 'Iris Bakker', 'Iris', 'Bakker', '{trainer}', now() - interval '300 days', now() - interval '300 days', now() - interval '40 days'),
  ('d1000000-0000-4000-8000-003000000004', 'd0000000-0000-4000-8000-003000000003', 'leah.morgan@riverside.example.org', 'Leah Morgan', 'Leah', 'Morgan', '{global_admin,trainer}', now() - interval '50 days', now() - interval '50 days', now() - interval '3 hours'),
  ('d1000000-0000-4000-8000-003000000005', 'd0000000-0000-4000-8000-003000000003', 'ben.achebe@riverside.example.org', 'Ben Achebe', 'Ben', 'Achebe', '{student}', now() - interval '45 days', now() - interval '45 days', now() - interval '1 day'),
  ('d1000000-0000-4000-8000-003000000006', 'd0000000-0000-4000-8000-003000000004', 'clara.moss@aldermoss.example.org', 'Clara Moss', 'Clara', 'Moss', '{global_admin}', now() - interval '80 days', now() - interval '80 days', now() - interval '5 hours')
on conflict do nothing;
insert into admin.staff (id, email, name, roles, must_change_password, created_at)
values ('e0000000-0000-4000-8000-003000000001', 'sam.ortega@example.org', 'Sam Ortega', '{operations}', false, now() - interval '150 days')
on conflict do nothing;
insert into organisation_plans (tenant_id, plan, extra_packs, until, note, set_at, beta, addons) values
  ('a0000000-0000-4000-8000-000000000001', 'business', 1, (now() + interval '300 days')::date, 'Contract 2026-114', now() - interval '60 days', false, '{"lab_node": 1}'),
  ('a0000000-0000-4000-8000-000000000003', 'enterprise', 0, null, '', now() - interval '35 days', true, '{}')
on conflict do nothing;
insert into organisation_addon_orders (id, tenant_id, addon, quantity, amount_cents, currency, status, message, created_at, paid_at) values
  ('d2000000-0000-4000-8000-003000000001', 'a0000000-0000-4000-8000-000000000001', 'factory_runs_25', 1, 24900, 'eur', 'fulfilled', '', now() - interval '40 days', now() - interval '40 days'),
  ('d2000000-0000-4000-8000-003000000002', 'a0000000-0000-4000-8000-000000000001', 'onboarding_business', 1, null, 'eur', 'requested', 'Two sessions for our new trainers in January.', now() - interval '2 days', null),
  ('d2000000-0000-4000-8000-003000000003', 'a0000000-0000-4000-8000-000000000001', 'factory_runs_25', 2, 49800, 'eur', 'expired', '', now() - interval '70 days', null)
on conflict do nothing;
insert into organisation_run_credits (id, tenant_id, runs, expires_at, order_id, note, created_at) values
  ('d2100000-0000-4000-8000-003000000001', 'a0000000-0000-4000-8000-000000000001', 25, now() + interval '325 days', 'd2000000-0000-4000-8000-003000000001', '', now() - interval '40 days'),
  ('d2100000-0000-4000-8000-003000000002', 'a0000000-0000-4000-8000-000000000001', 10, now() + interval '350 days', null, 'Goodwill after the outage of 12 November, ticket 2871', now() - interval '15 days')
on conflict do nothing;
insert into sso_connections (id, tenant_id, provider, name, issuer, client_id, client_secret, secret_hint, active, created_at) values
  ('d3000000-0000-4000-8000-003000000001', 'a0000000-0000-4000-8000-000000000001', 'microsoft', 'Harbour staff (Entra ID)', 'https://login.microsoftonline.com/00000000-0000-4000-8000-003000000099/v2.0', '00000000-0000-4000-8000-003000000098', '', '', true, now() - interval '150 days'),
  ('d3000000-0000-4000-8000-003000000002', 'a0000000-0000-4000-8000-000000000002', 'google', 'Lakeside Google Workspace', 'https://accounts.google.com', 'lakeside-example.apps.googleusercontent.com', '', '', false, now() - interval '20 days')
on conflict do nothing;
insert into sso_domains (id, tenant_id, connection_id, domain, token, verified_at, created_at) values
  ('d3100000-0000-4000-8000-003000000001', 'a0000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-003000000001', 'harbour.example.org', 'handbook', now() - interval '150 days', now() - interval '150 days'),
  ('d3100000-0000-4000-8000-003000000002', 'a0000000-0000-4000-8000-000000000002', 'd3000000-0000-4000-8000-003000000002', 'lakeside.example.org', 'handbook', now() - interval '20 days', now() - interval '20 days')
on conflict do nothing;
insert into knowledge_review_managed (tenant_id, base_url, model, server, address, cert_sha256, state, checked_at, org_enabled, org_switched_by, org_switched_at, set_by, set_at)
values ('a0000000-0000-4000-8000-000000000001', 'https://192.0.2.21:8443', 'qwen3.5:2b', 'vllm', '192.0.2.21', 'sha256:3f9a…c41e', 'ok', now() - interval '2 hours', true, 'c0000000-0000-4000-8000-000000000001', now() - interval '20 days', 'robin.vale@example.org', now() - interval '21 days')
on conflict do nothing;
insert into organisation_contracts (id, tenant_id, version, accepted_at, accepted_by, signer, controller, processor, details, sections, text_sha256, kind) values
  ('d4000000-0000-4000-8000-003000000001', 'a0000000-0000-4000-8000-000000000002', '2026-11', now() - interval '119 days', 'c0000000-0000-4000-8000-000000000005', 'Elena Rossi, managing director', '{}', '{}', '{}', '[]', repeat('a', 64), 'terms'),
  ('d4000000-0000-4000-8000-003000000002', 'a0000000-0000-4000-8000-000000000002', '2026-11-r2', now() - interval '119 days', 'c0000000-0000-4000-8000-000000000005', 'Elena Rossi, managing director', '{}', '{}', '{}', '[]', repeat('b', 64), 'dpa'),
  ('d4000000-0000-4000-8000-003000000003', 'a0000000-0000-4000-8000-000000000001', '2026-11', now() - interval '209 days', 'c0000000-0000-4000-8000-000000000001', 'Mara Lindqvist, head of training', '{}', '{}', '{}', '[]', repeat('c', 64), 'terms'),
  ('d4000000-0000-4000-8000-003000000004', 'a0000000-0000-4000-8000-000000000001', '2026-11-r2', now() - interval '209 days', 'c0000000-0000-4000-8000-000000000001', 'Mara Lindqvist, head of training', '{}', '{}', '{}', '[]', repeat('d', 64), 'dpa')
on conflict do nothing;
insert into organisation_contract_notices (tenant_id, kind, version, sent_at, effective_at) values
  ('a0000000-0000-4000-8000-000000000002', 'dpa', '2026-11-r3', now() - interval '5 days', now() + interval '25 days')
on conflict do nothing;
insert into organisation_restrictions (id, tenant_id, kind, facts, rule, effective_at, imposed_by, imposed_at, lifted_at, lifted_by, lift_note, notified_at) values
  ('d5000000-0000-4000-8000-003000000001', 'a0000000-0000-4000-8000-000000000002', 'catalogue_hidden',
   'Three public courses of the organisation use photos from a stock agency without a licence; the rights holder reported them on 20 November and the organisation did not answer within 7 days.',
   'Terms for Organisations, section 7.2 (content of the organisation)', now() - interval '2 days', 'robin.vale@example.org', now() - interval '2 days', null, null, null, now() - interval '2 days'),
  ('d5000000-0000-4000-8000-003000000002', 'a0000000-0000-4000-8000-000000000002', 'marketplace_suspended',
   'Invoices of the organisation''s course sales named no seller address, so buyers could not claim their rights.',
   'Terms for Organisations, Annex D, section 3', now() - interval '70 days', 'robin.vale@example.org', now() - interval '70 days', now() - interval '55 days', 'robin.vale@example.org',
   'The organisation added its address to every invoice; sales are open again.', now() - interval '70 days'),
  ('d5000000-0000-4000-8000-003000000003', 'd0000000-0000-4000-8000-003000000002', 'termination',
   'The organisation''s invoices for its plan have been unpaid for four months despite three reminders.',
   'Terms for Organisations, section 12.3 (termination for non-payment)', now() - interval '70 days', 'robin.vale@example.org', now() - interval '110 days', null, null, null, now() - interval '110 days')
on conflict do nothing;
insert into organisation_exports (id, tenant_id, requested_at, status, started_at, finished_at) values
  ('d5100000-0000-4000-8000-003000000001', 'a0000000-0000-4000-8000-000000000002', now() - interval '30 days', 'ready', now() - interval '30 days', now() - interval '30 days')
on conflict do nothing;
insert into organisation_switch_requests (id, tenant_id, requested_by, requested_at, switch_at, transition_until, retrieve_until) values
  ('d6000000-0000-4000-8000-003000000001', 'd0000000-0000-4000-8000-003000000001', 'd1000000-0000-4000-8000-003000000001', now() - interval '140 days', now() - interval '110 days', now() - interval '80 days', now() - interval '36 days')
on conflict do nothing;
insert into organisation_erasures (tenant_id, basis, source_id, export_ends_at, erase_at, first_notice_at, last_notice_at, due_ticket_at, created_at) values
  ('d0000000-0000-4000-8000-003000000001', 'switch', 'd6000000-0000-4000-8000-003000000001', now() - interval '36 days', now() - interval '6 days', now() - interval '36 days', now() - interval '13 days', now() - interval '13 days', now() - interval '50 days'),
  ('d0000000-0000-4000-8000-003000000002', 'termination', 'd5000000-0000-4000-8000-003000000003', now() - interval '10 days', now() + interval '20 days', now() - interval '10 days', null, null, now() - interval '40 days')
on conflict do nothing;
insert into admin.erasure_instructions (id, tenant_id, organisation, ticket, reference, requested_by, requested_at, status) values
  ('d6100000-0000-4000-8000-003000000001', 'd0000000-0000-4000-8000-003000000002', 'Quayside Design Studio', 3041,
   'Ticket #3041, message of 27 November from the managing director (signed instruction attached); authority checked in the company register.',
   'e0000000-0000-4000-8000-003000000001', now() - interval '1 day', 'pending')
on conflict do nothing;
insert into platform_jobs (id, kind, payload, requested_by, status, result, created_at, started_at, finished_at) values
  ('d6200000-0000-4000-8000-003000000001', 'erase_organisation', '{"tenantId": "d0000000-0000-4000-8000-003000000099", "ticket": 2950}', 'robin.vale@example.org', 'done',
   '{"organisation": "Fjord Outdoor Gear", "members": 14, "accountsGone": 3, "files": 212, "accountingArchived": {"invoices": 12, "ledger_entries": 31}}',
   now() - interval '24 days', now() - interval '24 days', now() - interval '24 days' + interval '4 minutes')
on conflict do nothing;
insert into organisation_signups (id, token_hash, email, request, beta_code, created_at, expires_at, claimed_at) values
  ('d7000000-0000-4000-8000-003000000001', 'handbook-1', 'olga.petrova@meadowfarm.example.org', '{"tenantName": "Meadow Farm Cooperative", "tenantSlug": "meadow-farm", "kind": "business", "region": "eu", "locale": "en"}', 'P3VN8GDZ2YKA', now() - interval '2 hours', now() + interval '22 hours', null),
  ('d7000000-0000-4000-8000-003000000002', 'handbook-2', 'daniel.weiss@summitsafety.example.org', '{"tenantName": "Summit Safety Training", "tenantSlug": "summit-safety", "kind": "business", "region": "eu", "locale": "de"}', null, now() - interval '20 hours', now() + interval '4 hours', null),
  ('d7000000-0000-4000-8000-003000000003', 'handbook-3', 'ana.silva@coastline.example.org', '{"tenantName": "Coastline Hotels", "tenantSlug": "coastline-hotels", "kind": "business", "region": "eu", "locale": "es"}', 'H6TR2MWQ8XEB', now() - interval '30 hours', now() - interval '6 hours', null),
  ('d7000000-0000-4000-8000-003000000004', 'handbook-4', 'jonas.berg@pinewood.example.org', '{"tenantName": "Pinewood Academy of Crafts", "tenantSlug": "pinewood-crafts", "kind": "business", "region": "eu", "locale": "en"}', null, now() - interval '5 hours', now() + interval '19 hours', now() - interval '1 hour')
on conflict do nothing;
update platform_operator set
  company_name = 'Example Learning OÜ',
  address = E'Sample Street 1\n10111 UTC\nEstonia',
  registration_number = '10000000',
  vat_number = 'EE100000000',
  representative = 'Robin Vale, member of the management board',
  email = 'hello@example.com',
  phone = '+372 600 0000',
  dsa_contact_email = 'dsa@example.com',
  contact_email = 'privacy@example.com',
  security_contact = 'security@example.com',
  privacy_contact = 'Data protection team, privacy@example.com',
  governing_law = 'the applicable law',
  courts = 'Harju County Court, UTC',
  website_url = 'https://www.example.com',
  website_label = 'www.example.com',
  description = 'Online courses, live sessions and an AI learning companion for organisations and learners.',
  logo_alt = 'Academy',
  dpa_revision = 'r2',
  dpa_sub_processors = '[{"name": "Example Hosting SAS", "service": "Servers and backups", "location": "France", "when": ""}, {"name": "Example Mail GmbH", "service": "Sending email", "location": "Germany", "when": ""}]',
  dpa_measures = '{"3": "Daily encrypted backups to a second data centre in the EU, kept 30 days; a restore is tested every month.", "4": "The measures are reviewed every six months and after every security incident by the management board.", "8": "Servers in ISO 27001 certified data centres of the hosting provider; no own premises hold personal data.", "11": "A named security lead; changes go through review and an audit log; staff are trained once a year."}',
  updated_at = now()
where id and company_name is null;
insert into platform_mascot (id, name, spoken_name, manifest, version, updated_at)
values (true, 'Lumo', 'Loomo', '{"stillScale":0.9,"stills":{"emoji.smile":{"alt":{"en":"{name} smiles.","de":"{name} lächelt.","fr":"{name} sourit."},"files":{"256":"emoji.smile.256.png"}},"emoji.wink":{"alt":{"en":"{name} winks.","de":"{name} zwinkert.","fr":"{name} fait un clin d''œil."},"files":{"256":"emoji.wink.256.png"}},"emoji.laugh":{"alt":{"en":"{name} laughs.","de":"{name} lacht.","fr":"{name} rit."},"files":{"256":"emoji.laugh.256.png"}},"pose.hello":{"alt":{"en":"{name} waves hello.","de":"{name} winkt zur Begrüßung.","fr":"{name} fait signe de la main."},"files":{"256":"pose.hello.256.png"}},"role.courses.portrait":{"alt":{"en":"{name} with a stack of course books.","de":"{name} mit einem Stapel Kursbücher.","fr":"{name} avec une pile de livres de cours."},"files":{"256":"role.courses.portrait.256.png"}},"portrait":{"alt":{"en":"{name}, the Academy''s AI learning assistant.","de":"{name}, der KI-Lernbegleiter der Academy.","fr":"{name}, l''assistant d''apprentissage IA de l''Academy."},"files":{"256":"portrait.256.png"}},"symbol.colour":{"alt":{"en":"{name}''s sign in colour.","de":"{name}s Zeichen in Farbe.","fr":"Le signe de {name} en couleur."},"files":{"256":"symbol.colour.256.png"}}},"speech":[],"files":[{"path":"emoji.smile.256.png","sha256":"7f96ef7c99700c4ec2dc1f591de22c4945ad8e2e626310cf1822f980cd23c73f","bytes":679},{"path":"emoji.wink.256.png","sha256":"05e18c62aca646faf07f43b7644b4de6f2eab9a4bf51af1d162d857f1facb8d6","bytes":658},{"path":"emoji.laugh.256.png","sha256":"181a5121c2431ba0061b4f883d094eeabbadecccca80f6523170ebcb5943afcb","bytes":644},{"path":"pose.hello.256.png","sha256":"6404e78da31c9208d2c255d75f9358eeb3a2c98cf194bd521efb9e249e9afd6c","bytes":721},{"path":"role.courses.portrait.256.png","sha256":"b6b8523ae4145e08b94e08bf457d7607a676e042e91d78e9ea4c963fc08575b1","bytes":678},{"path":"portrait.256.png","sha256":"d49d7bb567569f8158e9e0e9beb0d52cfa43bf7f9fecfa2e467750cf975773df","bytes":441},{"path":"symbol.colour.256.png","sha256":"bc29687b064f798d8d1e6c8eeac20f3ad525e22211770076f2e0e785ebda9805","bytes":642}],"persona":{"about":{"en":"Lumo is a small owl who has read every course on the platform twice. Curious, patient, and honest about what it doesn''t know: it is an AI and says so.","de":"Lumo ist eine kleine Eule, die jeden Kurs der Plattform zweimal gelesen hat. Neugierig, geduldig und ehrlich darüber, was sie nicht weiß: Sie ist eine KI und sagt das auch."}}}'::jsonb, 'pm1', now() - interval '12 days')
on conflict do nothing;
insert into platform_mascot_files (version, name, content_type, bytes, sha256, byte_size)
values
  ('pm1', 'emoji.smile.256.png', 'image/png', '\x89504e470d0a1a0a0000000d4948445200000080000000800806000000c33e61cb0000026e4944415478daeddd3d4ec3401006501f27756aea9c8ef3d173036a1a10124860e2fc79bc3beb799fb415c896e67b0eb113e369121111111111111111111111111111c99797e7d3c7d7aab66fc57f0f3f0300103a0d3c1b00183a0c3a2b00101a0c770400303418ec280020d868a8230180000000a2073a1a00080000207298230280000000a206b934cc88ed6ebd7ded070e32b2f056fb537ec3d2b22e0000503e040000a07c08000040f910000080f221000000e543e04f82b2950f010000281f02e543a07c08000040f910281f020000503e040000a07c082a01381c8e8bab4521adf70fc00d836f5144affd2bffcee1cf4b787f7b7d7845ecbf2c821600cee5e7676b8a9faf47f65f1a40aba37f9ec8d26fc170094069043d00b4287f8e008004005a163f5f007406d0b3fc2504e501b43afdca50feb5378925af09b40090a9fc4b0800d80040c6f2971000108c2073f97304652f0b6f056084f27f230020788d04a0f42783d5cbdf124149002396bf150200000000804200462e7f0b0400005007c01eca8f46000000000000c0ea753a1eff2d0000000000000000200702008a7f29d459000000000040d9dbc300287e73e89a813f1d0e7f56af6d9406b016c1daa32e1240cf578069e46401706f8991473f008321c8547ef97f1415f1066c5ee852a9b7fe9ea37fc0b38173e55e5bdefdefe855e05e04194effa63d25d3f58016c503901c41f68b3fd35ee3de400f8c00c06363f68d40f9851128bf3002e517feb8d8059fc208945f1881f28b7e85cce3600a2350fe0010a23178fccba008a29e18a2fcc11178f217088a8740f920281e04c5c3a07410140f84c24544444444444444444444444464b7f90415c1cb642f4b6ab60000000049454e44ae426082'::bytea, '7f96ef7c99700c4ec2dc1f591de22c4945ad8e2e626310cf1822f980cd23c73f', 679),
  ('pm1', 'emoji.wink.256.png', 'image/png', '\x89504e470d0a1a0a0000000d4948445200000080000000800806000000c33e61cb000002594944415478daeddd3d4eeb401486612fc7756aeaac8ef5d1b3036a1a10121498383f783c3e67cef34aaeee1548f33d812410324d9224499224499224499224c5ebe5f9fcf17555fbdc86ff3efc08004038e8c0a30180e180838e0a00840e879b01000c1d0e360b0008763ad44c0020000080d6079a0d00040000d0f2303302800000005a1de4da61b6f8b87b7f7ceb373cc89683f7fa7cc6ef385ad40b00008c0f010000181f020000303e040000607c080000c0f810f896606ce343000000c687c0f810181f020000303e04c6870000008c0f010000181f824a00e6f9b47a013030806bc38f0cc1f80f8ebf44f0fef6faef0b82e0002ef5f36f5b868f06c1f8770268397a340c00dc00d063fc231100b002a0e7f0cbabe71d51002e5c478e7f0b415900bd1ef74718ff1a82b2df067a0088347ecffb0500041dbf1782f24fff461ebf0782d200328cbf3782d23f0104a030804ce3ef89a024808ce3ef850000000000a01080cce3ef81000000ea001861fcd608000000000000d87c9d4fa73f17000000000000000010030100c57f29d4a3000000000080b22f0f03a0f88b43b71cf8d33cffba8efa18a5016c45b0f556d712c0915f01a6cc4501f0e8882d6ffd0024431069fcf27f28aac51db0e5a06ba3defbffdcfa133e1ab834eeadcbbdff81be0a3c8a20c2c3bf69a4223d1fd0637800822388fee4cf346a5e1be80d2300f0b6316323307e6104c62f8cc0f8857f5cec099fc2088c5f1881f18bfe0a99b783298cc0f80920b4c6e0ed5f922288f48e21563d108177fc00c1f010181f04c3836078188c0e82e18130b8244992244992244992a461fb046179ebbc51fb28730000000049454e44ae426082'::bytea, '05e18c62aca646faf07f43b7644b4de6f2eab9a4bf51af1d162d857f1facb8d6', 658),
  ('pm1', 'emoji.laugh.256.png', 'image/png', '\x89504e470d0a1a0a0000000d4948445200000080000000800806000000c33e61cb0000024b4944415478daeddd314eeb401486d12cc7756aeaac8ef5d1b3036a1a101248c8e06092993b777ccf27b97a1296e63fc02384e4749224499224499224499224295f4f8f97b78fabdabd0dff79f819008030e8c0b3018061c04167050042c0e1ce00008680839d0500049d0e75260010000040eb039d0d00040000d0f230670400010000b43ac8adc36cf1717b7f7ceb373cc8968347ddcff881a365bd0000c0f810000080f121000000e343000000c6870000008c0f816f09c6363e040000607c088c0f81f121000000e343607c080000c0f810000080f121a8046059ce9b57c420d1f70760c7c1470c31eafec6ffe7e1af47787d79bef96a71ffb2082200fcd6d7bfdd33fcfabae5fea501447df6af6b39fa1e0cd7009446300240c4f86b040024001039fcfa0260308091e36f21280f20eac7af0ce3fff59fc4928f094400c834fe35040074009071fc2d040034469079fc3582b20f0bf70230c3f8df1100d0f89a0940e9df0c561fbf27829200661cbf170200000000804200661ebf07020000a803e008e3b746000000000000c0ddd7e57cfe7101000000000000000039100050fc49a17e0a000000000028fbe7610014ffe3d05e633c2ccbe605402204d1e3f744e005221200d8337e2f04002440300a80178a02c0cbc46540300280d7094cf455603600a7230580178c1e8e201a80f1274560fcc2df0a7ce92ff8e8a0077d20303e04c6f7db420ff840607c088cef29649ee20581f1e786d01a83b77f991441ab770c31fee408bcf317088687c0f820181e04c3c36074100c0f84c1254992244992244992241db677ebd1760a334f7e830000000049454e44ae426082'::bytea, '181a5121c2431ba0061b4f883d094eeabbadecccca80f6523170ebcb5943afcb', 644),
  ('pm1', 'pose.hello.256.png', 'image/png', '\x89504e470d0a1a0a0000000d4948445200000080000000800806000000c33e61cb000002984944415478daeddd3b6edb501005502e47b56ad75a9dea2ccd7d76903a4d0c0331e030a2c4cfe3701ee75c602a1b7ac2dc235ba2fc19061111111111111111111111111111917c79bfdffe7c4eb5b315ff77f919008070d0c2b30180e1804567050042c0727b000043c0627b0100c14e4bed0900040000d07aa1bd01800000005a2eb3470010000040ab454e2db3c5edee7dfbda6fb8c89685479da7fcc0d2b20e0000281f020000503e040000a07c08000040f910000080f221f02d41d9ca87000000940f81f221503e040000a07c08940f010000281f020000503e0495005c2ed7c9892824fa7c00662c3ea288a3ce57fec2e58f4bf8fdebe7ea69717e590411001ee5eb635b8a1fcf9af34b03887af48fd3b2f439189e01288de0080011e58f110090004064f1e301e0600047963f85a03c80a8975f19ca7ff524b1e43581080099ca7f8600801d00642c7f0a01008d11642e7f8ca0ec65e1bd00f450fe770400349e9e00947e67b07af97b222809a0c7f2f7420000000000500840cfe5ef81000000ea003843f9ad11000000000000b0796ed7eb7f030000000000000000e4400040f11f0af52a0000000000a0ecaf870150fc9743b72cfced72f9678eba8dd200b622d8faa86b09e0c8af0043cfc9026069892d1ffd00748660cff2df7edc5f8e3f14d5f889e0b8d0a952e77ede1a00738a7f0461384332bc1a7854eeab6972ee8ae2bfcf7096647839185dfe5600c39992e97a4044f10024471031ca2f8c40f90000501581f20b23507e61046b2ff8942cff6c6f172fb9d40bc0c9102cbdd6affc132118df17e517f911b2a9fba0fc02089e9daffc24105a63987ba6e2932168f51f43968cf21322881ce583a0f8ea08945f1882968a42d04a410cb65f14826d1703619b22222222222222222222222222d2573e00938a864e8268dec00000000049454e44ae426082'::bytea, '6404e78da31c9208d2c255d75f9358eeb3a2c98cf194bd521efb9e249e9afd6c', 721),
  ('pm1', 'role.courses.portrait.256.png', 'image/png', '\x89504e470d0a1a0a0000000d4948445200000080000000800806000000c33e61cb0000026d4944415478daeddd414ec2401805608ed3356bd71c823379304fe0de1bb876a331d184540aa54ea7337ddf4bfe950943fef7a950010f07111111111111111111111111111191f6f2fa7cfafc9eb4b315ffb3fc160080b0d1c25b0300c3068b6e1500081596db0300182a2cb6170010acb4d49e0040000000a517da1b00080000a0e4327b0400010000945ae4d4324bdceedab7affd828b2c5978adf3945fb1b456070000940f010000281f020000503e040000a07c08000040f910f895a06ce543000000ca8740f910281f020000503e04ca87000000940f010000281f822400c3709c9c1a85d43e1f80198baf51c456e72bffc1e58f4bf8787f5b3c25ce8f455003c0b5fc7eed3fc58f67c9f9d1006a7df78f53b2f439186e018846b005801ae58f1100d000809ac58f07808d016c59fe14827800b59e7eb550febd078991d7046a0068a9fc5b08005801408be54f2100a0308296cb1f2388bd2cbc16801ecabf440040e1e90940f45f06d3cb5f134124801ecb5f0b01000000004010809ecb5f03010000e400d843f9a511000000000000f0ef391d8f7f06000000000000000068030100e12f0af52c000000000020f6ed610084bf391480f0b7880310fe011100f88490dd957f3ebfdc1d1f145518c0d3302c9e5200e6147f0dc2610fd9faa7c0960096147f3987bd0480e0f2931f0c02108c40f9c108940f0000a908941f8c40f9c108965ef0892c7f6f97891fb9d40bc0ce103c7aad5ff93b4230be2fca0f7909d9d47d507e00825be72bbf1108a531cc3d53f18d2128f51f431e19e53788a0e6281f04c5a723507e30042d8542d04a2006db0f8560db61206c5344444444444444444444444444faca172cc5dcb691d886d60000000049454e44ae426082'::bytea, 'b6b8523ae4145e08b94e08bf457d7607a676e042e91d78e9ea4c963fc08575b1', 678),
  ('pm1', 'portrait.256.png', 'image/png', '\x89504e470d0a1a0a0000000d4948445200000080000000800806000000c33e61cb000001804944415478daeddb410dc020140541fcbbc440830350d103ec907c036fe7d88ee1799ef7d49bebdb7f9d7563c181101c08d161101e04e141101e04e141101e04e141101f02f121101e04f121101f02f121101e04f1d308c4092310258e4090300031c208440823307e1881d1e3080c1e0660ec300223871118378ec0b06100468d233068188031e3080c190660c43802038601182f8ec0706100468b2330581880b1e2080c0580b1aa008c14476020008c04804b02304e1c816100300e002e09c02871040601c0280038001c000e00078003c001e000700038001c000e00078003c001e000700038001c000e00e7d370e7c710078003c0f945dc5d191f00000000c040690010c4e303000000750010c4e303000004f5f8000000413d3e000040508f0f000010d4e303000004f5f8000000413d3e04e243203e000040203e04e243203e04e203000004e243203e04e283203c04e243203e04e283203c04e243203e08c283203c08c2e721a81a85a06214826a410ceac440583f06c2bade53ef00dfe80529b78133270000000049454e44ae426082'::bytea, 'd49d7bb567569f8158e9e0e9beb0d52cfa43bf7f9fecfa2e467750cf975773df', 441),
  ('pm1', 'symbol.colour.256.png', 'image/png', '\x89504e470d0a1a0a0000000d4948445200000080000000800806000000c33e61cb000002494944415478daeddd3b4ec3501005502fc7756a6a5647cdfed801350d0809a4c8e01092799ff19c2bbd0a2996e69e0462ece765111111111111111111111111111111992f0fcf4fef9fabdab115ff35fc1900803068e0b3018061c0a06705004287e16600004387c166010041a3a1660200010000440f341b000800002072981901400000005183dc1b66c4ebb67e7ded070e32b2f05ec7537ec7d2665d0000a07c08000040f910000080f221000000e543000000ca87c0af04652b1f020000503e04ca8740f910000080f221503e040000a07c08000040f9105402b0aea7ddd5a390dec707e08ac1f72862d4f195ffcfe16f4b787b7db979451cbf2c821e007ecbf7cfee297ebb6e397e6900bddefddb44967e0d864b004a231801a047f95b04004c00a067f1db05c0600023cbdf43501e40afaf5f3394ffd71f8925cf09f4003053f9971000d000c08ce5ef21002018c1cce56f11943d2ddc0a4086f2cf110010bc320128fd9fc1eae5b744501240c6f25b21000000000028042073f92d100000401d0047283f1a0100000000000077afc7d3e9c7020000000000000000e6400040f18b427d0b0000000000287b7b1800c56f0e05a0f82de20014df2002003b84f8f8afbe51544801eb7af3f2ee3fc0a7c04800f6099ce053202b80e5487155b00da3177706d9327e716fa0074600e0b131c746a0fcc208945f1881f20b9f2676c2a73002e51746a0fca29790791c4c6104ca4f00211a83c7bf244510f5c410e52747e0c95f20281e02e583a07810140f83d241503c100a1711111111111111111111111191c3e603eaf82156122a50870000000049454e44ae426082'::bytea, 'bc29687b064f798d8d1e6c8eeac20f3ad525e22211770076f2e0e785ebda9805', 642)
on conflict do nothing;
insert into platform_settings (key, value) values
  ('betaMode', 'false'), ('signupOrganisations', 'false'), ('signupStudents', 'false'),
  ('twoFactorForAdmins', 'true'), ('oauth', '{"google": true, "microsoft": true, "github": false}')
on conflict do nothing;
insert into beta_codes (id, code, note, plan, plan_until, created_at, used_at, used_for, account_id, tenant_id) values
  ('d8000000-0000-4000-8000-003000000001', 'K7MQ4RTX9WHC', 'Asked at the training fair, 25 Nov', 'enterprise', null, now() - interval '4 days', null, null, null, null),
  ('d8000000-0000-4000-8000-003000000002', 'Z9FJ4NCS7PDV', 'Partner school pilot', 'business', (now() + interval '90 days')::date, now() - interval '3 days', null, null, null, null),
  ('d8000000-0000-4000-8000-003000000003', 'C4WP9TZN3JKY', null, 'enterprise', null, now() - interval '1 day', null, null, null, null),
  ('d8000000-0000-4000-8000-003000000004', 'M2XK8HRT5QWG', 'Ticket 2790', 'enterprise', null, now() - interval '40 days', now() - interval '35 days', 'organisation', null, 'a0000000-0000-4000-8000-000000000003'),
  ('d8000000-0000-4000-8000-003000000005', 'R5HD3KVB7NZE', 'Learner asked by email', 'enterprise', null, now() - interval '14 days', now() - interval '12 days', 'student', 'b0000000-0000-4000-8000-000000000012', null)
on conflict do nothing;
insert into beta_codes (id, code, note, plan, plan_until, created_at, used_at, used_for, account_id, tenant_id) values
  ('d8000000-0000-4000-8000-003000000006', 'T6VB2MQ9XRJF', 'Training fair in October', 'enterprise', null, now() - interval '45 days', null, null, null, null)
on conflict do nothing;
update beta_codes set valid_until = created_at + interval '30 days' where id::text like 'd8000000-0000-4000-8000-0030000000%';
insert into site.beta_access_requests (id, name, email, organisation, message, created_at, confirmation_sent_at, notification_sent_at, source, conversation, answer, answered_at, beta_code, answer_sent_at) values
  ('d9000000-0000-4000-8000-003000000001', 'Marta Kowalczyk', 'marta.kowalczyk@greenleaf.example.org', 'Greenleaf Nursing School', 'We train 120 nursing students a year and would like to try the AI companion for exam preparation.', now() - interval '30 hours', now() - interval '30 hours', now() - interval '30 hours', 'form', '', null, null, null, null),
  ('d9000000-0000-4000-8000-003000000002', 'Tariq Rahman', 'tariq.rahman@example.com', '', 'Learning Python on my own; the code lab sounds useful.', now() - interval '3 hours', now() - interval '3 hours', now() - interval '3 hours', 'assistant',
   E'Visitor: Can I try the code lab before it opens?\nAssistant: The Academy is in a closed beta. I can pass your request to the team; they answer within 24 hours.\nVisitor: Yes, please.', null, null, null, null),
  ('d9000000-0000-4000-8000-003000000003', 'Emma Clarke', 'emma.clarke@brightpath.example.org', 'Brightpath Training', 'Onboarding courses for our clients.', now() - interval '36 days', now() - interval '36 days', now() - interval '36 days', 'form', '', 'invited', now() - interval '35 days', null, now() - interval '35 days'),
  ('d9000000-0000-4000-8000-003000000004', 'Victor Lang', 'victor.lang@example.com', 'Lang Consulting', 'Reselling courses to my clients.', now() - interval '10 days', now() - interval '10 days', now() - interval '10 days', 'form', '', 'declined', now() - interval '9 days', null, now() - interval '9 days')
on conflict do nothing;
insert into knowledge_protection_requests (id, tenant_id, responsibility, purpose_basis, contract_flow, readiness, requested_by, requested_at, decision, decided_by, decided_at, note) values
  ('da000000-0000-4000-8000-003000000001', 'd0000000-0000-4000-8000-003000000003',
   'Riverside Physiotherapy, a practice with 14 therapists. Responsible: Leah Morgan, practice manager; data protection officer: an external adviser.',
   'Training our therapists on treatment guidelines and anonymised case notes. Health data under GDPR Art. 9(2)(h); the case notes are anonymised before upload.',
   'Our data processing agreement with the platform is accepted. Documents come from our own SharePoint; nothing leaves the EU.',
   'Our own review model runs on a server in our practice network (Ollama); a therapist reviews every summary of a case note before it is used.',
   'd1000000-0000-4000-8000-003000000004', now() - interval '2 days', null, null, null, null),
  ('da000000-0000-4000-8000-003000000002', 'd0000000-0000-4000-8000-003000000004',
   'Alder & Moss, tax advisers, 9 people. Responsible: Clara Moss, partner.',
   'Internal training on client files to keep advice consistent. Legal basis: our contracts with clients and professional secrecy rules.',
   'Data processing agreement accepted on sign-up; the documents come from our document management system by upload.',
   'Review model on our own server, checked by the platform; one partner reviews what is derived from client files.',
   'd1000000-0000-4000-8000-003000000006', now() - interval '30 days', 'approved', 'robin.vale@example.org', now() - interval '28 days', 'Approved. Keep the review step for every client file.')
on conflict do nothing;
