import type { Sql } from "./db.js";
import { Operator } from "./operator.js";
import { importAsr } from "./settings-import-asr.js";
import { saveSignInApp, SaveSignInApp, type OAuthProvider } from "./sign-in-apps.js";
import {
  LAB_POLICY_DEFAULTS,
  LabPolicy,
  ORGANISATION_DEFAULTS,
  OrganisationDefaults,
  PublicCatalog,
  SOURCE_AGENT_DEFAULTS,
  SourceAgent,
} from "./operator-settings.js";

/*
 * The operator's settings from the portal's settings file into the database, once:
 * what the portal read from its environment before the console kept it.
 * Every row is written with `on conflict do nothing`, so a value saved in the console wins and a
 * second run changes nothing. A variable the portal's file doesn't set imports nothing: the
 * console's default is the portal's default.
 */

/** One setting the portal's environment held: the variables it is made of and how they become its row. */
interface Importer {
  /** What it is, for the CLI's report. */
  name: string;
  variables: readonly string[];
  /**
   * Writes the setting when the file sets any of its variables; true when a row was written, false
   * when the console has it already, "unset" when the variables say there is nothing to take over.
   */
  run(sql: Sql, env: Readonly<Record<string, string>>, ctx: ImportContext): Promise<boolean | "unset">;
}

/** What an importer may need besides the file, and where it says what the team should know. */
export interface ImportContext {
  /** The console's key (CONSOLE_KMS_KEY), to seal a secret with. */
  consoleKey: Buffer | null;
  note(text: string): void;
}

/** A number the portal's environment gave, or the default when it is unset or not a number. */
const num = (v: string | undefined, fallback: number) =>
  v !== undefined && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : fallback;

/** One platform_settings row, unless the console has one already. */
async function insertSetting(sql: Sql, key: string, value: unknown): Promise<boolean> {
  const rows = await sql`
    insert into platform_settings (key, value, updated_by) values (${key}, ${sql.json(value as never)}, null)
    on conflict (key) do nothing returning key`;
  return rows.length > 0;
}

/** One column of the operator's row, unless the console has set it: true when it was empty and is set now. */
async function fillOperator(sql: Sql, column: string, value: string): Promise<boolean> {
  return sql.begin(async (tx) => {
    await tx`insert into platform_operator (id) values (true) on conflict (id) do nothing`;
    const rows = await tx`
      update platform_operator set ${tx(column)} = ${value}, updated_by = null, updated_at = now()
      where id and ${tx(column)} is null returning id`;
    return rows.length > 0;
  });
}

/** A column of the operator's row from one variable, checked as the console's Operator page checks it. */
const operatorColumn = (
  name: string,
  variable: string,
  column: string,
  field: keyof typeof Operator.shape,
): Importer => ({
  name,
  variables: [variable],
  run: async (sql, env) => {
    const value = Operator.shape[field].parse(env[variable]);
    if (typeof value !== "string") throw new Error(`${variable}: not a value the console takes`);
    return fillOperator(sql, column, value);
  },
});

/** A sign-in app of the platform from the portal's OAUTH_<PROVIDER>_*: only with both its id and secret, as the portal took it. */
const signInApp = (provider: OAuthProvider, label: string): Importer => {
  const v = `OAUTH_${provider.toUpperCase()}`;
  return {
    name: `the platform's ${label} sign-in app (Settings → Sign-up and sign-in)`,
    variables: [`${v}_CLIENT_ID`, `${v}_CLIENT_SECRET`, ...(provider === "microsoft" ? [`${v}_TENANT`] : [])],
    async run(sql, env, ctx) {
      const clientId = env[`${v}_CLIENT_ID`];
      const clientSecret = env[`${v}_CLIENT_SECRET`];
      if (!clientId || !clientSecret) return "unset";
      if (!ctx.consoleKey) throw new Error("the console has no CONSOLE_KMS_KEY to seal the secret with");
      const app = SaveSignInApp.parse({ clientId, clientSecret, tenant: env[`${v}_TENANT`] || undefined });
      return saveSignInApp(sql, ctx.consoleKey, provider, app, "if-missing");
    },
  };
};

const IMPORTERS: readonly Importer[] = [
  {
    name: "the source agent's monthly budgets (Settings → Course factory)",
    variables: ["KIT_VERIFY_MONTHLY_EUR", "KIT_SCOUT_MONTHLY_EUR"],
    async run(sql, env) {
      const value = SourceAgent.parse({
        enabled: true,
        verifyMonthlyEur: num(env.KIT_VERIFY_MONTHLY_EUR, SOURCE_AGENT_DEFAULTS.verifyMonthlyEur),
        scoutMonthlyEur: num(env.KIT_SCOUT_MONTHLY_EUR, SOURCE_AGENT_DEFAULTS.scoutMonthlyEur),
      });
      return insertSetting(sql, "sourceAgent", value);
    },
  },
  {
    name: "the organisations' default limits (Settings → Defaults)",
    variables: [
      "AI_DAILY_TOKEN_BUDGET",
      "AI_USER_RPM",
      "KNOWLEDGE_DEFAULT_MAX_DOCUMENTS",
      "KNOWLEDGE_DEFAULT_MAX_STORAGE_MB",
      "KNOWLEDGE_DEFAULT_MAX_FILE_READS",
    ],
    async run(sql, env) {
      const d = ORGANISATION_DEFAULTS;
      const value = OrganisationDefaults.parse({
        aiDailyTokens: num(env.AI_DAILY_TOKEN_BUDGET, d.aiDailyTokens),
        aiUserRequestsPerMinute: num(env.AI_USER_RPM, d.aiUserRequestsPerMinute),
        knowledgeDocuments: num(env.KNOWLEDGE_DEFAULT_MAX_DOCUMENTS, d.knowledgeDocuments),
        knowledgeStorageMb: num(env.KNOWLEDGE_DEFAULT_MAX_STORAGE_MB, d.knowledgeStorageMb),
        knowledgeFileReadsPerDay: num(env.KNOWLEDGE_DEFAULT_MAX_FILE_READS, d.knowledgeFileReadsPerDay),
      });
      return insertSetting(sql, "organisationDefaults", value);
    },
  },
  {
    name: "the lab policy (Settings → Defaults)",
    variables: ["LAB_EXTERNAL_LEARNERS", "LAB_DAILY_RUNS_PER_USER", "LAB_MAX_ACTIVE_PER_USER"],
    async run(sql, env) {
      const d = LAB_POLICY_DEFAULTS;
      const value = LabPolicy.parse({
        externalLearners: env.LAB_EXTERNAL_LEARNERS || d.externalLearners,
        dailyRunsPerUser: num(env.LAB_DAILY_RUNS_PER_USER, d.dailyRunsPerUser),
        maxActivePerUser: num(env.LAB_MAX_ACTIVE_PER_USER, d.maxActivePerUser),
      });
      return insertSetting(sql, "labPolicy", value);
    },
  },
  operatorColumn("the inbox for data requests (Operator)", "CONTACT_EMAIL", "contact_email", "contactEmail"),
  operatorColumn("the security contact (Operator)", "SECURITY_CONTACT", "security_contact", "securityContact"),
  operatorColumn("the source code's address (Operator)", "SOURCE_CODE_URL", "source_code_url", "sourceCodeUrl"),
  {
    name: "the speech recognition server (AI: a platform provider for speech recognition)",
    variables: ["ASR_PROVIDER", "ASR_URL", "ASR_API_KEY", "ASR_MODEL"],
    async run(sql, env, ctx) {
      const { result, platformAiOff } = await importAsr(sql, env, ctx.consoleKey);
      if (result !== "unset" && platformAiOff)
        ctx.note(
          "the platform's AI is switched off (AI → Platform): the portal transcribes with the platform's speech recognition only while it is on",
        );
      return result === "unset" ? "unset" : result === "imported";
    },
  },
  signInApp("google", "Google"),
  signInApp("microsoft", "Microsoft"),
  signInApp("github", "GitHub"),
  {
    name: "the public catalogue's organisation (Settings → Defaults)",
    variables: ["PUBLIC_CATALOG_ORG"],
    async run(sql, env) {
      return insertSetting(sql, "publicCatalogOrg", PublicCatalog.parse({ slug: env.PUBLIC_CATALOG_ORG }));
    },
  },
];

/** Every variable an importer reads: the only lines of the portal's file that are looked at. */
export const IMPORTED_VARIABLES = IMPORTERS.flatMap((i) => i.variables);

/** The portal's settings file's lines `KEY=value` of these variables (quotes taken off; the last one counts). */
export function parseImportedVariables(
  text: string,
  names: readonly string[] = IMPORTED_VARIABLES,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const [, key, raw] = /^\s*([A-Z0-9_]+)=(.*)$/.exec(line) ?? [];
    if (key === undefined || raw === undefined || !names.includes(key)) continue;
    out[key] = raw.trim().replace(/^"(.*)"$|^'(.*)'$/, "$1$2");
  }
  return out;
}

export interface ImportResult {
  /** The settings written now. */
  imported: string[];
  /** The settings the console had already (left as they are). */
  kept: string[];
  /** The settings whose variables the portal's file doesn't set, or whose value is unsound there. */
  unset: string[];
  failed: { name: string; error: string }[];
  /** What the team should know about what was imported. */
  notes: string[];
}

/** Runs every importer whose variables the file sets; an unsound value fails that one alone. */
export async function importPortalSettings(
  sql: Sql,
  env: Readonly<Record<string, string>>,
  consoleKey: Buffer | null = null,
): Promise<ImportResult> {
  const result: ImportResult = { imported: [], kept: [], unset: [], failed: [], notes: [] };
  const ctx: ImportContext = { consoleKey, note: (text) => result.notes.push(text) };
  for (const importer of IMPORTERS) {
    if (!importer.variables.some((v) => env[v] !== undefined && env[v] !== "")) {
      result.unset.push(importer.name);
      continue;
    }
    try {
      const done = await importer.run(sql, env, ctx);
      (done === "unset" ? result.unset : done ? result.imported : result.kept).push(importer.name);
    } catch (err) {
      result.failed.push({ name: importer.name, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return result;
}
