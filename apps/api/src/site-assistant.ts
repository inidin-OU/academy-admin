/**
 * The marketing site's AI assistant (the site's docs/assistant.md, "Settings"): its switch, voice,
 * daily budget, the models per task and the provider accounts, in the site's tables
 * site.assistant_settings, site.assistant_connections and site.assistant_seal_key (its migration
 * 0010). The site reads them every 30 seconds; the console writes them directly and never calls the
 * site. The rules below are copied from the site's lib/assistant/config.ts, so the console refuses
 * what the site would refuse: change them only together with the site.
 *
 * Keys are sealed to the site's public keys (X25519 and, once the site's migration 0016 made it, ML-KEM-768:
 * the post-quantum hybrid v2 of ADR 0030), bound to the connection's name, vendor and address; the console can't open them again and keeps only a hint. Everything read from the
 * site's tables is checked before it is used or shown.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { LlmVendor } from "./ai-catalog.js";
import {
  checkServerEndpoint,
  keyHint,
  listChatModels,
  normalEndpoint,
  providerFailure,
  type Caller,
} from "./ai-providers.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";
import { modelCatalogRoutes } from "./model-catalog.js";
import { siteAssistantSpendRoutes } from "./site-assistant-spend.js";
import { fingerprintOf, kemFromRaw, publicFromRaw, sealKey, sealedFor } from "./site-assistant-seal.js";

/** The provider kinds a connection of the site's assistant may be. */
export const VENDORS = ["anthropic", "openai", "mistral", "openai-compatible"] as const;
/** One of the provider kinds in VENDORS. */
export type Vendor = (typeof VENDORS)[number];
/** The site's text languages (its lib/site-types.ts textLocales). */
export const LOCALES = ["en", "de", "fr", "es", "it", "et"] as const;
/** The reasoning efforts an OpenAI reasoning model may be given. */
export const REASONING = ["none", "minimal", "low", "medium", "high"] as const;
/** The assistant's tasks, each with its own list of models. */
export const TASKS = ["chat", "transcription", "speech", "realtime"] as const;
export { fingerprintOf, sealKey, sealedFor } from "./site-assistant-seal.js";

const connectionName = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,31}$/, "a name of small letters, digits and dashes, starting with a letter (at most 32)");
const amount = z.number().min(0).max(100_000);
const model = z.string().trim().min(1).max(120);
const voiceName = z.string().trim().min(1).max(60);

/** Euro per million tokens (in, out, cache reads); 0 for an own model. */
const ChatPrice = z.object({ in: amount, out: amount, cacheRead: amount.optional() }).strict();
/** A chat model of a connection, with its price and, by vendor, fallback and reasoning. */
export const ChatModel = z
  .object({
    connection: connectionName,
    model,
    price: ChatPrice,
    /** Anthropic only: the server-side fallback for a model that declines. */
    fallbacks: z.literal("default").optional(),
    /** OpenAI's reasoning models only (reasoning_effort). */
    reasoning: z.enum(REASONING).optional(),
  })
  .strict();
/** A transcription model of a connection, priced in euro per minute. */
export const TranscriptionModel = z
  .object({ connection: connectionName, model, price: z.object({ minute: amount }).strict() })
  .strict();
/** One voice for all languages, one per language, or both; priced per million characters, or for OpenAI's realtime voices in tokens. */
export const SpeechModel = z
  .object({
    connection: connectionName,
    model,
    voice: voiceName.optional(),
    voices: z.partialRecord(z.enum(LOCALES), voiceName).optional(),
    price: z.union([z.object({ millionChars: amount }).strict(), z.object({ in: amount, out: amount }).strict()]),
  })
  .strict()
  .refine((m) => m.voice || (m.voices && Object.keys(m.voices).length), {
    message: "a speech model needs a voice or voices",
  });

/**
 * Live recognition (dictation shown as it is said): euro per minute, OpenAI or Mistral only. The
 * browser talks only to the site; the site's own relay talks to the provider (portal ADR 0338).
 */
export const RealtimeModel = z
  .object({ connection: connectionName, model, price: z.object({ minute: amount }).strict() })
  .strict();

/** The models per task in the order they are tried. */
export const Tasks = z
  .object({
    chat: z.array(ChatModel).min(1, "chat needs at least one model").max(5),
    transcription: z.array(TranscriptionModel).max(5).default([]),
    speech: z.array(SpeechModel).max(5).default([]),
    /** Optional: without one, what the visitor says is written down when the turn ends. */
    realtime: z.array(RealtimeModel).max(5).default([]),
  })
  .strict();
/** The models per task, as the site reads them. */
export type Tasks = z.infer<typeof Tasks>;

/** What the settings page saves: the switch, the voice, the daily budget and the tasks. */
export const SaveSettings = z
  .object({
    enabled: z.boolean(),
    voice: z.boolean(),
    dailyBudgetCents: z.number().int().min(0).max(10_000_000),
    tasks: Tasks,
  })
  .strict();

/** A connection's name in the address. */
export const NameParams = z.object({ name: connectionName });
/** What saving one provider account sends: its vendor, address, key and whether to check it. */
export const SaveConnection = z
  .object({
    vendor: z.enum(VENDORS),
    /** openai-compatible only: the server up to /v1. */
    url: z.string().trim().max(500).nullable().optional(),
    /** A new key; null: none (openai-compatible only); left out: keep the one there. */
    apiKey: z.string().trim().min(8).max(500).nullable().optional(),
    /** Save even though the provider didn't accept the key or couldn't be reached. */
    skipCheck: z.boolean().optional(),
  })
  .strict();

/** Whether a speech model speaks over OpenAI's Realtime API (gpt-realtime-…), priced in tokens. */
export const speaksRealtime = (vendor: Vendor, m: string) => vendor === "openai" && m.startsWith("gpt-realtime");

const issues = (err: z.ZodError, prefix = "") =>
  err.issues
    .slice(0, 5)
    .map((i) => `${[prefix, ...i.path.map(String)].filter(Boolean).join(".")}: ${i.message}`)
    .join("; ");
const bad = (message: string) => new AuthError(400, "validation_failed", message);

/** The site's cross-checks (its resolveConfig): what the entries name must fit the connections. Null when all is well. */
export function tasksProblem(tasks: Tasks, voice: boolean, vendors: ReadonlyMap<string, Vendor>): string | null {
  for (const [i, entry] of tasks.chat.entries()) {
    const vendor = vendors.get(entry.connection);
    if (!vendor) return `tasks.chat.${i}: no connection named ${entry.connection}`;
    if (entry.fallbacks && vendor !== "anthropic")
      return `tasks.chat.${i}: fallbacks are Anthropic's only (connection ${entry.connection})`;
    if (entry.reasoning && vendor !== "openai")
      return `tasks.chat.${i}: reasoning is OpenAI's only (connection ${entry.connection})`;
  }
  for (const task of ["transcription", "speech", "realtime"] as const) {
    for (const [i, entry] of tasks[task].entries()) {
      const vendor = vendors.get(entry.connection);
      if (!vendor) return `tasks.${task}.${i}: no connection named ${entry.connection}`;
      if (vendor === "anthropic")
        return `tasks.${task}.${i}: needs a provider with audio: OpenAI, Mistral or an OpenAI-compatible server, not Anthropic (connection ${entry.connection})`;
      if (task === "realtime" && vendor !== "openai" && vendor !== "mistral")
        return `tasks.realtime.${i}: realtime is OpenAI's or Mistral's only (connection ${entry.connection})`;
    }
  }
  for (const [i, entry] of tasks.speech.entries()) {
    const tokens = "in" in entry.price;
    if (speaksRealtime(vendors.get(entry.connection)!, entry.model) !== tokens) {
      return `tasks.speech.${i}: ${tokens ? "a price in tokens (in, out) is for OpenAI's realtime models only" : "OpenAI's realtime models are priced in tokens (in, out), not millionChars"}`;
    }
  }
  if (voice && (!tasks.transcription.length || !tasks.speech.length))
    return "voice: needs at least one transcription and one speech model";
  return null;
}

// ── Reading the site's tables ──

const SEALED = /^(?:v1(?:\.[A-Za-z0-9_-]+){3}|v2(?:\.[A-Za-z0-9_-]+){4})\.[A-Za-z0-9_-]*$/;
const ConnectionRow = z.object({
  name: connectionName,
  vendor: z.enum(VENDORS),
  url: z
    .string()
    .regex(/^https?:\/\//)
    .max(500)
    .nullable(),
  keySealed: z.string().regex(SEALED).nullable(),
  keyHint: z.string().max(40).nullable(),
  updatedAt: z.date(),
});
type Connection = z.infer<typeof ConnectionRow>;
const SettingsRow = z.object({
  enabled: z.boolean(),
  voice: z.boolean(),
  dailyBudgetCents: z.number().int().min(0),
  tasks: z.unknown(),
  updatedAt: z.date(),
  updatedBy: z.string().max(200).nullable(),
});
const SealKeyRow = z.object({
  publicKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  /** The ML-KEM-768 key (the site's migration 0016); null before the site's deploy made it. */
  kemPublicKey: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1579}$/)
    .nullable(),
  fingerprint: z.string().regex(/^[0-9a-f]{16}$/),
  updatedAt: z.date(),
});

/** The site not yet deployed with its migration 0010: no schema, no tables, or no rights on them. */
const missing = (err: unknown) => ["42P01", "3F000", "42501", "22023"].includes((err as { code?: string }).code ?? "");
const notYet = (err: unknown): never => {
  if (missing(err))
    throw new AuthError(
      409,
      "site_outdated",
      "deploy the website with its migration 0010 first: it keeps the assistant's settings",
    );
  throw err;
};

/** The connections that read well; the others are named as problems. */
async function connectionsOf(sql: Sql, problems: string[]): Promise<Connection[]> {
  const rows = await sql<
    Record<string, unknown>[]
  >`select name, vendor, url, key_sealed, key_hint, updated_at from site.assistant_connections order by name`;
  const out: Connection[] = [];
  for (const row of rows) {
    const parsed = ConnectionRow.safeParse(row);
    if (parsed.success) out.push(parsed.data);
    else
      problems.push(
        `connection ${typeof row.name === "string" ? row.name.slice(0, 40) : "?"}: ${issues(parsed.error)}`,
      );
  }
  return out;
}

/** The site's public key, when its row is well-formed and its fingerprint is that key's. */
async function sealKeyOf(sql: Sql, problems: string[]) {
  const [row] = await sql<
    Record<string, unknown>[]
  >`select public_key, to_jsonb(k)->>'kem_public_key' as kem_public_key, fingerprint, updated_at
     from site.assistant_seal_key k where id = 1`;
  if (!row) return null;
  const parsed = SealKeyRow.safeParse(row);
  if (!parsed.success) return (problems.push("the site's seal key is not readable"), null);
  try {
    publicFromRaw(parsed.data.publicKey);
  } catch {
    return (problems.push("the site's seal key is not an X25519 key"), null);
  }
  try {
    if (parsed.data.kemPublicKey) kemFromRaw(parsed.data.kemPublicKey);
  } catch {
    return (problems.push("the site's post-quantum seal key is not an ML-KEM-768 key"), null);
  }
  if (fingerprintOf(parsed.data.publicKey, parsed.data.kemPublicKey) !== parsed.data.fingerprint)
    return (problems.push("the site's seal key doesn't match its fingerprint"), null);
  return parsed.data;
}

/** Each task's entries that read well; the others are named as problems. */
function readTasks(raw: unknown, problems: string[]): Tasks {
  const out: Tasks = { chat: [], transcription: [], speech: [], realtime: [] };
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const schemas = {
    chat: ChatModel,
    transcription: TranscriptionModel,
    speech: SpeechModel,
    realtime: RealtimeModel,
  } as const;
  for (const task of TASKS) {
    const list = obj[task];
    if (list === undefined) continue;
    if (!Array.isArray(list)) {
      problems.push(`tasks.${task}: not a list`);
      continue;
    }
    for (const [i, entry] of list.slice(0, 20).entries()) {
      const parsed = schemas[task].safeParse(entry);
      if (parsed.success) (out[task] as unknown[]).push(parsed.data);
      else problems.push(issues(parsed.error, `tasks.${task}.${i}`));
    }
  }
  return out;
}

/** The connections the tasks' entries name, all of them, read from the raw row. */
function namedIn(raw: unknown): Set<string> {
  const names = new Set<string>();
  if (!raw || typeof raw !== "object") return names;
  for (const list of Object.values(raw as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    for (const e of list)
      if (e && typeof e === "object" && typeof (e as { connection?: unknown }).connection === "string")
        names.add((e as { connection: string }).connection);
  }
  return names;
}

/** The role for the site's tables (see asSite in siteAssistantRoutes). */
const SITE_ROLE = "academy_site_assistant_editor";

/** Changes to the settings and the connections one at a time: what the tasks name can't go meanwhile. */
const LOCK = 727_310;

/** The assistant's settings and accounts, the models to choose from (model-catalog.ts) and its spend (site-assistant-spend.ts). */
export function siteAssistantRoutes(app: FastifyInstance, db: Db, config: Config) {
  settingsRoutes(app, db, config);
  modelCatalogRoutes(app, db);
  siteAssistantSpendRoutes(app, db);
}

/** Runs a reading or a change on the site's tables under the site's role (see settingsRoutes). */
type AsSite = <T>(fn: (tx: Sql) => Promise<T>) => Promise<T>;

/** What the settings routes share: the audit, the settings, the provider caller and the site's tables. */
interface SiteCtx {
  auth: Auth;
  config: Config;
  caller: Caller;
  view: () => ReturnType<typeof siteView>;
  change: AsSite;
  vendorsOf: (list: Connection[]) => Map<string, Vendor>;
}

/**
 * AI → Website assistant: the site's assistant settings, written straight into the site's tables
 * by the AI area's writers, read by its readers. Every change goes to the console's log, a key
 * only by its hint.
 */
function settingsRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.admin;
  const auth = new Auth(db.admin, config);
  const caller: Caller = { urls: config.ai, production: config.production };

  /**
   * The site's tables only under the role the site's deploy gives for them (its deploy/database-roles.sql):
   * rights on these three and nothing else. Their owner is the site's, so a trigger, default, check or
   * policy on them runs with the rights of whoever writes or reads: with this role, never with the
   * console's own (its staff, sessions and log).
   */
  const asSite = <T>(fn: (tx: Sql) => Promise<T>) =>
    sql.begin(async (tx) => {
      await tx.unsafe(`set local role ${SITE_ROLE}`);
      return fn(tx as unknown as Sql);
    }) as Promise<T>;

  async function view() {
    return siteView(asSite);
  }

  /** Runs a change under the lock; the site's tables missing becomes a clear answer. */
  const change = <T>(fn: (tx: Sql) => Promise<T>) =>
    asSite(async (tx) => {
      await tx`select pg_advisory_xact_lock(${LOCK})`;
      return fn(tx);
    }).catch(notYet);

  const vendorsOf = (list: Connection[]) => new Map(list.map((c) => [c.name, c.vendor] as const));
  const ctx: SiteCtx = { auth, config, caller, view, change, vendorsOf };

  app.get("/api/site-assistant", { preHandler: guard("siteAssistant", "read") }, view);
  app.put("/api/site-assistant/settings", { preHandler: guard("siteAssistant", "write") }, async (req) =>
    saveSettings(ctx, req),
  );
  app.put("/api/site-assistant/connections/:name", { preHandler: guard("siteAssistant", "write") }, async (req) =>
    saveConnection(ctx, req),
  );
  app.delete("/api/site-assistant/connections/:name", { preHandler: guard("siteAssistant", "write") }, async (req) =>
    removeConnection(ctx, req),
  );
}

/** The page's view: the seal key, the settings and the connections as read, with what didn't read well. */
async function siteView(asSite: AsSite) {
  const problems: string[] = [];
  try {
    const [sealKey, connections, [settings]] = await asSite((tx) =>
      Promise.all([
        sealKeyOf(tx, problems),
        connectionsOf(tx, problems),
        tx<
          Record<string, unknown>[]
        >`select enabled, voice, daily_budget_cents, tasks, updated_at, updated_by from site.assistant_settings where id = 1`,
      ]),
    );
    let shown = null;
    if (settings) {
      const parsed = SettingsRow.safeParse(settings);
      if (parsed.success) {
        const s = parsed.data;
        shown = {
          enabled: s.enabled,
          voice: s.voice,
          dailyBudgetCents: s.dailyBudgetCents,
          tasks: readTasks(s.tasks, problems),
          updatedAt: s.updatedAt.toISOString(),
          updatedBy: s.updatedBy,
        };
      } else problems.push("the settings row is not readable");
    }
    return {
      available: true,
      sealKey: sealKey ? { fingerprint: sealKey.fingerprint, updatedAt: sealKey.updatedAt.toISOString() } : null,
      settings: shown,
      connections: connections.map((c) => ({
        name: c.name,
        vendor: c.vendor,
        url: c.url,
        keyHint: c.keyHint,
        hasKey: c.keySealed !== null,
        updatedAt: c.updatedAt.toISOString(),
      })),
      problems,
    };
  } catch (err) {
    if (missing(err)) return { available: false, sealKey: null, settings: null, connections: [], problems: [] };
    throw err;
  }
}

/** The switch, the voice, the budget and the models per task: the site serves them within 30 seconds. */
async function saveSettings(ctx: SiteCtx, req: FastifyRequest) {
  const { auth, change, vendorsOf } = ctx;
  const parsed = SaveSettings.safeParse(req.body);
  if (!parsed.success) throw bad(issues(parsed.error));
  const body = parsed.data;
  const by = req.staff!.name.slice(0, 200);
  await change(async (tx) => {
    const problem = tasksProblem(body.tasks, body.voice, vendorsOf(await connectionsOf(tx, [])));
    if (problem) throw bad(problem);
    await tx`
        insert into site.assistant_settings (id, enabled, voice, daily_budget_cents, tasks, updated_at, updated_by)
        values (1, ${body.enabled}, ${body.voice}, ${body.dailyBudgetCents}, ${tx.json(body.tasks as never)}, now(), ${by})
        on conflict (id) do update set enabled = excluded.enabled, voice = excluded.voice, daily_budget_cents = excluded.daily_budget_cents,
          tasks = excluded.tasks, updated_at = now(), updated_by = excluded.updated_by`;
  });
  await auth.audit(
    req.staff!.id,
    "site_assistant.settings_saved",
    {
      target: "site_assistant",
      enabled: body.enabled,
      voice: body.voice,
      dailyBudgetCents: body.dailyBudgetCents,
      tasks: body.tasks,
    },
    req.ip,
  );
  return ctx.view();
}

type ConnectionBody = z.infer<typeof SaveConnection>;

/** The connection's address, checked: only an openai-compatible connection has one, and it needs it. */
async function connectionUrl(body: ConnectionBody, own: boolean, config: Config) {
  if (!own && body.url) throw bad("url: only an openai-compatible connection has its own address");
  if (!own && body.apiKey === null) throw bad(`apiKey: ${body.vendor} needs a key`);
  if (own && !body.url) throw bad("url: an openai-compatible connection needs its server's address, up to /v1");
  return own ? await checkServerEndpoint(body.url!, config.production) : null;
}

/** A new key asked of the provider (unless skipCheck); a failure never carries the key itself. */
async function checkNewKey(caller: Caller, body: ConnectionBody, own: boolean, url: string | null) {
  if (body.apiKey && !body.skipCheck) {
    const vendor: LlmVendor = own ? "compatible" : (body.vendor as LlmVendor);
    try {
      await listChatModels(caller, { vendor, apiKey: body.apiKey, endpoint: url });
    } catch (err) {
      const failure = providerFailure(err);
      if (failure instanceof Error && body.apiKey.length >= 8)
        failure.message = failure.message.split(body.apiKey).join("…");
      throw failure;
    }
  }
}

/** One connection's save as the change sees it: the request and what the site's tables hold now. */
interface ConnectionSave {
  name: string;
  body: ConnectionBody;
  own: boolean;
  url: string | null;
  site: Awaited<ReturnType<typeof sealKeyOf>>;
  problems: string[];
  before: Connection | null;
}

/** The key to store: a new one sealed to the site, none, or the one there while vendor and address stay. */
function keyToStore(c: ConnectionSave): { sealed: string | null; hint: string | null; stored: string | null } {
  const { name, body, url, site, problems } = c;
  // What is stored: the address as entered (normalised), unless a kept key is bound to the old spelling.
  const stored = url;
  if (body.apiKey) {
    if (!site)
      throw new AuthError(
        409,
        "no_seal_key",
        problems[0] ?? "the site has no seal key yet: deploy it, then enter the key",
      );
    return {
      sealed: sealKey({ x: site.publicKey, kem: site.kemPublicKey }, body.apiKey, sealedFor(name, body.vendor, url)),
      hint: keyHint(body.apiKey),
      stored,
    };
  } else if (body.apiKey === null) {
    return { sealed: null, hint: null, stored };
  }
  return keptKey(c);
}

/** No key in the request: the one there stays, unless vendor or address changed (then it needs the key again). */
function keptKey(c: ConnectionSave) {
  const { body, own, url, before } = c;
  let stored = url;
  // Compared as checkServerEndpoint writes them: an address moved from the site's settings file
  // may still end in a slash, and is the same server.
  const moved = before && (before.vendor !== body.vendor || normalEndpoint(before.url) !== url);
  if (before?.keySealed && moved)
    throw new AuthError(
      400,
      "key_needed",
      "a changed vendor or address needs the key again: the sealed key is bound to them",
    );
  const sealed = moved ? null : (before?.keySealed ?? null);
  const hint = moved ? null : (before?.keyHint ?? null);
  // The kept key opens only with the address it was sealed with: that spelling stays.
  if (before && !moved && sealed) stored = before.url;
  if (!own && !sealed) throw bad(`apiKey: ${body.vendor} needs a key`);
  return { sealed, hint, stored };
}

/** Stores one connection under the lock, refusing a vendor that no longer fits what the tasks ask of it. */
async function storeConnection(ctx: SiteCtx, tx: Sql, req: Pick<ConnectionSave, "name" | "body" | "own" | "url">) {
  const { name, body } = req;
  const problems: string[] = [];
  const site = await sealKeyOf(tx, problems);
  const all = await connectionsOf(tx, []);
  const before = all.find((c) => c.name === name) ?? null;
  const { sealed, hint, stored } = keyToStore({ ...req, site, problems, before });
  // A vendor that no longer fits what the tasks ask of it would turn the site's assistant off.
  const [settings] = await tx<
    { tasks: unknown; voice: boolean }[]
  >`select tasks, voice from site.assistant_settings where id = 1`;
  if (settings && before && before.vendor !== body.vendor) {
    const tasks = Tasks.safeParse(settings.tasks);
    const vendors = ctx.vendorsOf(all);
    vendors.set(name, body.vendor);
    const problem = tasks.success ? tasksProblem(tasks.data, settings.voice === true, vendors) : null;
    if (problem) throw new AuthError(409, "connection_in_use", `the tasks don't fit ${body.vendor}: ${problem}`);
  }
  await tx`
        insert into site.assistant_connections (name, vendor, url, key_sealed, key_hint, updated_at)
        values (${name}, ${body.vendor}, ${stored}, ${sealed}, ${hint}, now())
        on conflict (name) do update set vendor = excluded.vendor, url = excluded.url, key_sealed = excluded.key_sealed,
          key_hint = excluded.key_hint, updated_at = now()`;
  return { created: !before, keyChanged: body.apiKey !== undefined, hint, url: stored };
}

/**
 * One provider account. A new key is checked with the provider (unless skipCheck), sealed to the
 * site and kept only as its hint; a changed vendor or address needs the key again, since the old
 * sealed key is bound to them and would no longer open.
 */
async function saveConnection(ctx: SiteCtx, req: FastifyRequest) {
  const { auth } = ctx;
  const { name } = NameParams.parse(req.params);
  const parsed = SaveConnection.safeParse(req.body);
  if (!parsed.success) throw bad(issues(parsed.error));
  const body = parsed.data;
  const own = body.vendor === "openai-compatible";
  const url = await connectionUrl(body, own, ctx.config);

  // The check before the lock: it asks the provider and may take a while.
  await checkNewKey(ctx.caller, body, own, url);

  const saved = await ctx.change(async (tx) => storeConnection(ctx, tx, { name, body, own, url }));
  await auth.audit(
    req.staff!.id,
    saved.created ? "site_assistant.connection_added" : "site_assistant.connection_changed",
    {
      target: `site_assistant_connection:${name}`,
      vendor: body.vendor,
      url: saved.url,
      keyHint: saved.hint,
      keyChanged: saved.keyChanged,
      checked: !!body.apiKey && !body.skipCheck,
    },
    req.ip,
  );
  return ctx.view();
}

/** Removes a provider account the tasks no longer name. */
async function removeConnection(ctx: SiteCtx, req: FastifyRequest) {
  const { auth, change } = ctx;
  const { name } = NameParams.parse(req.params);
  await change(async (tx) => {
    const [settings] = await tx<{ tasks: unknown }[]>`select tasks from site.assistant_settings where id = 1`;
    if (settings && namedIn(settings.tasks).has(name))
      throw new AuthError(409, "connection_in_use", `the tasks still name ${name}: take it out of them and save first`);
    const gone = await tx`delete from site.assistant_connections where name = ${name}`;
    if (!gone.count) throw new AuthError(404, "not_found", "no such connection");
  });
  await auth.audit(
    req.staff!.id,
    "site_assistant.connection_removed",
    { target: `site_assistant_connection:${name}` },
    req.ip,
  );
  return ctx.view();
}
