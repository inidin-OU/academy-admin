/**
 * The provider register (the portal's ADR 0359, its migration 0404): the service providers that
 * receive personal data, one row each in the portal's platform_providers. The privacy policy (the
 * block for {providers} in the operator's own texts) and Annex 3 part A of the data processing
 * agreement read it; only the console writes it, and nothing here calls the portal. The internal
 * fields (dpa_since, note) are shown here and nowhere else. Operations writes, its readers read.
 * Every change goes to the console's log with what was saved.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import { platformDeepl } from "./legal.js";
import { DeeplError, translatePlainTexts, type Formality } from "./own-legal-texts.js";

/** The areas in the order the privacy policy lists them (the portal's operator/providers.ts). */
export const PROVIDER_AREAS = [
  "hosting",
  "email",
  "lab",
  "ai_language",
  "speech",
  "avatar",
  "ai_pictures",
  "stock_pictures",
  "translation",
  "videos",
  "payments",
  "website_assistant",
  "statistics",
  "sign_in",
  "other",
] as const;
/** The safeguard for transfers outside the EU/EEA. */
export const TRANSFERS = ["eea", "adequacy", "dpf", "scc", "dpf_scc"] as const;
/** The languages of the legal texts: English first (required), then what DeepL fills in, with the formality each takes. */
export const PURPOSE_LANGUAGES = ["en", "de", "fr", "es", "it", "et"] as const;
const FORMALITY: Record<string, Formality | undefined> = {
  de: "prefer_more",
  fr: "prefer_more",
  es: "prefer_more",
  it: "prefer_less",
  et: undefined,
};

const HTML = /<[a-zA-Z!/?]/;
/** One line of text: runs of spaces and line breaks become one space (the rendered block has no line breaks); no HTML. */
const line = (max: number) =>
  z
    .string()
    .transform((v) => v.replace(/\s+/g, " ").trim())
    .pipe(z.string().max(max))
    .refine((v) => !HTML.test(v), "text only, no HTML");
const required = (max: number) => line(max).refine((v) => v.length > 0, "required");
const optional = (max: number) =>
  line(max)
    .nullable()
    .optional()
    .transform((v) => v || null);

/** As the table's checks (migration 0404), and text only. */
export const ProviderInput = z
  .object({
    position: z.number().int().min(0).max(9999).optional(),
    name: required(120),
    legalName: required(200),
    address: optional(300),
    country: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^([A-Z]{2})?$/, "a two-letter code, e.g. DE or EU")
      .nullable()
      .optional()
      .transform((v) => v || null),
    area: z.enum(PROVIDER_AREAS),
    /** Per two-letter language, at most 500 characters each; English is required, empty ones are left out. */
    purpose: z
      .record(z.string().regex(/^[a-z]{2}$/, "two letters, e.g. de"), line(500).nullable())
      .refine((p) => Object.keys(p).length <= 30, "at most 30 languages")
      .transform((p) => Object.fromEntries(Object.entries(p).filter((e): e is [string, string] => !!e[1])))
      .refine((p) => !!p.en, { message: "the English purpose is required", path: ["en"] }),
    transfer: z.enum(TRANSFERS).default("eea"),
    retentionDays: z
      .number()
      .int()
      .min(0)
      .max(36500)
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    noTraining: z.boolean().default(false),
    privacyUrl: z
      .string()
      .trim()
      .max(500)
      .refine((v) => !v || (/^https:\/\/\S+$/.test(v) && URL.canParse(v)), "an address starting with https://")
      .nullable()
      .optional()
      .transform((v) => v || null),
    inPrivacy: z.boolean().default(true),
    active: z.boolean().default(true),
    dpaSubProcessor: z.boolean().default(false),
    dpaService: optional(300),
    dpaLocation: optional(300),
    dpaWhen: optional(300),
    dpaSince: z.iso
      .date()
      .nullable()
      .optional()
      .transform((v) => v || null),
    /** Internal, may span lines. */
    note: z
      .string()
      .trim()
      .max(1000)
      .refine((v) => !HTML.test(v), "text only, no HTML")
      .nullable()
      .optional()
      .transform((v) => v || null),
  })
  .strict()
  .superRefine((p, ctx) => {
    // Annex 3 names the service and where it is processed.
    if (!p.dpaSubProcessor) return;
    if (!p.dpaService) ctx.addIssue({ code: "custom", path: ["dpaService"], message: "required for a sub-processor" });
    if (!p.dpaLocation)
      ctx.addIssue({ code: "custom", path: ["dpaLocation"], message: "required for a sub-processor" });
  });
type Input = z.infer<typeof ProviderInput>;

/** The English purpose to translate into the other languages. */
export const TranslatePurpose = z
  .object({
    text: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .refine((v) => !HTML.test(v), "text only, no HTML"),
  })
  .strict();

const Id = z.object({ id: z.uuid() });

interface Row {
  id: string;
  position: number;
  name: string;
  legalName: string;
  address: string | null;
  country: string | null;
  area: string;
  purpose: Record<string, string>;
  transfer: string;
  retentionDays: number | null;
  noTraining: boolean;
  privacyUrl: string | null;
  inPrivacy: boolean;
  active: boolean;
  dpaSubProcessor: boolean;
  dpaService: string | null;
  dpaLocation: string | null;
  dpaWhen: string | null;
  dpaSince: string | null;
  note: string | null;
  updatedAt: Date;
  createdAt: Date;
}

/** The columns written from the form, by its keys. */
const COLUMNS = {
  position: "position",
  name: "name",
  legalName: "legal_name",
  address: "address",
  country: "country",
  area: "area",
  purpose: "purpose",
  transfer: "transfer",
  retentionDays: "retention_days",
  noTraining: "no_training",
  privacyUrl: "privacy_url",
  inPrivacy: "in_privacy",
  active: "active",
  dpaSubProcessor: "dpa_sub_processor",
  dpaService: "dpa_service",
  dpaLocation: "dpa_location",
  dpaWhen: "dpa_when",
  dpaSince: "dpa_since",
  note: "note",
} as const satisfies Record<keyof Input, string>;

/** The portal not yet at its migration 0404 (it is deployed before the console, not always at once). */
const notYet = (err: unknown): never => {
  if ((err as { code?: string }).code === "42P01")
    throw new AuthError(
      409,
      "portal_outdated",
      "update the portal first: it keeps the provider register (its migration 0404)",
    );
  throw err;
};

/** By code point, the same on every side (the portal's sortProviders). */
const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const areaIndex = (a: string) => {
  const i = (PROVIDER_AREAS as readonly string[]).indexOf(a);
  return i < 0 ? PROVIDER_AREAS.length : i;
};

/** An object with its keys in order (jsonb keeps its own order), to compare. */
const sorted = (v: unknown): unknown =>
  v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => byName(a, b)))
    : v;

const shown = (r: Row) => ({
  ...r,
  purpose: r.purpose && typeof r.purpose === "object" && !Array.isArray(r.purpose) ? r.purpose : {},
  updatedAt: r.updatedAt.toISOString(),
  createdAt: r.createdAt.toISOString(),
});

/** What the routes share: the database, the log, the guards, and reading and writing providers. */
function providerContext(db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const read = { preHandler: guard("providers", "read") };
  const write = { preHandler: guard("providers", "write") };

  const rows = () =>
    sql<Row[]>`
    select id, position, name, legal_name, address, country, area, purpose, transfer, retention_days, no_training, privacy_url, in_privacy, active,
      dpa_sub_processor, dpa_service, dpa_location, dpa_when, to_char(dpa_since, 'YYYY-MM-DD') as dpa_since, note, updated_at, created_at
    from platform_providers`.catch(notYet);
  const one = async (id: string) =>
    (
      await sql<Row[]>`
    select id, position, name, legal_name, address, country, area, purpose, transfer, retention_days, no_training, privacy_url, in_privacy, active,
      dpa_sub_processor, dpa_service, dpa_location, dpa_when, to_char(dpa_since, 'YYYY-MM-DD') as dpa_since, note, updated_at, created_at
    from platform_providers where id = ${id}`.catch(notYet)
    )[0];

  async function view() {
    const list = (await rows()).sort(
      (a, b) => areaIndex(a.area) - areaIndex(b.area) || a.position - b.position || byName(a.name, b.name),
    );
    const deepl = !!(await platformDeepl(sql, config));
    return {
      providers: list.map(shown),
      areas: PROVIDER_AREAS,
      transfers: TRANSFERS,
      languages: PURPOSE_LANGUAGES,
      deepl,
    };
  }

  /** The values to write, as the table takes them. */
  const values = (p: Input & { position: number }) => ({
    position: p.position,
    name: p.name,
    legal_name: p.legalName,
    address: p.address,
    country: p.country,
    area: p.area,
    purpose: sql.json(p.purpose),
    transfer: p.transfer,
    retention_days: p.retentionDays,
    no_training: p.noTraining,
    privacy_url: p.privacyUrl,
    in_privacy: p.inPrivacy,
    active: p.active,
    dpa_sub_processor: p.dpaSubProcessor,
    dpa_service: p.dpaService,
    dpa_location: p.dpaLocation,
    dpa_when: p.dpaWhen,
    dpa_since: p.dpaSince,
    note: p.note,
  });

  return { sql, auth, read, write, one, view, values };
}

type ProviderContext = ReturnType<typeof providerContext>;

/** Adding, changing and removing a provider. */
function registerProviderChanges(app: FastifyInstance, ctx: ProviderContext) {
  const { sql, auth, write, one, view, values } = ctx;
  /** Adds a provider; without a position it goes last in its area. */
  app.post("/api/providers", write, async (req) => {
    const p = ProviderInput.parse(req.body);
    let position = p.position;
    if (position === undefined) {
      const [last] = await sql<
        { next: number }[]
      >`select coalesce(max(position) + 1, 0)::int as next from platform_providers where area = ${p.area}`.catch(
        notYet,
      );
      position = Math.min(last!.next, 9999);
    }
    const v = values({ ...p, position });
    const [added] = await sql<{ id: string }[]>`
      insert into platform_providers ${sql(v as never)}
      returning id`.catch(notYet);
    await auth.audit(req.staff!.id, "provider_added", { id: added!.id, ...p, position }, req.ip);
    return { ...(await view()), id: added!.id, annex3: p.dpaSubProcessor };
  });

  /** Replaces a provider's fields with the form's (a missing position keeps its own). */
  app.put("/api/providers/:id", write, async (req) => {
    const { id } = Id.parse(req.params);
    const p = ProviderInput.parse(req.body);
    const before = await one(id);
    if (!before) throw new AuthError(404, "not_found", "no such provider");
    const next = { ...p, position: p.position ?? before.position };
    await sql`update platform_providers set ${sql(values(next) as never)}, updated_by = null, updated_at = now() where id = ${id}`.catch(
      notYet,
    );
    const old = shown(before) as unknown as Record<string, unknown>;
    const same = (a: unknown, b: unknown) => JSON.stringify(sorted(a ?? null)) === JSON.stringify(sorted(b ?? null));
    const changed = (Object.keys(COLUMNS) as (keyof Input)[]).filter((k) => !same(old[k], next[k]));
    await auth.audit(
      req.staff!.id,
      "provider_changed",
      { id, name: next.name, changed, ...Object.fromEntries(changed.map((k) => [k, next[k] ?? null])) },
      req.ip,
    );
    return { ...(await view()), id, annex3: before.dpaSubProcessor || next.dpaSubProcessor };
  });

  app.delete("/api/providers/:id", write, async (req) => {
    const { id } = Id.parse(req.params);
    const [gone] = await sql<Row[]>`delete from platform_providers where id = ${id}
      returning id, name, legal_name, area, dpa_sub_processor`.catch(notYet);
    if (!gone) throw new AuthError(404, "not_found", "no such provider");
    await auth.audit(
      req.staff!.id,
      "provider_removed",
      { id, name: gone.name, legalName: gone.legalName, area: gone.area, dpaSubProcessor: gone.dpaSubProcessor },
      req.ip,
    );
    return { ...(await view()), annex3: gone.dpaSubProcessor };
  });
}

/** The purpose in the other languages by the platform's DeepL. */
function registerProviderTranslate(app: FastifyInstance, ctx: ProviderContext, config: Config) {
  const { sql, write } = ctx;
  /**
   * The English purpose in the other languages by the platform's DeepL, for the form to show and
   * edit; nothing is saved. A language DeepL fails on comes back empty, with the error beside it.
   */
  app.post("/api/providers/translate", write, async (req) => {
    const { text } = TranslatePurpose.parse(req.body);
    const account = await platformDeepl(sql, config);
    if (!account) throw new AuthError(409, "deepl_not_configured", "the platform has no DeepL key (AI → DeepL)");
    const purpose: Record<string, string> = {};
    const failed: { language: string; error: string }[] = [];
    for (const language of PURPOSE_LANGUAGES.filter((l) => l !== "en")) {
      try {
        const [done] = await translatePlainTexts(account, [text], "en", language, FORMALITY[language]);
        purpose[language] = (done ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
      } catch (err) {
        if (!(err instanceof DeeplError)) throw err;
        failed.push({ language, error: err.message });
      }
    }
    if (!Object.keys(purpose).length) throw new AuthError(502, "deepl_failed", failed[0]?.error ?? "DeepL failed");
    return { purpose, failed };
  });
}

/** The console's routes for the provider register the privacy policy and the DPA are built from. */
export function providerRoutes(app: FastifyInstance, db: Db, config: Config) {
  const ctx = providerContext(db, config);
  const { read, view } = ctx;

  app.get("/api/providers", read, view);

  registerProviderChanges(app, ctx);
  registerProviderTranslate(app, ctx, config);
}
