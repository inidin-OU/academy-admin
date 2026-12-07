insert into organisation_kinds (kind, creatable, sort) values
  ('business', true, 10), ('university', false, 20), ('nonprofit', false, 30), ('school', false, 40), ('kindergarten', false, 50)
on conflict do nothing;
insert into age_groups (key, min_age, max_age, minor, sort) values
  ('under_6', 0, 5, true, 10), ('6_9', 6, 9, true, 20), ('10_13', 10, 13, true, 30),
  ('14_15', 14, 15, true, 40), ('16_17', 16, 17, true, 50), ('18_plus', 18, null, false, 60)
on conflict do nothing;

insert into tenants (id, slug, name, created_at, kind, audience, knowledge_sources, knowledge_allowed, ai_for_learners)
values
  ('a0000000-0000-4000-8000-000000000001', 'harbour-logistics', 'Harbour Logistics', now() - interval '210 days', 'business', 'internal', true, true, true),
  ('a0000000-0000-4000-8000-000000000002', 'lakeside-languages', 'Lakeside Language School', now() - interval '120 days', 'business', 'external', true, true, true),
  ('a0000000-0000-4000-8000-000000000003', 'brightpath', 'Brightpath Training', now() - interval '35 days', 'business', 'external', false, false, false)
on conflict do nothing;

insert into accounts (id, email, name, created_at, email_verified_at, last_sign_in_at, tenant_id)
values
  ('b0000000-0000-4000-8000-000000000001', 'mara.lindqvist@harbour.example.org', 'Mara Lindqvist', now() - interval '210 days', now() - interval '210 days', now() - interval '2 hours', 'a0000000-0000-4000-8000-000000000001'),
  ('b0000000-0000-4000-8000-000000000002', 'tom.okafor@harbour.example.org', 'Tom Okafor', now() - interval '200 days', now() - interval '200 days', now() - interval '1 day', 'a0000000-0000-4000-8000-000000000001'),
  ('b0000000-0000-4000-8000-000000000003', 'jana.horvat@harbour.example.org', 'Jana Horvat', now() - interval '150 days', now() - interval '150 days', now() - interval '3 days', 'a0000000-0000-4000-8000-000000000001'),
  ('b0000000-0000-4000-8000-000000000004', 'lucas.ferreira@harbour.example.org', 'Lucas Ferreira', now() - interval '90 days', now() - interval '90 days', now() - interval '6 hours', 'a0000000-0000-4000-8000-000000000001'),
  ('b0000000-0000-4000-8000-000000000005', 'elena.rossi@lakeside.example.org', 'Elena Rossi', now() - interval '120 days', now() - interval '120 days', now() - interval '5 hours', 'a0000000-0000-4000-8000-000000000002'),
  ('b0000000-0000-4000-8000-000000000006', 'pieter.devries@lakeside.example.org', 'Pieter de Vries', now() - interval '100 days', now() - interval '100 days', now() - interval '2 days', 'a0000000-0000-4000-8000-000000000002'),
  ('b0000000-0000-4000-8000-000000000007', 'sofia.nowak@lakeside.example.org', 'Sofia Nowak', now() - interval '60 days', now() - interval '60 days', now() - interval '1 hour', 'a0000000-0000-4000-8000-000000000002'),
  ('b0000000-0000-4000-8000-000000000008', 'amir.haddad@brightpath.example.org', 'Amir Haddad', now() - interval '35 days', now() - interval '35 days', now() - interval '4 days', 'a0000000-0000-4000-8000-000000000003'),
  ('b0000000-0000-4000-8000-000000000009', 'nina.berg@brightpath.example.org', 'Nina Berg', now() - interval '30 days', now() - interval '30 days', now() - interval '8 hours', 'a0000000-0000-4000-8000-000000000003'),
  ('b0000000-0000-4000-8000-000000000010', 'kai.muller@example.com', 'Kai Müller', now() - interval '80 days', now() - interval '80 days', now() - interval '1 day', null),
  ('b0000000-0000-4000-8000-000000000011', 'ines.costa@example.com', 'Inês Costa', now() - interval '45 days', now() - interval '45 days', now() - interval '3 hours', null),
  ('b0000000-0000-4000-8000-000000000012', 'oliver.kim@example.com', 'Oliver Kim', now() - interval '12 days', now() - interval '12 days', now() - interval '20 minutes', null)
on conflict do nothing;

insert into users (id, tenant_id, email, name, first_name, last_name, roles, account_id, joined_at, created_at, last_sign_in_at, admin_since)
values
  ('c0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'mara.lindqvist@harbour.example.org', 'Mara Lindqvist', 'Mara', 'Lindqvist', '{global_admin,trainer}', 'b0000000-0000-4000-8000-000000000001', now() - interval '210 days', now() - interval '210 days', now() - interval '2 hours', now() - interval '210 days'),
  ('c0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'tom.okafor@harbour.example.org', 'Tom Okafor', 'Tom', 'Okafor', '{trainer}', 'b0000000-0000-4000-8000-000000000002', now() - interval '200 days', now() - interval '200 days', now() - interval '1 day', null),
  ('c0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'jana.horvat@harbour.example.org', 'Jana Horvat', 'Jana', 'Horvat', '{student}', 'b0000000-0000-4000-8000-000000000003', now() - interval '150 days', now() - interval '150 days', now() - interval '3 days', null),
  ('c0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', 'lucas.ferreira@harbour.example.org', 'Lucas Ferreira', 'Lucas', 'Ferreira', '{student}', 'b0000000-0000-4000-8000-000000000004', now() - interval '90 days', now() - interval '90 days', now() - interval '6 hours', null),
  ('c0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000002', 'elena.rossi@lakeside.example.org', 'Elena Rossi', 'Elena', 'Rossi', '{global_admin}', 'b0000000-0000-4000-8000-000000000005', now() - interval '120 days', now() - interval '120 days', now() - interval '5 hours', now() - interval '120 days'),
  ('c0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000002', 'pieter.devries@lakeside.example.org', 'Pieter de Vries', 'Pieter', 'de Vries', '{trainer}', 'b0000000-0000-4000-8000-000000000006', now() - interval '100 days', now() - interval '100 days', now() - interval '2 days', null),
  ('c0000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000002', 'sofia.nowak@lakeside.example.org', 'Sofia Nowak', 'Sofia', 'Nowak', '{student}', 'b0000000-0000-4000-8000-000000000007', now() - interval '60 days', now() - interval '60 days', now() - interval '1 hour', null),
  ('c0000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000003', 'amir.haddad@brightpath.example.org', 'Amir Haddad', 'Amir', 'Haddad', '{global_admin,trainer}', 'b0000000-0000-4000-8000-000000000008', now() - interval '35 days', now() - interval '35 days', now() - interval '4 days', now() - interval '35 days'),
  ('c0000000-0000-4000-8000-000000000009', 'a0000000-0000-4000-8000-000000000003', 'nina.berg@brightpath.example.org', 'Nina Berg', 'Nina', 'Berg', '{student}', 'b0000000-0000-4000-8000-000000000009', now() - interval '30 days', now() - interval '30 days', now() - interval '8 hours', null)
on conflict do nothing;
insert into platform_operator (id) values (true) on conflict (id) do nothing;
