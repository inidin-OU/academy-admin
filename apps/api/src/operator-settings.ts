import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";

/*
 * The operator's settings that were the portal's environment before,
 * kept in platform_settings and read by the portal every minute (its operator/settings.ts). The
 * portal's values come over once with `settings-import-cli` (install.sh --portal-settings); a value
 * saved here is never overwritten by it. Operations writes, its readers read; every change goes to
 * the console's log.
 */

/**
 * The source agent of the topic kits (the portal's ADR 0228, 0231): what its verify jobs (sources
 * for a topic's statements) and its scout jobs (topics looked at on its own) may spend a month.
 * Switched off, it starts neither; the source register's upkeep goes on.
 */
export const SOURCE_AGENT_DEFAULTS = { enabled: true, verifyMonthlyEur: 5, scoutMonthlyEur: 5 };
const euros = z.number().min(0).max(1000);
export const SourceAgent = z.object({ enabled: z.boolean(), verifyMonthlyEur: euros, scoutMonthlyEur: euros });

/**
 * What an organisation gets unless it is given its own (the portal's ADR 0022; Organisations sets one
 * organisation's): AI tokens a day, AI requests per person and minute, knowledge documents held, MB of
 * their passages and files read a day.
 */
export const ORGANISATION_DEFAULTS = {
  aiDailyTokens: 2_000_000,
  aiUserRequestsPerMinute: 20,
  knowledgeDocuments: 5000,
  knowledgeStorageMb: 1024,
  knowledgeFileReadsPerDay: 500,
};
const whole = (max: number) => z.number().int().min(1).max(max);
export const OrganisationDefaults = z.object({
  aiDailyTokens: whole(1e9),
  aiUserRequestsPerMinute: whole(10_000),
  knowledgeDocuments: whole(10_000_000),
  knowledgeStorageMb: whole(10_000_000),
  knowledgeFileReadsPerDay: whole(10_000_000),
});

/**
 * Who may run code in the lab and how much (the portal's ADR 0215): free learners always, never, or
 * once a remote lab node of the shared pool is up and then only there (auto); runs a person may start
 * in 24 hours and have queued or running at once.
 */
export const LAB_POLICY_DEFAULTS = { externalLearners: "auto" as const, dailyRunsPerUser: 300, maxActivePerUser: 3 };
export const LabPolicy = z.object({
  externalLearners: z.enum(["true", "false", "auto"]),
  dailyRunsPerUser: whole(100_000),
  maxActivePerUser: whole(10_000),
});

/**
 * Which organisation's public courses the portal's start page and catalogue show (its former
 * PUBLIC_CATALOG_ORG), by its address name; none: every organisation's public courses.
 */
export const PUBLIC_CATALOG_DEFAULTS: { slug: string | null } = { slug: null };
export const PublicCatalog = z.object({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/, "an organisation's address name")
    .max(63)
    .nullable(),
});

/** Each setting: its route under /api/settings, its row, what it takes, its defaults and its log entry. */
export const OPERATOR_SETTINGS = [
  { path: "source-agent", key: "sourceAgent", schema: SourceAgent, defaults: SOURCE_AGENT_DEFAULTS },
  {
    path: "organisation-defaults",
    key: "organisationDefaults",
    schema: OrganisationDefaults,
    defaults: ORGANISATION_DEFAULTS,
  },
  { path: "lab-policy", key: "labPolicy", schema: LabPolicy, defaults: LAB_POLICY_DEFAULTS },
  { path: "public-catalog", key: "publicCatalogOrg", schema: PublicCatalog, defaults: PUBLIC_CATALOG_DEFAULTS },
] as const;

/** Why a sound value can't be saved, or null: the catalogue's organisation must exist. */
async function refusal(sql: Sql, key: string, value: Record<string, unknown>): Promise<string | null> {
  if (key !== "publicCatalogOrg" || value.slug === null) return null;
  const [org] = await sql`select 1 from tenants where slug = ${value.slug as string}`;
  return org ? null : "unknown_organisation";
}

/** A stored value made sound, field by field: the default where a field is missing or unsound. */
export function soundValue<T extends z.ZodObject>(schema: T, defaults: z.infer<T>, value: unknown): z.infer<T> {
  const stored = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = { ...defaults };
  for (const [k, field] of Object.entries(schema.shape)) {
    const parsed = (field as z.ZodType).safeParse(stored[k]);
    if (parsed.success) out[k] = parsed.data;
  }
  return out as z.infer<T>;
}

/** An organisation's AI tokens a day where it has none of its own: the console's setting, else its default. */
export async function defaultAiDailyTokens(sql: Sql): Promise<number> {
  const [row] = await sql<{ value: unknown }[]>`select value from platform_settings where key = 'organisationDefaults'`;
  const stored = OrganisationDefaults.shape.aiDailyTokens.safeParse(
    (row?.value as Record<string, unknown> | undefined)?.aiDailyTokens,
  );
  return stored.success ? stored.data : ORGANISATION_DEFAULTS.aiDailyTokens;
}

export function operatorSettingsRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const save = (key: string, value: unknown) => sql`
    insert into platform_settings (key, value, updated_by) values (${key}, ${sql.json(value as never)}, null)
    on conflict (key) do update set value = excluded.value, updated_by = null, updated_at = now()`;

  for (const { path, key, schema, defaults } of OPERATOR_SETTINGS) {
    const read = async () => {
      const [row] = await sql<{ value: unknown }[]>`select value from platform_settings where key = ${key}`;
      return soundValue(schema as z.ZodObject, defaults, row?.value);
    };
    app.get(`/api/settings/${path}`, { preHandler: guard("settings", "read") }, async () => ({
      setting: await read(),
      defaults,
    }));
    app.put(`/api/settings/${path}`, { preHandler: guard("settings", "write") }, async (req, reply) => {
      const setting = (schema as z.ZodObject).parse(req.body);
      const refused = await refusal(sql, key, setting);
      if (refused) return reply.code(400).send({ error: refused });
      await save(key, setting);
      await auth.audit(req.staff?.id ?? null, "operator_setting_changed", { setting: key, value: setting }, req.ip);
      return { setting, defaults };
    });
  }
}
