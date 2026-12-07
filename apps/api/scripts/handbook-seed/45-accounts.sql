insert into accounts (id, email, name, created_at, email_verified_at, last_sign_in_at, deletion_requested_at, tenant_id)
values
  ('b0000000-0000-4000-8000-000000000020', 'leon.schaefer@example.com', 'Leon Schäfer', now() - interval '2 hours', null, null, null, null),
  ('b0000000-0000-4000-8000-000000000021', 'amelie.dubois@example.com', 'Amélie Dubois', now() - interval '3 days', now() - interval '3 days', now() - interval '1 day', null, null),
  ('b0000000-0000-4000-8000-000000000022', 'marek.zielinski@example.com', 'Marek Zieliński', now() - interval '9 days', now() - interval '9 days', now() - interval '2 days', null, null),
  ('b0000000-0000-4000-8000-000000000023', 'hanna.virtanen@example.com', 'Hanna Virtanen', now() - interval '27 days', now() - interval '27 days', now() - interval '5 hours', null, null),
  ('b0000000-0000-4000-8000-000000000024', 'tomas.novak@example.com', 'Tomáš Novák', now() - interval '52 days', now() - interval '52 days', now() - interval '40 days', now() - interval '4 days', null),
  ('b0000000-0000-4000-8000-000000000025', 'sara.lindgren@example.com', 'Sara Lindgren', now() - interval '64 days', now() - interval '64 days', now() - interval '6 hours', null, null),
  ('b0000000-0000-4000-8000-000000000026', 'diego.martin@example.com', 'Diego Martín', now() - interval '95 days', now() - interval '95 days', now() - interval '12 days', null, null)
on conflict do nothing;

insert into platform_plans (account_id, until)
values ('b0000000-0000-4000-8000-000000000025', (now() + interval '45 days')::date)
on conflict do nothing;
