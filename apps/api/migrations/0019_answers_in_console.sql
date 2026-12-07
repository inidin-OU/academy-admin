-- deploy: expand and contract (the console's ADR 0006, the portal's ADR 0460)

alter table platform.mail_settings
  add column answers_mode    text not null default 'off' check (answers_mode in ('off', 'imap', 'm365', 'maildir')),
  add column answers_address text check (answers_address ~ '^[a-z0-9._-]{1,64}@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'),
  add column imap_host       text check (imap_host ~ '^([a-z0-9.-]{1,253}|\[[0-9a-f:.]{2,45}\])$'),
  add column imap_port       integer check (imap_port between 1 and 65535),
  add column imap_user       text check (length(imap_user) <= 320 and imap_user !~ '[\r\n]'),
  add column imap_password   bytea,
  add column maildir_path    text check (length(maildir_path) <= 500 and maildir_path !~ '(^|[/\\])\.\.([/\\]|$)');
update platform.mail_settings set answers_address = 'support@' || reply_domain where reply_domain is not null and answers_address is null;
create table platform.mail_answers_state (
  id          boolean primary key default true check (id),
  checked_at  timestamptz,
  taken       bigint not null default 0,
  refused     bigint not null default 0,
  error       text check (length(error) <= 500)
);
insert into platform.mail_answers_state (id) values (true);
drop table if exists platform.mail_server_state;
