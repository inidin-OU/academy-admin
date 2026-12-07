-- deploy: expand (two new nullable columns; nothing changes for the rows there)
do $$
begin
  if to_regclass('platform.platform_operator') is not null then
    alter table platform.platform_operator
      add column if not exists contact_email text
        check (length(contact_email) <= 200 and contact_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
      add column if not exists security_contact text
        check (length(security_contact) <= 300 and security_contact ~ '^(https://\S+|[^@\s]+@[^@\s]+\.[^@\s]+)$');
  end if;
end $$;
