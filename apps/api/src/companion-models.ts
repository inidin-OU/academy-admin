/**
 * The learning app's models (the portal's ADR 0378, its migration 0419): the local models the app may
 * run, one row each in the portal's companion_models. The console adds, edits, lists or hides and
 * deletes them; the portal fetches each file from its source itself, checks its size and SHA-256 and
 * writes the file's state, which this page only shows (and sets back to pending for a failed file).
 * The public keys the portal signs the app's catalog with are shown, never the private one. Nothing
 * here calls the portal. Operations writes, its readers read; every change goes to the console's log.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";

const HTML = /<[a-zA-Z!/?]/;
/** One line of text, no HTML. */
const line = (max: number) =>
  z
    .string()
    .transform((v) => v.replace(/\s+/g, " ").trim())
    .pipe(z.string().min(1, "required").max(max))
    .refine((v) => !HTML.test(v), "text only, no HTML");
/** An https address without spaces, at most `max` characters. */
const https = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((v) => /^https:\/\/\S+$/.test(v) && URL.canParse(v), "an address starting with https://");

/** Optional text: empty is null. */
const optional = <T extends z.ZodTypeAny>(inner: T) =>
  z
    .preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), inner.nullable().optional())
    .transform((v) => v ?? null);
/** What the model is (the portal's ADR 0392, migration 0427), as the table checks it. */
export const CAPABILITIES = ["chat", "instructions", "tools", "json", "vision", "reasoning"] as const;
const summary = optional(
  z
    .string()
    .transform((v) => v.replace(/\s+/g, " ").trim())
    .pipe(z.string().min(1).max(400))
    .refine((v) => !HTML.test(v), "text only, no HTML"),
);

/** As the table's checks (migrations 0419, 0427). The id is the model's id in the app and never changes. */
export const ModelFields = z
  .object({
    displayName: line(120),
    family: z
      .string()
      .trim()
      .regex(/^[a-z0-9][a-z0-9._-]{0,59}$/, "lower-case letters, digits, . _ -, e.g. ministral-3"),
    // GGUF for llama.cpp, LiteRT-LM bundles for Google's runtime (the portal's ADR 0405, migration 0435).
    format: z.enum(["gguf", "litertlm"]).default("gguf"),
    provider: line(120),
    licenseSpdx: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9.+-]{1,60}$/, "an SPDX identifier, e.g. Apache-2.0"),
    licenseUrl: https(500),
    modelCardUrl: z
      .string()
      .trim()
      .max(500)
      .refine((v) => !v || (/^https:\/\/\S+$/.test(v) && URL.canParse(v)), "an address starting with https://")
      .nullable()
      .optional()
      .transform((v) => v || null),
    minRamMb: z.number().int().min(512).max(65536),
    fileName: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,159}\.(gguf|litertlm)$/, "the file's name, ending in .gguf or .litertlm"),
    sizeBytes: z.number().int().min(1).max(20_000_000_000),
    sha256: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[0-9a-f]{64}$/, "64 hexadecimal digits"),
    sourceUrl: https(1000),
    // What the model is, from its maker's model card (ADR 0392); all optional.
    version: optional(
      z
        .string()
        .trim()
        .regex(/^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$/, "the maker's version, e.g. 25.12"),
    ),
    parameterCount: optional(z.number().int().min(1_000_000).max(10_000_000_000_000)),
    quantization: optional(
      z
        .string()
        .trim()
        .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,29}$/, "e.g. Q4_K_M"),
    ),
    contextTokens: optional(z.number().int().min(512).max(100_000_000)),
    languages: z
      .array(
        z
          .string()
          .trim()
          .regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, "BCP 47 codes, e.g. de, en, pt-BR"),
      )
      .max(80)
      .default([])
      .transform((v) => [...new Set(v)]),
    capabilities: z
      .array(z.enum(CAPABILITIES))
      .default([])
      .transform((v) => [...new Set(v)]),
    summaryDe: summary,
    summaryEn: summary,
    releasedOn: optional(
      z
        .string()
        .trim()
        .regex(/^\d{4}-\d{2}-\d{2}$/, "a date, YYYY-MM-DD")
        .refine((v) => !Number.isNaN(Date.parse(v)), "a date"),
    ),
  })
  .strict();
/** A new model: its fields and the id it is kept under. */
export const ModelInput = ModelFields.extend({
  id: z
    .string()
    .trim()
    .regex(
      /^[a-z0-9][a-z0-9._-]{0,79}$/,
      "lower-case letters, digits, . _ -, e.g. ministral-3-3b-instruct-2512-q4_k_m",
    ),
}).strict();
type Fields = z.infer<typeof ModelFields>;

const Id = z.object({ id: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/) });
const Listed = z.object({ listed: z.boolean() }).strict();

interface Row {
  id: string;
  displayName: string;
  family: string;
  format: string;
  provider: string;
  licenseSpdx: string;
  licenseUrl: string;
  modelCardUrl: string | null;
  minRamMb: number;
  fileName: string;
  sizeBytes: string;
  sha256: string;
  sourceUrl: string;
  listed: boolean;
  state: string;
  fetchedBytes: string;
  fetchStartedAt: Date | null;
  fetchedAt: Date | null;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
  version: string | null;
  parameterCount: string | null;
  quantization: string | null;
  contextTokens: number | null;
  languages: string[];
  capabilities: string[];
  summaryDe: string | null;
  summaryEn: string | null;
  releasedOn: string | null;
}
interface Key {
  kid: string;
  publicJwk: Record<string, unknown>;
  createdAt: Date;
  retiredAt: Date | null;
}

/** The columns written from the form, by its keys. */
const COLUMNS = {
  displayName: "display_name",
  family: "family",
  format: "format",
  provider: "provider",
  licenseSpdx: "license_spdx",
  licenseUrl: "license_url",
  modelCardUrl: "model_card_url",
  minRamMb: "min_ram_mb",
  fileName: "file_name",
  sizeBytes: "size_bytes",
  sha256: "sha256",
  sourceUrl: "source_url",
  version: "version",
  parameterCount: "parameter_count",
  quantization: "quantization",
  contextTokens: "context_tokens",
  languages: "languages",
  capabilities: "capabilities",
  summaryDe: "summary_de",
  summaryEn: "summary_en",
  releasedOn: "released_on",
} as const satisfies Record<keyof Fields, string>;
/** A change to these fetches the file anew (the table's trigger). */
const FILE = ["fileName", "sizeBytes", "sha256", "sourceUrl"] as const;

/** The portal not yet at its migration 0419 (it is deployed before the console, not always at once). */
/** The file ends like its format, as the portal's table checks it (migration 0435). */
function sameFormat(p: { format: string; fileName: string }) {
  if (!p.fileName.endsWith(`.${p.format}`)) {
    throw new AuthError(400, "format_mismatch", `a ${p.format} model's file ends in .${p.format}`);
  }
}

/** The rules a portal before its migration 0435 has narrower (it knew only GGUF). */
const FORMAT_RULES = new Set([
  "companion_models_format_check",
  "companion_models_file_name_check",
  "companion_models_format_matches_file",
]);

const notYet = (err: unknown): never => {
  const e = err as { code?: string; constraint_name?: string };
  // Another of the portal's rules refused a value: the value's mistake, not an old portal.
  if (e.code === "23514" && !FORMAT_RULES.has(e.constraint_name ?? ""))
    throw new AuthError(
      400,
      "validation_failed",
      `the portal's rule ${e.constraint_name ?? "on the model"} refused a value: check the fields`,
    );
  if (e.code === "23514")
    throw new AuthError(
      409,
      "portal_outdated",
      "update the portal first: it takes this format from its migration 0435",
    );
  if ((err as { code?: string }).code === "42P01")
    throw new AuthError(
      409,
      "portal_outdated",
      "update the portal first: it keeps the learning app's models (its migration 0419)",
    );
  if ((err as { code?: string }).code === "42703")
    throw new AuthError(
      409,
      "portal_outdated",
      "update the portal first: it keeps what a model is (its migration 0427)",
    );
  throw err;
};

const COLS =
  "id, display_name, family, format, provider, license_spdx, license_url, model_card_url, min_ram_mb, file_name, size_bytes, sha256, source_url, listed, state, fetched_bytes, fetch_started_at, fetched_at, error, created_at, updated_at, " +
  "version, parameter_count, quantization, context_tokens, languages, capabilities, summary_de, summary_en, released_on::text as released_on";

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const shown = (r: Row) => ({
  ...r,
  sizeBytes: Number(r.sizeBytes),
  fetchedBytes: Number(r.fetchedBytes),
  parameterCount: r.parameterCount === null ? null : Number(r.parameterCount),
  fetchStartedAt: iso(r.fetchStartedAt),
  fetchedAt: iso(r.fetchedAt),
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});
/** Only the public half of a key, whatever else the stored JWK holds. */
const publicKey = (k: Key) => {
  const j = k.publicJwk && typeof k.publicJwk === "object" ? k.publicJwk : {};
  const pick = (name: string) => (typeof j[name] === "string" ? (j[name] as string) : null);
  return {
    kid: k.kid,
    kty: pick("kty"),
    crv: pick("crv"),
    x: pick("x"),
    y: pick("y"),
    createdAt: k.createdAt.toISOString(),
    retiredAt: iso(k.retiredAt),
  };
};

/** What the routes share: the database, the log, the guards, and reading and writing a model. */
function modelContext(db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const read = { preHandler: guard("companionModels", "read") };
  const write = { preHandler: guard("companionModels", "write") };

  const one = async (id: string) =>
    (await sql.unsafe<Row[]>(`select ${COLS} from companion_models where id = $1`, [id]).catch(notYet))[0];

  async function view() {
    const models = await sql.unsafe<Row[]>(`select ${COLS} from companion_models order by id`).catch(notYet);
    const keys = await sql<
      Key[]
    >`select kid, public_jwk, created_at, retired_at from companion_catalog_keys order by retired_at is null desc, created_at desc`.catch(
      notYet,
    );
    const [state] = await sql<{ version: string }[]>`select version from companion_catalog_state`.catch(notYet);
    return { models: models.map(shown), keys: keys.map(publicKey), version: Number(state?.version ?? 0) };
  }

  const values = (p: Fields) => ({
    display_name: p.displayName,
    family: p.family,
    format: p.format,
    provider: p.provider,
    license_spdx: p.licenseSpdx,
    license_url: p.licenseUrl,
    model_card_url: p.modelCardUrl,
    min_ram_mb: p.minRamMb,
    file_name: p.fileName,
    size_bytes: p.sizeBytes,
    sha256: p.sha256,
    source_url: p.sourceUrl,
    version: p.version,
    parameter_count: p.parameterCount,
    quantization: p.quantization,
    context_tokens: p.contextTokens,
    languages: sql.array(p.languages),
    capabilities: sql.array(p.capabilities),
    summary_de: p.summaryDe,
    summary_en: p.summaryEn,
    released_on: p.releasedOn,
  });

  return { sql, auth, read, write, one, view, values };
}

type ModelContext = ReturnType<typeof modelContext>;

/** Adding a model and changing its fields. */
function registerModelChanges(app: FastifyInstance, ctx: ModelContext) {
  const { sql, auth, write, one, view, values } = ctx;
  /** Adds a model, not yet listed; the portal fetches its file. */
  app.post("/api/companion-models", write, async (req) => {
    const p = ModelInput.parse(req.body);
    sameFormat(p);
    await sql`insert into companion_models ${sql({ id: p.id, ...values(p), listed: false, updated_by: null } as never)}`.catch(
      (err: unknown) => {
        if ((err as { code?: string }).code === "23505")
          throw new AuthError(409, "model_exists", "a model with this id exists");
        return notYet(err);
      },
    );
    await auth.audit(req.staff!.id, "companion_model_added", { ...p }, req.ip);
    return { ...(await view()), id: p.id };
  });

  /** Replaces a model's fields with the form's; a changed file is fetched anew (the table's trigger). */
  app.put("/api/companion-models/:id", write, async (req) => {
    const { id } = Id.parse(req.params);
    const p = ModelFields.parse(req.body);
    sameFormat(p);
    const before = await one(id);
    if (!before) throw new AuthError(404, "not_found", "no such model");
    await sql`update companion_models set ${sql(values(p) as never)}, updated_by = null, updated_at = now() where id = ${id}`.catch(
      notYet,
    );
    const old = shown(before) as unknown as Record<string, unknown>;
    const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    const changed = (Object.keys(COLUMNS) as (keyof Fields)[]).filter((k) => !same(old[k], p[k]));
    const refetch = changed.some((k) => (FILE as readonly string[]).includes(k));
    await auth.audit(
      req.staff!.id,
      "companion_model_changed",
      { id, changed, refetch, ...Object.fromEntries(changed.map((k) => [k, p[k] ?? null])) },
      req.ip,
    );
    return { ...(await view()), id, refetch };
  });
}

/** Listing or hiding a model, fetching a failed file again, and removing a model. */
function registerModelStates(app: FastifyInstance, ctx: ModelContext) {
  const { sql, auth, write, one, view } = ctx;
  /** In the app's catalog (once its file is there) or not. */
  app.post("/api/companion-models/:id/listed", write, async (req) => {
    const { id } = Id.parse(req.params);
    const { listed } = Listed.parse(req.body);
    const [hit] = await sql<
      { id: string }[]
    >`update companion_models set listed = ${listed}, updated_by = null, updated_at = now() where id = ${id} returning id`.catch(
      notYet,
    );
    if (!hit) throw new AuthError(404, "not_found", "no such model");
    await auth.audit(req.staff!.id, listed ? "companion_model_listed" : "companion_model_hidden", { id }, req.ip);
    return { ...(await view()), id };
  });

  /** A failed file back in the portal's queue. */
  app.post("/api/companion-models/:id/refetch", write, async (req) => {
    const { id } = Id.parse(req.params);
    const before = await one(id);
    if (!before) throw new AuthError(404, "not_found", "no such model");
    if (before.state !== "failed") throw new AuthError(409, "model_not_failed", "only a failed file is fetched again");
    const [hit] = await sql<
      { id: string }[]
    >`update companion_models set state = 'pending', error = null, updated_by = null, updated_at = now()
      where id = ${id} and state = 'failed' returning id`.catch(notYet);
    if (!hit) throw new AuthError(409, "model_not_failed", "only a failed file is fetched again");
    await auth.audit(req.staff!.id, "companion_model_refetch", { id, error: before.error }, req.ip);
    return { ...(await view()), id };
  });

  /** Removes a model; the portal deletes its file from its store. */
  app.delete("/api/companion-models/:id", write, async (req) => {
    const { id } = Id.parse(req.params);
    const [gone] = await sql<{ id: string; displayName: string; fileName: string; sha256: string; listed: boolean }[]>`
      delete from companion_models where id = ${id} returning id, display_name, file_name, sha256, listed`.catch(
      notYet,
    );
    if (!gone) throw new AuthError(404, "not_found", "no such model");
    await auth.audit(req.staff!.id, "companion_model_removed", { ...gone }, req.ip);
    return await view();
  });
}

/** The console's routes for the learning companion's on-device models and their catalog. */
export function companionModelRoutes(app: FastifyInstance, db: Db, config: Config) {
  const ctx = modelContext(db, config);
  const { read, view } = ctx;

  app.get("/api/companion-models", read, view);

  registerModelChanges(app, ctx);
  registerModelStates(app, ctx);
}
