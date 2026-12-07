-- deploy: expand (a new nullable column of the console's own; nothing reads it before this release; ADR 0021 addendum Z7)
alter table admin.staff add column time_zone text check (time_zone is null or length(time_zone) between 1 and 64);
