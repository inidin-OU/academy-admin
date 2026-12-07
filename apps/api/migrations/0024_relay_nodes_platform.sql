-- deploy: expand (the live relay's nodes in the console's schema `platform`; the console's ADR 0010, the portal's ADR 0477)
do $$ begin
  if not exists (select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'relay_nodes') and to_regclass('platform.relay_nodes') is null then
    execute $ddl$CREATE TABLE platform.relay_nodes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    region text NOT NULL,
    public_url text NOT NULL,
    capacity integer NOT NULL,
    public_key text NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    version text,
    active_sessions integer DEFAULT 0 NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT relay_nodes_active_sessions_check CHECK ((active_sessions >= 0)),
    CONSTRAINT relay_nodes_capacity_check CHECK (((capacity >= 1) AND (capacity <= 10000))),
    CONSTRAINT relay_nodes_name_check CHECK ((name ~ '^[a-z0-9][a-z0-9-]{0,39}$'::text)),
    CONSTRAINT relay_nodes_public_key_check CHECK (((length(public_key) >= 40) AND (length(public_key) <= 200))),
    CONSTRAINT relay_nodes_public_url_check CHECK ((public_url ~ '^wss?://[^/?#]+$'::text)),
    CONSTRAINT relay_nodes_region_check CHECK ((region ~ '^[a-z0-9-]{1,40}$'::text)),
    CONSTRAINT relay_nodes_version_check CHECK ((length(version) <= 40))
)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.relay_nodes
    ADD CONSTRAINT relay_nodes_name_key UNIQUE (name)$ddl$;
    execute $ddl$ALTER TABLE ONLY platform.relay_nodes
    ADD CONSTRAINT relay_nodes_pkey PRIMARY KEY (id)$ddl$;
  end if;
end $$;
