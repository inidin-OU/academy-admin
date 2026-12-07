-- deploy: expand (new objects of the console's schema `platform`; the console's ADR 0002, the portal's ADR 0452)
create table platform.mail_settings (
  id                   boolean primary key default true check (id),
  route                text not null check (route in ('relay', 'smtp', 'm365')),
  smtp_url             bytea,
  smtp_host            text check (length(smtp_host) <= 255),
  m365_tenant_id       text check (m365_tenant_id ~ '^[A-Za-z0-9.-]{1,253}$'),
  m365_client_id       text check (m365_client_id ~ '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$'),
  m365_client_secret   bytea,
  m365_sender          text check (length(m365_sender) <= 320 and m365_sender ~ '^[^\s@<>"]+@[^\s@<>"]+$'),
  from_address         text not null check (length(from_address) <= 320 and from_address ~ '^[^\s@<>"]+@[^\s@<>"]+$'),
  from_name            text not null default '' check (length(from_name) <= 120 and from_name !~ '[\r\n"<>]'),
  reply_domain         text check (length(reply_domain) <= 253 and reply_domain ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'),
  replies_by_email     boolean not null default false,
  inbound_authserv_id  text check (inbound_authserv_id ~ '^[a-z0-9.-]{1,253}$'),
  updated_by           uuid,
  updated_at           timestamptz not null default now(),
  constraint mail_settings_smtp check (route <> 'smtp' or smtp_url is not null),
  constraint mail_settings_m365 check (route <> 'm365' or (m365_tenant_id is not null and m365_client_id is not null and m365_client_secret is not null and m365_sender is not null)),
  constraint mail_settings_replies check (not replies_by_email or reply_domain is not null)
);
create table platform.mail_server_state (
  id                 boolean primary key default true check (id),
  seen_at            timestamptz,
  postfix            boolean not null default false,
  postfix_version    text check (length(postfix_version) <= 100),
  reply_domain       text check (length(reply_domain) <= 253),
  replies_by_email   boolean,
  lmtp_port          integer check (lmtp_port between 1 and 65535),
  applied_for        timestamptz,
  applied_at         timestamptz,
  apply_error        text check (length(apply_error) <= 1000),
  port25_open        boolean,
  port25_checked_at  timestamptz
);
insert into platform.mail_server_state (id) values (true);
