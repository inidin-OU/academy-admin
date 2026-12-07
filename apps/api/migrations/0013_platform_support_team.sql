-- deploy: expand (new objects of the console's schema `platform`; the portal's ADR 0450)
create view platform.support_team as
  select s.id as staff_id, s.email, s.name from admin.staff s
  where s.disabled_at is null and s.roles && array['admin', 'support']::text[];
create table platform.ticket_assignments (
  ticket_id    uuid primary key,
  staff_id     uuid not null references admin.staff (id) on delete cascade,
  assigned_at  timestamptz not null default now()
);
