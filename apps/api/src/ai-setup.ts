/**
 * The platform's AI set-up in the portal's tables (its ai/connections.ts, ADR 0109, 0110): providers
 * (ai_connections) with a model per role (ai_models), per task the providers in order
 * (ai_task_routes), and the platform's switch (ai_scope_settings). Only the platform's rows, those
 * with no tenant: the console's database role sees every organisation's rows (its policies), so every query says
 * `tenant_id is null` and an organisation's providers stay out of reach. Keys are the base64 of the
 * key sealed with the console's own key (portal ADR 0442), as its AiKeys seals the platform's.
 */
import {
  AI_PURPOSE_ROLE,
  AI_ROLE_STANDINS,
  AI_SINGLE_PROVIDER,
  VENDOR_NAMES,
  aiPurposeSource,
  aiPurposes,
  aiRoleKind,
  type AiChatRole,
  type AiEffort,
  type AiModelKind,
  type AiModelRole,
  type AiPurpose,
  type AiVendor,
} from "./ai-catalog.js";
import type postgres from "postgres";
import { AuthError } from "./auth.js";
import { operationPeriod } from "./time/operation.js";

/** The database, or a transaction in it. */
export type Tx = postgres.Sql<{}> | postgres.TransactionSql<{}>;

/** A platform provider as stored, its key sealed. */
export interface ConnectionRow {
  id: string;
  name: string;
  vendor: AiVendor;
  /** Base64 of the key sealed with the console's own key (portal ADR 0442: `CK1`, AAD "console-secret"). */
  apiKey: string | null;
  keyHint: string | null;
  endpoint: string | null;
  accountName: string | null;
  monthlyBudgetEur: string | null;
  checkedAt: Date | null;
  checkError: string | null;
  updatedAt: Date;
}

/** A provider's model for one role, with its prices. */
export interface ModelRow {
  id: string;
  connectionId: string;
  kind: AiModelKind;
  role: AiModelRole;
  model: string;
  inputPrice: string | null;
  outputPrice: string | null;
  voice: string | null;
  /** Language models: how hard it thinks; null: the platform default (portal ADR 0416). */
  effort: AiEffort | null;
  /** Language models: euros per million cached input tokens, read and written (portal ADR 0418); null: the provider's share of the input price. */
  cacheReadPrice: string | null;
  cacheWritePrice: string | null;
}

/** Provider ids per task, in order. */
export type Routes = Partial<Record<AiPurpose, string[]>>;
/** Each task's own effort, where one is set. */
export type TaskEfforts = Partial<Record<AiPurpose, AiEffort>>;
const num = (v: string | null): number | null => (v === null ? null : Number(v));

/** The platform's providers, oldest first. */
export const connections = (tx: Tx) => tx<ConnectionRow[]>`
  select id, name, vendor, api_key, key_hint, endpoint, account_name, monthly_budget_eur, checked_at, check_error, updated_at
  from platform.ai_connections where tenant_id is null order by created_at, name`;

/** One platform provider by id, if there is one. */
export async function connection(tx: Tx, id: string): Promise<ConnectionRow | undefined> {
  const [row] = await tx<ConnectionRow[]>`
    select id, name, vendor, api_key, key_hint, endpoint, account_name, monthly_budget_eur, checked_at, check_error, updated_at
    from platform.ai_connections where id = ${id} and tenant_id is null`;
  return row;
}

/** The models of the platform's providers, oldest first. */
export const models = (tx: Tx) => tx<ModelRow[]>`
  select id, connection_id, kind, role, model, input_price, output_price, voice, effort, cache_read_price, cache_write_price
  from platform.ai_models where tenant_id is null order by created_at, model`;

/** Each task's own effort, above its models' (portal ADR 0416). */
export async function taskEfforts(tx: Tx): Promise<TaskEfforts> {
  const rows = await tx<
    { purpose: AiPurpose; effort: AiEffort }[]
  >`select purpose, effort from platform.ai_task_efforts where tenant_id is null`;
  const out: TaskEfforts = {};
  for (const r of rows) if ((aiPurposes as readonly string[]).includes(r.purpose)) out[r.purpose] = r.effort;
  return out;
}

/** Replaces the platform's task efforts: a task left out takes its models' own again. */
export async function saveTaskEfforts(tx: Tx, next: TaskEfforts): Promise<void> {
  await tx`delete from platform.ai_task_efforts where tenant_id is null`;
  for (const [purpose, effort] of Object.entries(next) as [AiPurpose, AiEffort][]) {
    await tx`insert into platform.ai_task_efforts (tenant_id, purpose, effort, updated_by) values (null, ${purpose}, ${effort}, null)`;
  }
}

/** The vendors that take an effort (portal ADR 0416): Anthropic as its effort, OpenAI as its reasoning effort. */
export const takesEffort = (vendor: string) => vendor === "anthropic" || vendor === "openai";

/**
 * Sets a language model's effort; null: the platform default. An effort for a role without a model,
 * or for a vendor that ignores it, would be kept and do nothing: refused.
 */
export async function setEffort(
  tx: Tx,
  connectionId: string,
  role: AiChatRole,
  effort: AiEffort | null,
  vendor: string,
): Promise<void> {
  if (effort !== null && !takesEffort(vendor))
    throw new AuthError(
      400,
      "ai_effort_unsupported",
      `efforts: this provider ignores an effort (only Anthropic and OpenAI take one)`,
    );
  const set =
    await tx`update platform.ai_models set effort = ${effort} where connection_id = ${connectionId} and role = ${role} and tenant_id is null returning id`;
  if (!set.length && effort !== null)
    throw new AuthError(400, "ai_effort_no_model", `efforts.${role}: the provider has no model for this role`);
}

/** Provider ids per task, in order. */
export async function routes(tx: Tx): Promise<Routes> {
  const rows = await tx<{ purpose: AiPurpose; connectionId: string }[]>`
    select purpose, connection_id from platform.ai_task_routes where tenant_id is null order by purpose, position`;
  const out: Routes = {};
  for (const r of rows)
    if ((aiPurposes as readonly string[]).includes(r.purpose)) (out[r.purpose] ??= []).push(r.connectionId);
  return out;
}

/** The platform's switch: off until switched on. */
export async function scopeSettings(tx: Tx): Promise<{ enabled: boolean }> {
  const [row] = await tx<
    { enabled: boolean }[]
  >`select enabled from platform.ai_scope_settings where tenant_id is null`;
  return row ?? { enabled: false };
}

/** Stores the platform's switch, adding its row when there is none. */
export async function saveScopeSettings(tx: Tx, s: { enabled?: boolean }): Promise<void> {
  const enabled = s.enabled ?? (await scopeSettings(tx)).enabled;
  const [hit] =
    await tx`update platform.ai_scope_settings set enabled = ${enabled}, updated_by = null, updated_at = now() where tenant_id is null returning 1`;
  if (!hit)
    await tx`insert into platform.ai_scope_settings (tenant_id, enabled, updated_by) values (null, ${enabled}, null)`;
}

async function ensureScopeSettings(tx: Tx): Promise<void> {
  const [hit] = await tx`select 1 from platform.ai_scope_settings where tenant_id is null`;
  if (!hit)
    await tx`insert into platform.ai_scope_settings (tenant_id, enabled, updated_by) values (null, false, null)`;
}

/** This month's cost per provider, from the stored prices: the platform's month (the portal's ADR 0535, stage 1). */
async function spentThisMonth(tx: Tx, ids: string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  // The usage rows are the portal's: on a console installed alone (the portal's ADR 0467) nothing is spent yet.
  const [usage] = await tx<{ there: boolean }[]>`select to_regclass('public.ai_usage') is not null as there`;
  if (!usage?.there) return new Map();
  const month = operationPeriod("month");
  const rows = await tx<{ connectionId: string; eur: number }[]>`
    select connection_id, coalesce(sum(cost_eur), 0)::float8 as eur from ai_usage
    where connection_id = any(${ids}::uuid[]) and created_at >= ${month.start} and created_at < ${month.next}
    group by connection_id`;
  return new Map(rows.map((r) => [r.connectionId, r.eur]));
}

/** The set-up as the portal's AiSetupView: never a key, only its start and end. */
export async function setupView(tx: Tx) {
  const [conns, mods, rts, efforts, settings] = await Promise.all([
    connections(tx),
    models(tx),
    routes(tx),
    taskEfforts(tx),
    scopeSettings(tx),
  ]);
  const spent = await spentThisMonth(
    tx,
    conns.map((c) => c.id),
  );
  return {
    enabled: settings.enabled,
    connections: conns.map((c) => ({
      id: c.id,
      name: c.name,
      vendor: c.vendor,
      keyHint: c.keyHint,
      endpoint: c.endpoint,
      monthlyBudget: num(c.monthlyBudgetEur),
      spentThisMonth: Math.round((spent.get(c.id) ?? 0) * 100) / 100,
      checkedAt: c.checkedAt?.toISOString() ?? null,
      checkError: c.checkError,
      updatedAt: c.updatedAt.toISOString(),
      models: Object.fromEntries(
        mods
          .filter((m) => m.connectionId === c.id)
          .map((m) => [
            m.role,
            {
              id: m.id,
              connectionId: m.connectionId,
              role: m.role,
              kind: m.kind,
              model: m.model,
              inputPrice: num(m.inputPrice),
              outputPrice: num(m.outputPrice),
              voice: m.voice,
              effort: m.kind === "chat" ? m.effort : null,
              cacheReadPrice: m.kind === "chat" ? num(m.cacheReadPrice) : null,
              cacheWritePrice: m.kind === "chat" ? num(m.cacheWritePrice) : null,
            },
          ]),
      ),
    })),
    routes: rts,
    efforts,
  };
}

/** A name not yet taken by the platform's providers: the wish, else the wish with a number. */
export async function freeName(tx: Tx, wish: string, except?: string): Promise<string> {
  const taken = new Set(
    (
      await tx<
        { name: string }[]
      >`select name from platform.ai_connections where tenant_id is null and id is distinct from ${except ?? null}`
    ).map((r) => r.name.toLowerCase()),
  );
  if (!taken.has(wish.toLowerCase())) return wish;
  for (let n = 2; ; n++) if (!taken.has(`${wish} ${n}`.toLowerCase())) return `${wish} ${n}`;
}

/** Stores a new platform provider under a free name and returns its id. */
export async function insertConnection(
  tx: Tx,
  c: {
    name: string;
    vendor: AiVendor;
    sealedKey: string | null;
    keyHint: string | null;
    endpoint: string | null;
    accountName?: string | null;
    monthlyBudget?: number | null;
  },
): Promise<string> {
  const [row] = await tx<{ id: string }[]>`
    insert into platform.ai_connections (tenant_id, name, vendor, api_key, key_hint, endpoint, account_name, monthly_budget_eur, checked_at, updated_by)
    values (null, ${await freeName(tx, c.name)}, ${c.vendor}, ${c.sealedKey}, ${c.keyHint}, ${c.endpoint}, ${c.accountName ?? null}, ${c.monthlyBudget ?? null}, now(), null)
    returning id`;
  await ensureScopeSettings(tx);
  return row!.id;
}

/** New prices and a voice for {@link setModel}; either may be left out. */
export interface SetModelOptions {
  prices?: { input: number | null; output: number | null; cacheRead?: number | null; cacheWrite?: number | null };
  voice?: string;
}

/**
 * Sets a provider's model for a role: a new model name replaces the old one (its prices go with it
 * unless new ones are given), the same name only takes new prices. A speech output model keeps its
 * voice unless a new one is given.
 */
export async function setModel(
  tx: Tx,
  connectionId: string,
  role: AiModelRole,
  model: string,
  options: SetModelOptions = {},
): Promise<void> {
  const { prices, voice } = options;
  const priced = prices !== undefined;
  await tx`
    insert into platform.ai_models (connection_id, tenant_id, kind, role, model, input_price, output_price, cache_read_price, cache_write_price, voice)
    values (${connectionId}, null, ${aiRoleKind(role)}, ${role}, ${model}, ${prices?.input ?? null}, ${prices?.output ?? null}, ${prices?.cacheRead ?? null}, ${prices?.cacheWrite ?? null},
            ${role === "speech" ? (voice ?? null) : null})
    on conflict (connection_id, role) do update set
      model = excluded.model,
      voice = coalesce(excluded.voice, ai_models.voice),
      input_price = case when ${priced}::boolean then excluded.input_price when ai_models.model = excluded.model then ai_models.input_price end,
      output_price = case when ${priced}::boolean then excluded.output_price when ai_models.model = excluded.model then ai_models.output_price end,
      cache_read_price = case when ${prices?.cacheRead !== undefined}::boolean then excluded.cache_read_price when ai_models.model = excluded.model then ai_models.cache_read_price end,
      cache_write_price = case when ${prices?.cacheWrite !== undefined}::boolean then excluded.cache_write_price when ai_models.model = excluded.model then ai_models.cache_write_price end`;
}

/** Removes a provider's model for one role. */
export async function removeModel(tx: Tx, connectionId: string, role: AiModelRole): Promise<void> {
  await tx`delete from platform.ai_models where connection_id = ${connectionId} and role = ${role} and tenant_id is null`;
}

/** Replaces the providers of the given tasks (all tasks when `all`), in order. */
export async function saveRoutes(tx: Tx, next: Routes, all: boolean): Promise<void> {
  if (all) await tx`delete from platform.ai_task_routes where tenant_id is null`;
  for (const [purpose, ids] of Object.entries(next) as [AiPurpose, string[]][]) {
    if (!all) await tx`delete from platform.ai_task_routes where tenant_id is null and purpose = ${purpose}`;
    for (const [position, connectionId] of [...new Set(ids)].entries()) {
      await tx`insert into platform.ai_task_routes (tenant_id, purpose, position, connection_id) values (null, ${purpose}, ${position}, ${connectionId})`;
    }
  }
}

/** Whether a provider can serve a task: any text model for a text task, else a model of the very role. */
export function serves(mods: ModelRow[], connectionId: string, purpose: AiPurpose): boolean {
  const own = mods.filter((m) => m.connectionId === connectionId);
  const role = AI_PURPOSE_ROLE[purpose];
  return aiRoleKind(role) === "chat" ? own.some((m) => m.kind === "chat") : own.some((m) => m.role === role);
}

/** A task left without a suitable model goes back to its default (and the default, when empty, to nothing). */
export async function pruneRoutes(tx: Tx): Promise<void> {
  const mods = await models(tx);
  const current = await routes(tx);
  const next = Object.fromEntries(
    Object.entries(current).map(([purpose, ids]) => [
      purpose,
      ids.filter((id) => serves(mods, id, purpose as AiPurpose)),
    ]),
  ) as Routes;
  await saveRoutes(tx, next, true);
}

const MISSING: Record<AiModelKind, string> = {
  chat: "language model",
  embeddings: "embeddings model",
  transcription: "speech recognition model",
  speech: "speech output model",
  pronunciation: "pronunciation assessment",
  voice: "speech-to-speech model",
};

/** The providers of every task are the platform's and can serve it. */
export function checkRoutes(conns: ConnectionRow[], mods: ModelRow[], next: Routes): string | null {
  const known = new Set(conns.map((c) => c.id));
  for (const [purpose, ids] of Object.entries(next) as [AiPurpose, string[]][]) {
    for (const id of ids) {
      if (!known.has(id)) return `routes.${purpose}: unknown provider ${id}`;
      if (!serves(mods, id, purpose))
        return `routes.${purpose}: ${conns.find((c) => c.id === id)!.name} has no ${MISSING[aiRoleKind(AI_PURPOSE_ROLE[purpose])]}`;
    }
    if (ids.length > 1 && AI_SINGLE_PROVIDER.includes(purpose))
      return `routes.${purpose}: only one provider serves this task`;
  }
  return null;
}

/** The model a role takes from a provider: its own, else (text roles only) a stand-in among the text roles. */
export function modelFor<M extends { role: AiModelRole }>(own: M[], role: AiModelRole): M | undefined {
  if (aiRoleKind(role) !== "chat") return own.find((m) => m.role === role);
  for (const r of AI_ROLE_STANDINS[role as AiChatRole]) {
    const m = own.find((x) => x.role === r);
    if (m) return m;
  }
  return undefined;
}

/** The providers (with their model) serving a task: its own, else up its defaults; single-provider tasks keep the first. */
export async function chainFor(tx: Tx, purpose: AiPurpose): Promise<{ connection: ConnectionRow; model: ModelRow }[]> {
  const [conns, mods, rts] = await Promise.all([connections(tx), models(tx), routes(tx)]);
  const source = aiPurposeSource(purpose, (p) => !!rts[p]?.length);
  const out: { connection: ConnectionRow; model: ModelRow }[] = [];
  for (const id of source ? rts[source]! : []) {
    const c = conns.find((x) => x.id === id);
    const m =
      c &&
      modelFor(
        mods.filter((x) => x.connectionId === id),
        AI_PURPOSE_ROLE[purpose],
      );
    if (c && m) out.push({ connection: c, model: m });
  }
  return AI_SINGLE_PROVIDER.includes(purpose) ? out.slice(0, 1) : out;
}

// ── The one-step set-up of the platform's language model (the portal's /v1/operator/platform-ai) ──

/** The provider that serves "Standard" first, with the model it uses there. */
export async function primaryChat(tx: Tx): Promise<{ connection: ConnectionRow; model: ModelRow } | null> {
  const ids = (await routes(tx))["chat.default"] ?? [];
  if (!ids.length) return null;
  const conn = await connection(tx, ids[0]!);
  if (!conn) return null;
  const own = await tx<
    ModelRow[]
  >`select id, connection_id, kind, role, model, input_price, output_price, voice, effort, cache_read_price, cache_write_price from platform.ai_models where connection_id = ${conn.id} and tenant_id is null`;
  const model = modelFor(own, "standard");
  return model ? { connection: conn, model } : null;
}

/**
 * Sets the provider that serves "Standard" first, as the portal's setPrimary: the provider of the
 * same vendor and address gets the new key (or keeps its key) and the standard model, and takes
 * first place. A provider replaced this way goes when no task uses it any more.
 */
export async function setPrimaryChat(
  tx: Tx,
  s: { vendor: AiVendor; sealedKey: string | null; keyHint: string | null; endpoint: string | null; model: string },
): Promise<void> {
  const before = await primaryChat(tx);
  const [same] = await tx<{ id: string }[]>`
    select id from platform.ai_connections where tenant_id is null and vendor = ${s.vendor} and endpoint is not distinct from ${s.endpoint}
    order by (id = ${before?.connection.id ?? null}) desc nulls last, created_at limit 1`;
  let connectionId: string;
  if (same) {
    connectionId = same.id;
    await tx`
      update platform.ai_connections set api_key = ${s.sealedKey}, key_hint = ${s.keyHint}, account_name = null, checked_at = now(), check_error = null, updated_by = null, updated_at = now()
      where id = ${connectionId} and tenant_id is null`;
  } else {
    const name = s.vendor === "compatible" && s.endpoint ? new URL(s.endpoint).host : VENDOR_NAMES[s.vendor];
    connectionId = await insertConnection(tx, {
      name,
      vendor: s.vendor,
      sealedKey: s.sealedKey,
      keyHint: s.keyHint,
      endpoint: s.endpoint,
    });
  }
  await setModel(tx, connectionId, "standard", s.model);
  const current = (await routes(tx))["chat.default"] ?? [];
  await saveRoutes(
    tx,
    { "chat.default": [connectionId, ...current.filter((id) => id !== connectionId && id !== before?.connection.id)] },
    false,
  );
  if (before && before.connection.id !== connectionId) {
    await tx`delete from platform.ai_connections c where c.id = ${before.connection.id} and c.tenant_id is null and not exists (select 1 from platform.ai_task_routes r where r.connection_id = c.id)`;
  }
}

/** Removes the provider that serves "Standard" first, with its models. */
export async function removePrimaryChat(tx: Tx): Promise<void> {
  const before = await primaryChat(tx);
  if (before) await tx`delete from platform.ai_connections where id = ${before.connection.id} and tenant_id is null`;
}
