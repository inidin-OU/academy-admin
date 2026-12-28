# The schema `platform`: the operator's tables

Decided in the portal's ADR 0449
(the rule: the console holds everything the operator needs, is installable
alone and is installed first; the portal goes on top), and, for wave 2a, in its ADR 0459.
This page is the console's side of both.

**The rule for what belongs here**: who makes the table's rows? The operator:
it is in `platform`, and the portal gets write rights only on what arises from using it (below).
Customers' actions make them (payments, the ledger, receipts, people, courses): the table stays in the
portal's schema.

## What is where

| Schema | Owner | What |
|---|---|---|
| `admin` | `academy_admin` | the team, sessions, passkeys, MCP tokens, the console's log, erasure instructions, the monitoring |
| `platform` | `academy_admin` | the operator's tables, below: the console writes them, the portal reads them |
| `public` | the portal's `academy_portal` | everything of the customers: organisations, people, courses, tickets, payments … |

The tables in `platform` (migration 0011 makes the first 20 on a new installation, 0012 to 0014 and 0017
the rest; `deploy/db/platform-move.sql` moves them from `public` on an older one):

- settings and operator data: `platform_settings`, `platform_operator`, `platform_providers`,
  `platform_content_credentials_settings` (`platform_mail_relay` went with migration 0015, ADR 0003);
- legal texts: `platform_legal_texts`, `legal_documents`, `legal_document_texts`;
- prices: `pricing_plans`, `pricing_costs`, `premium_settings` (the learners' Pro);
- the closed beta: `beta_codes`;
- maintenance: `maintenance_windows`, `maintenance_notices`, `maintenance_backups`, `portal_deploys`;
- decisions the portal carries out: `platform_jobs`;
- the platform's audit trail: `platform_audit_log`;
- the lab nodes' directory: `lab_nodes`, `lab_node_joins`;
- the platform's tickets (migration 0013, the portal's ADR 0450): `support_team`, a view of the team's
  administrators and support (staff id, email, name), whom the portal mails about platform tickets,
  and `ticket_assignments`, who of the team is on one;
- **wave 2a** (migration 0017, the portal's ADR 0459; 28 tables):
  - the payment providers' accounts, sealed: `platform_stripe` and `platform_stripe_state` (the last event
    the portal's webhook took), `platform_mollie`, `platform_mangopay`, `platform_adyen`, `platform_viva`;
    the marketplace's switch and defaults `platform_marketplace` and its tax rates `marketplace_tax_rates`;
  - `platform_deepl` and `platform_slack` (keys and the Slack app, sealed);
  - the mascot: `platform_mascot`, `platform_mascot_files`;
  - the proxies: `platform_proxies`, `platform_proxy_settings`, `platform_proxy_uses` (what each request used);
  - the retention plan `platform_retention_plan` and the days' runs `platform_retention_runs`;
  - the signer's self-test files `platform_content_credentials_samples`;
  - the learning app's catalogue: `companion_models` (with the console's trigger
    `platform.companion_models_changed()`, which queues a changed file for cleanup and moves the
    catalog's version), `companion_catalog_keys`, `companion_catalog_state`, `companion_policy_profiles`,
    `companion_model_cleanup`;
  - the commons: `commons_trust_list`, `commons_api_sources`; the search connections `search_connections` and
    their usage `search_usage`; the paid features' price list `course_features`;
- **wave 2b** (migration 0021, the portal's ADR 0463; four tables): the platform's vouchers `platform_vouchers` and their
  redemptions `platform_voucher_redemptions` (the console makes and revokes vouchers; the portal makes the Stripe coupon
  of a voucher when it is first used, enters a redemption and takes it back when the purchase fails, and checks the
  limit in its own code, in the transaction of the insert), the restore checks `restore_checks` (the evidence number
  REST-<year>-<n> comes from the console's trigger `platform.restore_checks_evidence()`; `deploy/restore-check.sh`
  writes the rows) and the malware scanner's alerts `server_alerts` (the portal's alarm, until the console decides on it);
- **wave 3** (migration 0022, the portal's ADR 0467; nine tables): the platform's AI and knowledge providers. Nine tables of the portal hold
  the platform's rows (`tenant_id` null) next to the organisations': `ai_connections`, `ai_models`, `ai_scope_settings`,
  `ai_task_routes`, `ai_task_efforts`, `ai_cost_estimates`, `knowledge_providers`, `knowledge_provider_calls` and
  `live_provider_approvals`. They cannot move whole (the organisations' rows are the customers'), so the console has a table of
  the same name for each in `platform` (the same columns; `tenant_id` stays, always null), the platform's rows are **copied** into
  them with the same ids by `install.sh --db-setup` (`deploy/db/platform-move.sql`, once the portal's migration 0503 noted
  `platform-schema-3`; rows counted before and after and compared column by column in one transaction, nothing of the portal's tables
  touched), and the console names them only as `platform.<table>` (an unqualified name would be the portal's: its search path puts
  `public` first). The portal reads the platform's AI from these tables and writes back only the factory's cost estimate of a block
  and the calls of a knowledge provider. The platform's old rows in the portal's tables went with the portal's migration 0508;
  the console has no right on the portal's tables of these names (`SPLIT` in `core-grants.ts`);
- **the services' state** (migration 0023, ADR 0008): `service_state`, what the portal's API reports of a service only it can see (the malware scanner: host, service, ok/off/down, since); the portal's writer role may insert and update exactly its own report. The console's alarms for the restore checks and the scanner read it and `restore_checks`/`server_alerts` and file the tickets; the switches `restoreAlarm` and `scannerAlarm` in `platform_settings` (`portal` or `console`, seeded `console`) say which side runs each;
- **the live relay's nodes** (migration 0024, ADR 0010; the portal's migration 0509 notes `relay-nodes-platform`): `relay_nodes`,
  the servers that hold a browser's live connection. Each node makes and reports its own row through `academy_platform_relay`
  (given to the nodes' login role `academy_relay`); only the console switches `enabled`. The sessions (`relay_sessions`) stay
  the portal's;
- **the RTC targets** (migration 0026, ADR 0010): `rtc_targets`, the LiveKit media servers, TURN servers and fixed TURN entries the
  portal's live sessions use, their secret sealed with the console's key; the portal reads them (once `platform_settings
  'rtcTargets'` is set) and writes back only its probe (`probe_*`);
- **the operator's addresses** (migration 0025): `platform_operator.contact_email` (the inbox for data
  requests) and `security_contact` (security.txt), columns of the operator's row;
- **the platform's sign-in apps** (migration 0027): `platform_oauth_apps`, the app at Google, Microsoft and GitHub per provider,
  the client secret sealed with the console's key; the portal reads them every minute (the switches stay `platform_settings 'oauth'`);
- the platform's mail (migration 0014, ADR 0002; 0015, ADR 0003): `mail_settings` (one SMTP server or
  Microsoft 365, its secrets sealed with `MAIL_SETTINGS_KEY`, the sender, the reply domain and answers
  by email), `mail_senders` (each application's last send, written only through its own function
  `mail_report_portal` / `mail_report_site`), and `mail_answers_state` (migration 0019, ADR 0006: the console's
  own receipt of answers by email; `mail_server_state` went with it).
- **total outages of the platform's AI chains** (migration 0041, the portal's ADR 0547): `ai_outages`, one row per
  minute, task and chain whose every model failed, with the models given up and their reasons as codes and how often;
  written only through the portal's function `ai_outage_report_portal` (security definer, checks what it gets, drops a
  wrong report), read under Logs → AI outages; the portal's retention sweep deletes rows past the AI records' months.
  `ai_outage_alarms` (migration 0042, ADR 0023): the alarm's bookkeeping, one row per chain (kind and task) with its
  ticket, the first minute counted, the count the ticket heard of and when it was last noted; only the console writes it.
- **the platform's errors and warnings** (migration 0054, ADR 0049, the portal's ADR 0667): `ops_events`, one row per kind
  (fingerprint over component, code, the top own stack frame and the message's template) with its count, first and
  last seen, state (new, known, resolved) and the last sample; `ops_event_samples` (the last 20 occurrences of a kind,
  redacted: request id, job, organisation id, server) and `ops_event_tenants` (the organisations a kind touched, with
  counts). Written only through `ops_event_report` (security definer, checks every entry, drops what doesn't fit), by
  the portal's API, workers and course factory (also its pages' and the learning app's reports, the portal's ADR 0669),
  by the console itself, and by the servers' shippers through the host port; the website through
  `ops_event_report_site` (migration 0056, ADR 0051: its reader role, only `site-web` and `site-server`); read under
  Logs → Errors and events. The portal's retention sweep calls `ops_events_sweep`: kinds not seen for
  90 days keep only their counts.
- **the platform's mail log** (migration 0055, ADR 0050, the portal's ADR 0668): `mail_log`, one row per message the
  portal, the console or the site tried to send: application, kind (template key), the recipient's domain (never the
  address), organisation id, way (`smtp`, `m365`, `none`), result (`sent`, `deferred`, `failed`), code, a short
  redacted error and the SHA-256 of the Message-ID. Written only through `mail_log_portal`, `mail_log_site` and
  `mail_log_console` (security definer, one per sender, checking every entry; a deferred or failed send also becomes an
  event of `ops_events`); read under Logs → Mail log. The portal's retention sweep calls `mail_log_sweep` (30 days).

The operator's settings that were the portal's environment (the portal no longer reads them) are rows of
`platform_settings`: `sourceAgent`, `organisationDefaults`, `labPolicy`, `publicCatalogOrg`, next to the earlier ones
(`courseFactory`, `knowledgeFiles`, `lmsGuestLimits`, the sign-in switches, `betaMode`, `rtcTargets` …). The console's
`settings-import-cli` took the portal's values over once ([configuration.md](configuration.md)).

Not here (they stay the portal's, the customers' actions make their rows): the ledger and receipts
(`platform_payments`, `accounting_archive`, `dsa_recipient_months`, `marketplace_term_changes`, the `marketplace_*`
tables), the purchases of paid features (`course_feature_orders`, `course_feature_grants`), and, as a
deliberate exception, the topic kits (`kit_*`) and the lab environments (`lab_environments` and
their builds): the operator makes their rows, but they have foreign keys to customers' tables and run through the
portal's job queue, so they stay in the portal's schema and the console writes them there with its core role's rights.
The same holds for the glossary `commons_terms`: the factory adds terms, the console's Glossary page edits them.
The sealed columns and their rekey: below.

Also not here: the website's beta applications (`site.beta_access_requests`), an organisation's or an
account's plan (`organisation_plans`, `platform_plans`), the lab's runtime (`lab_sessions`,
`lab_node_hours`, `lab_node_minutes`), tables with rows of both the platform and organisations
whose platform rows are not the operator's (`creative_settings`, `community_areas`, `lab_org_environment_settings`). The platform's rows of
`ai_*`, `knowledge_providers` and `live_provider_approvals` are in `platform` (wave 3, above), the organisations' stay in the portal's tables of the same names.

## Who may do what

`apps/api/sql/platform-grants.sql`, applied after every migration run (as the owner) and after a move
(as the database server's admin):

- **`academy_admin_core`**: what the console's code does with each table, generated with the rights on
  `public` (`pnpm --filter @academy-admin/api core-grants`; `test/database-rights.test.ts` fails when
  code and file part). The core role, not `academy_admin`, because the console's queries join these
  tables with the portal's.
- **`academy_platform_reader`**: the portal reads every table.
- **`academy_platform_writer`**: the portal's write-backs, column by column: a beta code's redemption,
  a job's status and result, a lab node's registration, join and heartbeat, a join's use, what a
  maintenance window mailed, its backups, the deploy gate, the signer's state, its own line of mail_senders,
  the mail server's state (`mail_server_state`),
  the portal's own settings entries, appending to the audit log;
  wave 2a: the last Stripe event (`platform_stripe_state`), the marketplace's terms when a scheduled change
  takes effect (`platform_marketplace`, its term columns only), the proxy and search usage (insert), the
  retention runs (insert, finish, clear), the signer's samples (replace), the models' fetch state
  (`companion_models`: state, bytes, times, error), the catalog's signing key (insert), and the swept
  files (delete from `companion_model_cleanup`); later: a voucher's redemption, the scanner's report (`service_state`),
  the RTC targets' probe (`probe_*`), an AI chain's total outage (only through `ai_outage_report_portal`; delete of
  old rows of `ai_outages` by the retention sweep), its errors (only through `ops_event_report`, and `ops_events_sweep`
  for the retention), its mail log (only through `mail_log_portal`, and `mail_log_sweep` for the retention); a relay node writes its own report through `academy_platform_relay`.
  Everything else of these tables the portal only reads:
  it saves no key, no account, no proxy, no price, no source.

No foreign keys between `platform` and `public`, and no trigger or function of the portal's on these
tables: `platform.platform_jobs_notify()` and `platform.lab_nodes_drop_dispatch_cert()` are the
console's.

## Finding the tables

No query names the schema, except those of the nine tables of wave 3, whose names the portal's tables share (`platform.ai_connections` and the others: an unqualified name would find the portal's first). The core role's search path is `pg_catalog, public, platform`, the
portal's `public, platform`: both find a table in `platform`, or in `public` on an installation before
the move.

## Without a portal

The console starts on a database without the portal (`portalState` in `apps/api/src/db.ts`) and sets
the platform up: settings and the beta mode (on from the start), mail, prices, legal texts, operator
data, providers, the team, beta codes, maintenance, the lab nodes' list, and since wave 2a the payment
providers' keys (a Stripe key), DeepL, the Slack app, the proxies and the mascot. An area that shows the
portal's data answers `503 portal_missing` ("the portal isn't installed yet"). `test/standalone.test.ts`
installs it so and goes through these areas.

## The sealed columns

What the console seals with its own key (`CONSOLE_KMS_KEY`: the payment providers' keys, DeepL, Slack, proxies, the signer's
secrets, the platform's messages ...) lies in the tables above and in a few of the portal's (`platform.ai_connections`,
`platform.knowledge_providers`, `platform_messages`). `apps/api/src/console-keys.ts` keeps the list
(`CONSOLE_COLUMNS`; `test/console-keys.test.ts` fails for a sealed column of the operator's tables that is neither in it nor
explained in `NOT_CONSOLE_SEALED`) and three commands, which find a table in either schema:

- `node dist/console-keys-cli.js check`: a dry run, run after every migration too. It writes nothing and prints counts per
  column: values that open with the console's key, values sealed with another key (the portal's master key, from before
  ADR 0442), values that carry the console's prefix but don't open (a wrong key: exit 1).
- `rekey --master-key-file <file>`: moves values sealed with the master key to the console's key (the data of an old server).
  `back --master-key-file <file>`: the other way, for a rollback to a release that doesn't know the console's key. The console
  never holds the master key: the file (base64, 32 bytes) is read for this one run. Neither removes a key; both are idempotent.
- The portal keeps its own `console-keys-cli` for the same job on its side (it has both keys) and the sellers' copy of
  tax numbers and IBANs, which touches customers' rows.

A message the portal seals (a person's answer in `platform_messages`) and one the console seals have the same layout
(`CK1` | iv | tag | ciphertext, AAD `console-secret`); both repositories' tests open the same fixed bytes.

## The move, and back

`deploy/db/platform-move.sql` moves the tables with `ALTER TABLE … SET SCHEMA platform`, in two waves,
each once the portal's migration for it has noted it on its table `schema_migrations` (0491: wave 1; 0496:
wave 2a). It counts the rows of every table before and after, in the same transaction, and stops on a
difference (nothing is moved then). It drops only the foreign keys between a moved table and a table of the
portal's (the ids stay as values; `course_feature_grants.feature` was one) and the portal's triggers on
them. To go back, the old portal version and, for each table, `ALTER TABLE platform.<table> SET SCHEMA
public`; the dropped keys and triggers are not put back (the portal's later migrations are expand-only, the
tables work without them). `test/platform-move.test.ts` fills the tables of an older installation, moves
them and compares rows, values, owners, rights and the trigger.

## Changing these tables

A new column or table here is a migration of the console's (`apps/api/migrations`), never of the
portal's. When the portal writes it back, the column goes into the writer's list in
`apps/api/sql/platform-grants.sql`.
