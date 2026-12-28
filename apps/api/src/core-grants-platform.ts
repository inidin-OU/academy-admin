// The console's own schema `platform` in the rights of its core role, apart from core-grants.ts for its size.

import type { Right } from "./core-grants.js";

/*
 * The console's own schema `platform` in the rights of its core role (core-grants.ts): which tables are
 * there, and the block apps/api/sql/platform-grants.sql carries for them. Apart from core-grants.ts for its
 * size; like it, left out of the scan of the console's code (its table names are no use of them).
 */

/**
 * The nine tables of the platform's AI and knowledge providers (the portal's ADR 0467): the platform's rows live in
 * `platform` (the console's own, made by migration 0022), the organisations' rows stay in the portal's table of the
 * same name. The console names them only as `platform.<table>` and has no right on the portal's tables of these
 * names (the block of deploy/database-role.sql leaves them out), so it cannot touch an organisation's AI by mistake.
 */
export const SPLIT = new Set([
  "ai_connections",
  "ai_models",
  "ai_scope_settings",
  "ai_task_efforts",
  "ai_task_routes",
  "ai_cost_estimates",
  "knowledge_providers",
  "knowledge_provider_calls",
  "live_provider_approvals",
]);

/**
 * The operator's tables in the console's own schema `platform` (the portal's ADR 0449). Until the move
 * (deploy/db/platform-move.sql) an installation still has them in `public`, so they keep their row in
 * the block of deploy/database-role.sql too; the console's rights on them in `platform` are
 * apps/api/sql/platform-grants.sql, from the same scan.
 */
export const PLATFORM = new Set([
  "pricing_plans",
  "pricing_costs",
  "premium_settings",
  "platform_settings",
  "platform_operator",
  "platform_legal_texts",
  "legal_documents",
  "legal_document_texts",
  "platform_providers",
  "platform_content_credentials_settings",
  "beta_codes",
  "maintenance_windows",
  "maintenance_notices",
  "maintenance_backups",
  "portal_deploys",
  "platform_jobs",
  "platform_audit_log",
  "lab_nodes",
  "lab_node_joins",
  // Lab images as descriptions, built on the nodes (the console's migration 0032, the portal's ADR 0493).
  "lab_image_templates",
  "lab_images",
  "lab_image_versions",
  "lab_node_images",
  // The older versions a node keeps for running courses (the console's migration 0038, ADR 0014): shown, and a
  // failed one's row dropped to build it again (ADR 0020).
  "lab_node_image_holds",
  // The environments' catalogue (migration 0033, the portal's ADR 0493 K4c).
  "lab_env_catalog",
  "lab_env_catalog_templates",
  // The live relay's nodes (the console's ADR 0010): the operator switches them; each node reports into its own row.
  "relay_nodes",
  // The RTC targets the portal's live sessions use (ADR 0010, part 2): the console's own from the start.
  "rtc_targets",
  // Wave 2a (the portal's ADR 0459): the payment providers' accounts, DeepL, Slack, the mascot, the proxies,
  // the retention plan and its runs, the signer's samples, the learning app's models, the commons' lists,
  // the search connections and their usage, the paid features' prices.
  "platform_stripe",
  "platform_stripe_state",
  "platform_mollie",
  "platform_mangopay",
  "platform_adyen",
  "platform_viva",
  "platform_marketplace",
  "marketplace_tax_rates",
  "platform_deepl",
  "platform_slack",
  "platform_mascot",
  "platform_mascot_files",
  "platform_proxies",
  "platform_proxy_settings",
  "platform_proxy_uses",
  "platform_retention_plan",
  "platform_retention_runs",
  "platform_content_credentials_samples",
  "companion_models",
  "companion_catalog_keys",
  "companion_catalog_state",
  "companion_policy_profiles",
  "companion_model_cleanup",
  "commons_trust_list",
  "commons_api_sources",
  "search_connections",
  "course_features",
  "search_usage",
  // Wave 2b (the portal's ADR 0463): the vouchers and their redemptions, the restore checks, the scanner's alerts.
  "platform_vouchers",
  "platform_voucher_redemptions",
  "restore_checks",
  "server_alerts",
  // What the portal's API reports of the malware scanner (the console's migration 0023, ADR 0008).
  "service_state",
  // The platform's sign-in apps (the console's migration 0027).
  "platform_oauth_apps",
  // Who of the team is on a platform ticket (the portal's ADR 0450): the console's own from the start.
  "ticket_assignments",
  // The platform's mail (the console's ADR 0002): the console's own from the start.
  "mail_settings",
  // Each application's last send (the console's ADR 0003).
  "mail_senders",
  // What is installed where (the console's migration 0036, ADR 0012).
  "server_inventory",
  "lab_image_packages",
  // A lab image's security builds and their checks (the console's migration 0046, ADR 0028): the console's, the
  // portal adds an organisation's own.
  "lab_security_builds",
  // The ticket system (the console's ADR 0004): moved from the portal by deploy/db/platform-move.sql.
  "support_tickets",
  "support_ticket_messages",
  "support_ticket_events",
  "support_ticket_files",
  "support_ticket_mail_tokens",
  "support_canned_replies",
  "ticket_mail_outbox",
  // What the last round of answers by email found (the console's ADR 0006).
  "mail_answers_state",
  // Total outages of the platform's AI chains (migration 0041, the portal's ADR 0547): the portal reports, the console reads.
  "ai_outages",
  // Their alarm's bookkeeping, one row per chain with its ticket (migration 0042, ADR 0023): the console's alone.
  "ai_outage_alarms",
  // Wave 3 (the portal's ADR 0467): the platform's AI and knowledge providers, the console's own from the start
  // (the platform's rows of the portal's tables of these names are copied here by deploy/db/platform-move.sql).
  ...SPLIT,
]);

/**
 * Tables in `platform` where the console's code changes only these columns: its UPDATE there is
 * granted on them alone (platformBlock), the rest of a row is the portal's to write back.
 */
export const PLATFORM_UPDATE_COLUMNS: Record<string, string[]> = {
  // Lab images (the portal's ADR 0493): the console archives an image, chooses a node's version and asks
  // for a rebuild; the build and the version a node runs are the portal's.
  lab_images: ["archived_at"],
  lab_node_images: ["wanted_version", "assigned_by", "assigned_at", "rebuild_requested_at"],
};

export const PLATFORM_BEGIN = "-- platform-grants: begin";
export const PLATFORM_END = "-- platform-grants: end";

/** The block apps/api/sql/platform-grants.sql carries: the core role's rights on the tables in `platform`. */
export function platformBlock(rows: { table: string; rights: Right[] }[]): string {
  const mine = rows.filter((r) => PLATFORM.has(r.table));
  const values = mine
    .map((r) => {
      const rights = PLATFORM_UPDATE_COLUMNS[r.table] ? r.rights.filter((x) => x !== "update") : r.rights;
      return `    ('${r.table}', '${rights.join(",")}')`;
    })
    .join(",\n");
  const columns = mine
    .flatMap((r) => {
      const cols = PLATFORM_UPDATE_COLUMNS[r.table];
      return cols && r.rights.includes("update")
        ? [`    ('${r.table}', array[${cols.map((c) => `'${c}'`).join(", ")}])`]
        : [];
    })
    .join(",\n");
  // Where the console changes only some columns (PLATFORM_UPDATE_COLUMNS): UPDATE on those alone.
  const columnLoop = columns
    ? `
  for g in select * from (values
${columns}
  ) as v(t, cols) loop
    continue when to_regclass('platform.' || g.t) is null;
    execute format('grant update (%s) on platform.%I to %I', (select string_agg(quote_ident(x), ', ') from unnest(g.cols) x), g.t, '{{core_role}}');
  end loop;`
    : "";
  return `${PLATFORM_BEGIN} (made by \`pnpm --filter @academy-admin/api core-grants\` from the console's code,
-- apps/api/src/core-grants.ts; test/database-rights.test.ts fails when the two part).
do $$
declare g record;
begin
  for g in select * from (values
${values}
  ) as v(t, rights) loop
    continue when to_regclass('platform.' || g.t) is null;
    execute format('revoke all on platform.%I from %I', g.t, '{{core_role}}');
    execute format('grant %s on platform.%I to %I', replace(g.rights, ',', ', '), g.t, '{{core_role}}');
  end loop;${columnLoop}
end $$;
${PLATFORM_END}`;
}
