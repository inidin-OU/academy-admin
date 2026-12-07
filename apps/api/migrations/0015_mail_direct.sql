-- deploy: expand and contract (the console's ADR 0003, the portal's ADR 0455)

alter table platform.mail_settings
  add column smtp_port     integer check (smtp_port between 1 and 65535),
  add column smtp_tls      text check (smtp_tls in ('implicit', 'starttls', 'none')),
  add column smtp_user     text check (length(smtp_user) <= 320 and smtp_user !~ '[\r\n]'),
  add column smtp_password bytea;
do $$
begin
  if to_regclass('platform.platform_mail_relay') is not null then
    update platform.mail_settings s
       set route = 'smtp', smtp_host = r.host, smtp_port = r.port, smtp_tls = case when r.port = 465 then 'implicit' else 'starttls' end,
           smtp_user = nullif(r.username, ''), smtp_password = nullif(r.password, ''::bytea), smtp_url = null
      from platform.platform_mail_relay r
     where s.route = 'relay' and r.host <> '';
  end if;
end $$;
update platform.mail_settings
   set route = case when m365_tenant_id is not null and m365_client_id is not null and m365_client_secret is not null and m365_sender is not null then 'm365' else 'smtp' end
 where route = 'relay';
alter table platform.mail_settings drop constraint mail_settings_route_check;
alter table platform.mail_settings add constraint mail_settings_route_check check (route in ('smtp', 'm365'));
alter table platform.mail_settings drop constraint mail_settings_smtp;
drop table if exists platform.platform_mail_relay;
create table platform.mail_senders (
  app            text primary key check (app in ('console', 'portal', 'site')),
  route          text check (route in ('smtp', 'm365')),
  last_ok_at     timestamptz,
  last_error     text check (length(last_error) <= 500),
  last_error_at  timestamptz,
  reported_at    timestamptz
);
insert into platform.mail_senders (app) values ('console'), ('portal'), ('site');
create or replace function platform.mail_report(p_app text, p_route text, p_ok boolean, p_error text) returns void
  language sql security definer set search_path = pg_catalog, platform as $$
  update platform.mail_senders
     set route = case when p_route in ('smtp', 'm365') then p_route else route end,
         last_ok_at = case when p_ok then now() else last_ok_at end,
         last_error = case when p_ok then last_error else left(regexp_replace(coalesce(p_error, 'failed'), '[\r\n]+', ' ', 'g'), 500) end,
         last_error_at = case when p_ok then last_error_at else now() end,
         reported_at = now()
   where app = p_app;
$$;
create or replace function platform.mail_report_portal(p_route text, p_ok boolean, p_error text) returns void
  language sql security definer set search_path = pg_catalog, platform as $$ select platform.mail_report('portal', p_route, p_ok, p_error) $$;
create or replace function platform.mail_report_site(p_route text, p_ok boolean, p_error text) returns void
  language sql security definer set search_path = pg_catalog, platform as $$ select platform.mail_report('site', p_route, p_ok, p_error) $$;
revoke all on function platform.mail_report(text, text, boolean, text) from public;
revoke all on function platform.mail_report_portal(text, boolean, text) from public;
revoke all on function platform.mail_report_site(text, boolean, text) from public;
