import type { Sql } from "./db.js";
import { operationPeriod } from "./time/operation.js";

/** A platform knowledge provider as the admin console reads it (the portal's ADR 0232). */
export type ProviderRow = {
  id: string;
  name: string;
  protocol: "rest" | "mcp";
  endpoint: string;
  authHeader: string | null;
  hasSecret: boolean;
  config: Record<string, unknown>;
  rights: string;
  duties: string[];
  cautions: string | null;
  termsUrl: string | null;
  contract: string | null;
  trust: string;
  languages: string[];
  enabled: boolean;
  costPerCall: string;
  monthlyEur: string | null;
  calls: number;
  spentEur: string;
  updatedAt: Date;
};
/**
 * The platform's knowledge providers with their calls and costs this month: the platform's month (the portal's
 * ADR 0535, stage 1), as the portal counts them.
 */
export const providerRows = (sql: Sql, id?: string, month = operationPeriod("month")) => sql<ProviderRow[]>`
  select p.id, p.name, p.protocol, p.endpoint, p.auth_header, p.secret is not null as has_secret, p.config, p.rights, p.duties, p.cautions,
    p.terms_url, p.contract, p.trust, p.languages, p.enabled, p.cost_per_call, p.monthly_eur, p.updated_at,
    coalesce(c.calls, 0)::int as calls, coalesce(c.spent, 0) as spent_eur
  from platform.knowledge_providers p
  left join lateral (select count(*) as calls, sum(cost_eur) as spent from platform.knowledge_provider_calls k where k.provider_id = p.id and k.at >= ${month.start} and k.at < ${month.next}) c on true
  where p.tenant_id is null and ${id ? sql`p.id = ${id}` : sql`true`}
  order by p.name`;
