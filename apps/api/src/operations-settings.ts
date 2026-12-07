/**
 * The platform's settings as the portal reads them: its switches and limits, the LTI tool's signing key, the files
 * of knowledge sources and the course factory's workers. Registered by operationsRoutes (operations.ts).
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Auth } from "./auth.js";
import type { Sql } from "./db.js";
import { guard } from "./guard.js";
import { answer, ask, wait, WAIT_MS } from "./platform-jobs.js";

const SETTINGS = [
  "signupOrganisations",
  "signupStudents",
  "betaMode",
  "magicLink",
  "passkeys",
  "twoFactorForAdmins",
  "orgSignIn",
  "minorAssessment",
] as const;
/**
 * What one visit of a guest from another learning platform (cmi5, LTI) may use (the portal's ADR 0429,
 * point 7): the portal reads `lmsGuestLimits` live, and without a row these defaults.
 */
export const LMS_GUEST_DEFAULTS = { aiRequests: 50, voiceMinutes: 15 } as const;
const LmsGuestLimits = z.object({ aiRequests: z.int().min(0).max(10_000), voiceMinutes: z.int().min(0).max(10_000) });
/**
 * How many kit topics and versions AI agents may create per organisation in 24 hours (the portal's
 * ADR 0530, "no runaway loop"): the portal reads `agentKitLimits` live, and without a row these
 * defaults. The range is the portal's own (0 to 100,000; 0 stops agents creating them).
 */
export const AGENT_KIT_DEFAULTS = { topicsPerDay: 20, versionsPerDay: 300 } as const;
const AgentKitLimits = z.object({
  topicsPerDay: z.int().min(0).max(100_000),
  versionsPerDay: z.int().min(0).max(100_000),
});

/** The platform's switches and limits a change may set; a change names only those it sets. */
export const Settings = z
  .object({
    ...(Object.fromEntries(SETTINGS.map((k) => [k, z.boolean()])) as Record<(typeof SETTINGS)[number], z.ZodBoolean>),
    oauth: z.object({ google: z.boolean(), microsoft: z.boolean(), github: z.boolean() }).partial(),
    lmsGuestLimits: LmsGuestLimits.partial(),
    agentKitLimits: AgentKitLimits.partial(),
  })
  .partial();

/** The settings kept as one row of several values: a change merges into what is stored. */
const MERGED = new Set(["oauth", "lmsGuestLimits", "agentKitLimits"]);
const LIMIT_GROUPS = ["lmsGuestLimits", "agentKitLimits"] as const;

/** A group of numbers as stored, each within its range, else its default. */
function numbersOf<K extends string>(
  stored: unknown,
  shape: Record<K, z.ZodType<number>>,
  defaults: Readonly<Record<K, number>>,
): Record<K, number> {
  const v = (stored ?? {}) as Record<string, unknown>;
  const keys = Object.keys(defaults) as K[];
  return Object.fromEntries(
    keys.map((k) => {
      const n = shape[k].safeParse(v[k]);
      return [k, n.success ? n.data : defaults[k]];
    }),
  ) as Record<K, number>;
}

/** The limit groups a change touches, as they are after it (for the audit log). */
function limitsChanged(before: Record<(typeof LIMIT_GROUPS)[number], object>, changes: z.infer<typeof Settings>) {
  return Object.fromEntries(LIMIT_GROUPS.filter((k) => changes[k]).map((k) => [k, { ...before[k], ...changes[k] }]));
}

/**
 * What files of knowledge sources may be (portal ADR 0393): the portal reads `knowledgeFiles` live
 * and falls back on these defaults for anything missing; its server's KNOWLEDGE_MAX_FILE_MB stays the
 * ceiling for the file size. The ranges are the portal's own.
 */
export const KNOWLEDGE_FILE_DEFAULTS = {
  maxFileMb: 50,
  maxUnpackedMb: 500,
  maxEntries: 10_000,
  maxImageMegapixels: 40,
  maxPictures: 20,
  maxMediaMinutes: 120,
  maxBatchFiles: 200,
  maxBatchMb: 1000,
  // Large files and tables (portal ADR 0473, 0474, 0475).
  maxTextMb: 10_240,
  maxOfficeMb: 2048,
  maxPdfMb: 2048,
  maxPdfPages: 5000,
  largeFileMb: 100,
  maxUnpackedTableMb: 8192,
  vectorRowsPerSheet: 20_000,
  maxRowsPerSheet: 5_000_000,
  scanBlockMb: 64,
};
/** The limits of knowledge sources' files, each within the portal's own range. */
export const KnowledgeFiles = z.object({
  maxFileMb: z.number().int().min(1).max(500),
  maxUnpackedMb: z.number().int().min(1).max(5000),
  maxEntries: z.number().int().min(10).max(100_000),
  maxImageMegapixels: z.number().int().min(1).max(500),
  maxPictures: z.number().int().min(0).max(200),
  maxMediaMinutes: z.number().int().min(1).max(600),
  // One upload in the browser, a folder or many files at once (portal ADR 0400).
  maxBatchFiles: z.number().int().min(1).max(5000),
  maxBatchMb: z.number().int().min(1).max(50_000),
  // Text and CSV, Office files and spreadsheets, PDFs: each type's largest file (portal ADR 0475).
  maxTextMb: z.number().int().min(1).max(102_400),
  maxOfficeMb: z.number().int().min(1).max(10_240),
  maxPdfMb: z.number().int().min(1).max(10_240),
  // A PDF's pages read at most, and the size from which a file goes to the reader for large files (ADR 0474).
  maxPdfPages: z.number().int().min(1).max(100_000),
  largeFileMb: z.number().int().min(1).max(10_240),
  // Spreadsheets: what they may unpack to, rows above which they are found by full text only, rows kept (ADR 0473).
  maxUnpackedTableMb: z.number().int().min(1).max(100_000),
  vectorRowsPerSheet: z.number().int().min(0).max(100_000_000),
  maxRowsPerSheet: z.number().int().min(1000).max(100_000_000),
  // Files past the scanner's own limit are scanned in blocks of this size (ADR 0475).
  scanBlockMb: z.number().int().min(1).max(1024),
});

/**
 * How many jobs of the course factory run at once (portal ADR 0397): the portal reads
 * `courseFactory` live and never runs more than its node's ceiling (COMMONS_WORKERS).
 */
export const COURSE_FACTORY_DEFAULTS = { workers: 2, consensus: { voters: 2, agree: 2, search: true } };
/**
 * How a statement without a usable source is proven (portal ADR 0420): how many providers of
 * "third review" are asked (never the author's), how many must agree, and whether a short web
 * search must not contradict them.
 */
const Consensus = z
  .object({ voters: z.number().int().min(1).max(4), agree: z.number().int().min(1).max(4), search: z.boolean() })
  .refine((c) => c.agree <= c.voters, { message: "agree: at most as many as are asked", path: ["agree"] });
/** A change of the workers alone keeps the consensus as stored: it is optional here. */
export const CourseFactory = z.object({ workers: z.number().int().min(1).max(4), consensus: Consensus.optional() });

/** Renewing the LTI tool's key: the confirmation the dialog sends. */
export const RotateLtiToolKey = z.object({ confirm: z.literal(true) }).strict();

/** Stores one setting: a new row, or the new value in place of the stored one. */
const settingWriter = (sql: Sql) => (key: string, value: unknown) =>
  sql`
    insert into platform_settings (key, value, updated_by) values (${key}, ${sql.json(value as never)}, null)
    on conflict (key) do update set value = excluded.value, updated_by = null, updated_at = now()`;

/** What the settings' routes share: the database, the console's log and the one way a setting is stored. */
interface SettingsContext {
  sql: Sql;
  auth: Auth;
  upsertSetting: ReturnType<typeof settingWriter>;
}

/** Registers the settings' routes: the switches and limits, the LTI tool's key, knowledge files, course factory. */
export function platformSettingsRoutes(app: FastifyInstance, sql: Sql, auth: Auth) {
  const upsertSetting = settingWriter(sql);
  const ctx = { sql, auth, upsertSetting };
  registerSwitches(app, ctx);
  registerFileAndFactoryLimits(app, ctx);
}

/** The switches and limits, and renewing the LTI tool's signing key. */
function registerSwitches(app: FastifyInstance, ctx: SettingsContext) {
  const { sql, auth, upsertSetting } = ctx;
  async function loadSettings() {
    const rows = await sql<{ key: string; value: unknown }[]>`select key, value from platform_settings`;
    const v = new Map(rows.map((r) => [r.key, r.value]));
    const bool = (k: string, d: boolean) => (typeof v.get(k) === "boolean" ? (v.get(k) as boolean) : d);
    const oauth = (v.get("oauth") ?? {}) as Record<string, unknown>;
    return {
      // The portal falls back on its ALLOW_SIGNUP for this one; stored, it is the same here.
      signupOrganisations: bool("signupOrganisations", true),
      signupStudents: bool("signupStudents", true),
      // The closed beta (the portal's ADR 0401): both signups open, each only with a beta code.
      betaMode: bool("betaMode", false),
      magicLink: bool("magicLink", true),
      passkeys: bool("passkeys", true),
      oauth: { google: oauth.google !== false, microsoft: oauth.microsoft !== false, github: oauth.github !== false },
      twoFactorForAdmins: bool("twoFactorForAdmins", false),
      orgSignIn: bool("orgSignIn", true),
      minorAssessment: bool("minorAssessment", true),
      lmsGuestLimits: numbersOf(v.get("lmsGuestLimits"), LmsGuestLimits.shape, LMS_GUEST_DEFAULTS),
      agentKitLimits: numbersOf(v.get("agentKitLimits"), AgentKitLimits.shape, AGENT_KIT_DEFAULTS),
    };
  }

  app.get("/api/settings", { preHandler: guard("settings", "read") }, async () => ({
    settings: await loadSettings(),
    defaults: { lmsGuestLimits: LMS_GUEST_DEFAULTS, agentKitLimits: AGENT_KIT_DEFAULTS },
  }));
  app.put("/api/settings", { preHandler: guard("settings", "write") }, async (req) => {
    const changes = Settings.parse(req.body);
    const before = await loadSettings();
    if (changes.twoFactorForAdmins === true && !before.twoFactorForAdmins)
      await upsertSetting("twoFactorForAdminsSince", new Date().toISOString());
    for (const [key, value] of Object.entries(changes)) {
      await upsertSetting(
        key,
        MERGED.has(key) ? { ...(before[key as keyof typeof before] as object), ...(value as object) } : value,
      );
    }
    await auth.audit(
      req.staff!.id,
      "settings_changed",
      {
        changed: Object.keys(changes),
        ...limitsChanged(before, changes),
      },
      req.ip,
    );
    return { settings: await loadSettings() };
  });

  // ── The LTI tool's signing key ──
  /**
   * A new signing key of the LTI tool, in place of the current one: the platform job
   * lti_tool_key_rotate, with the staff member named. The old keys stay in the tool's JWKS until the
   * learning platforms have read the new one; the portal's nodes sign with the new one within ten
   * minutes and log it in the platform's audit log. Its result: the new key's id and the one before.
   */
  app.post("/api/lti/tool-key/rotate", { preHandler: guard("settings", "write") }, async (req, reply) => {
    RotateLtiToolKey.parse(req.body ?? {});
    const id = await ask(sql, "lti_tool_key_rotate", {}, req.staff!);
    await auth.audit(req.staff!.id, "lti_tool_key_rotation_requested", { job: id }, req.ip);
    const out = answer(await wait(sql, id, WAIT_MS));
    return reply.code(out.status).send(out.body);
  });
}

/** The limits of knowledge sources' files and the course factory's workers. */
function registerFileAndFactoryLimits(app: FastifyInstance, ctx: SettingsContext) {
  const { sql, auth, upsertSetting } = ctx;
  // ── Files of knowledge sources (portal ADR 0393) ────────────────────────
  async function knowledgeFiles() {
    const [row] = await sql<
      { value: Record<string, unknown> | null }[]
    >`select value from platform_settings where key = 'knowledgeFiles'`;
    const saved = KnowledgeFiles.partial().safeParse(row?.value ?? {});
    return { ...KNOWLEDGE_FILE_DEFAULTS, ...(saved.success ? saved.data : {}) };
  }
  app.get("/api/settings/knowledge-files", { preHandler: guard("settings", "read") }, async () => ({
    limits: await knowledgeFiles(),
    defaults: KNOWLEDGE_FILE_DEFAULTS,
  }));
  app.put("/api/settings/knowledge-files", { preHandler: guard("settings", "write") }, async (req) => {
    const limits = KnowledgeFiles.parse(req.body);
    await upsertSetting("knowledgeFiles", limits);
    await auth.audit(req.staff!.id, "knowledge_files_changed", limits, req.ip);
    return { limits: await knowledgeFiles(), defaults: KNOWLEDGE_FILE_DEFAULTS };
  });

  // ── The course factory's workers (portal ADR 0397) ───────────────────────
  async function courseFactory() {
    const [row] = await sql<
      { value: Record<string, unknown> | null }[]
    >`select value from platform_settings where key = 'courseFactory'`;
    const value = row?.value ?? {};
    const workers = CourseFactory.shape.workers.safeParse(value.workers);
    const consensus = Consensus.safeParse(value.consensus);
    return {
      workers: workers.success ? workers.data : COURSE_FACTORY_DEFAULTS.workers,
      consensus: consensus.success ? consensus.data : COURSE_FACTORY_DEFAULTS.consensus,
    };
  }
  app.get("/api/settings/course-factory", { preHandler: guard("settings", "read") }, async () => ({
    factory: await courseFactory(),
    defaults: COURSE_FACTORY_DEFAULTS,
  }));
  app.put("/api/settings/course-factory", { preHandler: guard("settings", "write") }, async (req) => {
    const body = CourseFactory.parse(req.body);
    const factory = { workers: body.workers, consensus: body.consensus ?? (await courseFactory()).consensus };
    await upsertSetting("courseFactory", factory);
    await auth.audit(req.staff!.id, "course_factory_changed", factory, req.ip);
    return { factory: await courseFactory(), defaults: COURSE_FACTORY_DEFAULTS };
  });
}
