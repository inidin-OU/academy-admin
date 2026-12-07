alter table admin.staff drop constraint if exists staff_roles_check;
alter table admin.staff add constraint staff_roles_check
  check (roles <@ array['admin', 'operations', 'support', 'content', 'accounting', 'auditor', 'reviewer', 'ai']);

update admin.staff set roles = roles || array['ai'] where 'operations' = any(roles) and not ('ai' = any(roles));
create index audit_staff_at on admin.audit (staff_id, at desc);
create index audit_about on admin.audit ((detail->>'id')) where detail ? 'id';
