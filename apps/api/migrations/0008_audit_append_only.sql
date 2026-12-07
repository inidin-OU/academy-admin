-- deploy: expand (the console never changes or removes a log entry; ADR 0427 of the portal)
create or replace function admin.audit_append_only() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    if new.staff_id is null and old.staff_id is not null and new.id = old.id and new.at = old.at
       and new.action = old.action and new.detail = old.detail and new.ip is not distinct from old.ip then
      return new;
    end if;
  end if;
  raise exception 'the console''s log only grows: no entry is changed or removed' using errcode = '42501';
end $$;
drop trigger if exists audit_append_only on admin.audit;
create trigger audit_append_only before update or delete on admin.audit for each row execute function admin.audit_append_only();
drop trigger if exists audit_no_truncate on admin.audit;
create trigger audit_no_truncate before truncate on admin.audit for each statement execute function admin.audit_append_only();
drop index if exists admin.audit_about;
create index if not exists audit_detail_id on admin.audit ((detail->>'id'));
create index if not exists audit_detail_of on admin.audit ((detail->>'of'));
