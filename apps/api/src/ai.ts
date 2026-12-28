/**
 * The platform's AI in the AI area: the route registrar, the check of a provider's models with its vendor, and
 * adding or changing a provider. The other routes, the forms and the shared context are in ai/.
 */
import type { FastifyInstance } from "fastify";
import { AuthError } from "./auth.js";
import {
  VENDOR_NAMES,
  aiModelRoles,
  aiRoleKind,
  aiVendorOffers,
  mistralReadsNewerVoices,
  speechOnly,
  type AiChatRole,
  type AiEffort,
  type AiModelRole,
} from "./ai-catalog.js";
import {
  checkAzure,
  checkElevenLabs,
  checkEmbeddings,
  checkLlm,
  checkRealtime,
  checkSpeechOutput,
  checkTranscription,
  keyHint,
  listVoices,
  providerFailure,
} from "./ai-providers.js";
import {
  freeName,
  insertConnection,
  models,
  pruneRoutes,
  removeModel,
  routes,
  saveRoutes,
  setEffort,
  setModel,
  type Tx,
} from "./ai-setup.js";
import { connectionRoutes } from "./ai/connection-routes.js";
import { bad, openAi, scrub, type AiBase, type AiContext, type CheckAll, type Server } from "./ai/context.js";
import { deeplRoutes } from "./ai/deepl-routes.js";
import { listRoutes } from "./ai/list-routes.js";
import { platformAiRoutes } from "./ai/platform-routes.js";
import { priceRoutes } from "./ai/price-routes.js";
import { CreateConnection, IdParams, UpdateConnection, type RolePrice } from "./ai/schemas.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import type { z } from "zod";
import { warnIgnored } from "./ignored.js";

export {
  ApplyListPrice,
  ListPlatformModels,
  ListProviderModels,
  ListVoices,
  SavePlatformAi,
  SavePriceSync,
  SaveRouting,
  UpdateConnection,
} from "./ai/schemas.js";

/** A provider change as the route reads it. */
type ConnectionChange = z.infer<typeof UpdateConnection>;

/** The key and model a check sends with a provider's vendor and address. */
type CheckedModel = { apiKey: string | null; model: string };

/** The check of a provider's models, on the context's caller and embeddings address. */
function checksOf(ctx: AiBase): CheckAll {
  const { caller, embeddingsUrl } = ctx;

  /** A language model answers; a vendor of speech only offers none. */
  async function checkChat(c: Server, key: string | null, role: AiModelRole, model: string): Promise<null> {
    if (speechOnly(c.vendor)) throw bad(`models.${role}: ${VENDOR_NAMES[c.vendor]} offers no language models`);
    await checkLlm(caller, { vendor: c.vendor, apiKey: key ?? undefined, model, baseUrl: c.endpoint ?? undefined });
    return null;
  }

  /** A speech output model reads a sample with the chosen voice; Mistral's older models refuse its newer voices. */
  async function checkSpeech(c: Server, s: Server & CheckedModel, voice: string | null): Promise<null> {
    const { model } = s;
    if (!voice && (c.vendor === "compatible" || speechOnly(c.vendor)))
      throw bad("voice: choose the voice it reads with");
    if (c.vendor === "mistral" && voice && mistralReadsNewerVoices(model) === false) {
      const newer = (
        await listVoices(caller, s).catch(
          warnIgnored("ai.voice-list", "Mistral's voice list can't be read: the voice is checked without it", null),
        )
      )?.voices.find((v) => v.id === voice && !v.moods?.length);
      if (newer)
        throw new AuthError(
          400,
          "voice_needs_newer_model",
          `${model} reads only Mistral's older voices; ${newer.label ?? voice} needs Voxtral TTS 3 (voxtral-mini-tts-3-0)`,
        );
    }
    await checkSpeechOutput(caller, { ...s, voice });
    return null;
  }

  /** One tiny request with the key: the model answers (as the portal's check per role). */
  async function check(
    c: Server,
    key: string | null,
    role: AiModelRole,
    model: string,
    voice: string | null,
  ): Promise<string | null> {
    const kind = aiRoleKind(role);
    const s = { ...c, apiKey: key, model };
    if (kind === "chat") return checkChat(c, key, role, model);
    if (!aiVendorOffers(c.vendor, kind))
      throw bad(
        `models.${role}: ${VENDOR_NAMES[c.vendor]} offers no ${kind === "embeddings" ? "embeddings" : "speech models"} here`,
      );
    if (c.vendor === "azure" && kind !== "speech") {
      await checkAzure(caller, { endpoint: c.endpoint, apiKey: key });
      return null;
    }
    // ElevenLabs' recognition opens with the account's key: its list of models is read (portal ADR 0436).
    if (c.vendor === "elevenlabs" && kind === "transcription") {
      await checkElevenLabs(caller, { endpoint: c.endpoint, apiKey: key });
      return null;
    }
    if (kind === "transcription") return checkTranscription(caller, s).then(() => null);
    if (kind === "voice") return checkRealtime(caller, s).then(() => null);
    if (kind === "speech") return checkSpeech(c, s, voice);
    const dims = await checkEmbeddings(caller, { url: embeddingsUrl(c), apiKey: key ?? undefined, model });
    return `${new URL(embeddingsUrl(c)).host} · ${dims}`;
  }

  /** Checks every model given; the first failure says which role it was. */
  async function checkAll(
    c: Server,
    key: string | null,
    chosen: Partial<Record<AiModelRole, string>>,
    voice: string | null = null,
  ): Promise<string | null> {
    let accountName: string | null = null;
    for (const role of aiModelRoles) {
      const model = chosen[role];
      if (!model) continue;
      try {
        accountName = (await check(c, key, role, model, voice)) ?? accountName;
      } catch (err) {
        const failure = providerFailure(err);
        if (failure instanceof Error)
          failure.message = scrub(failure instanceof AuthError ? `${role}: ${failure.message}` : failure.message, key);
        throw failure;
      }
    }
    return accountName;
  }

  return checkAll;
}

/** The platform's first model of a kind starts serving its task at once: a task with no provider takes this one. */
async function serveFirstOfKind(tx: Tx, id: string, chosen: Partial<Record<AiModelRole, string>>): Promise<void> {
  const current = await routes(tx);
  const hasChat = Object.keys(chosen).some((r) => aiRoleKind(r as AiModelRole) === "chat");
  if (hasChat && !current["chat.default"]?.length) await saveRoutes(tx, { "chat.default": [id] }, false);
  if (chosen.embeddings && !current.embeddings?.length) await saveRoutes(tx, { embeddings: [id] }, false);
  if (chosen.transcription && !current["transcription.media"]?.length)
    await saveRoutes(tx, { "transcription.media": [id] }, false);
  if (chosen.speech && !current["speech.narration"]?.length) await saveRoutes(tx, { "speech.narration": [id] }, false);
  if (chosen.pronunciation && !current["pronunciation.assess"]?.length)
    await saveRoutes(tx, { "pronunciation.assess": [id] }, false);
}

/** Adding a provider, after the lists of models and voices. */
function addConnectionRoute(app: FastifyInstance, ctx: AiContext) {
  const { sql, auth, write, seal, view, endpointOf, given, checkAll } = ctx;

  /**
   * A provider in one step: vendor, key, address for an own server, name, and a model per role.
   * Nothing is stored unless every model answered. The platform's first model of a kind starts serving at once.
   */
  app.post("/api/ai/connections", write, async (req, reply) => {
    const body = CreateConnection.parse(req.body);
    const endpoint = await endpointOf(body.vendor, body.endpoint);
    if (body.vendor !== "compatible" && !body.apiKey) throw bad(`apiKey: ${VENDOR_NAMES[body.vendor]} needs a key`);
    const chosen = given(body.models);
    if (!Object.keys(chosen).length) throw bad("models: choose at least one model");
    const sealed = body.apiKey ? seal(body.apiKey) : null;
    const accountName = await checkAll(
      { vendor: body.vendor, endpoint },
      body.apiKey ?? null,
      chosen,
      body.voice ?? null,
    );
    const id = await sql.begin(async (tx) => {
      const id = await insertConnection(tx, {
        name:
          body.name ?? (body.vendor === "compatible" && endpoint ? new URL(endpoint).host : VENDOR_NAMES[body.vendor]),
        vendor: body.vendor,
        sealedKey: sealed,
        keyHint: body.apiKey ? keyHint(body.apiKey) : null,
        endpoint,
        accountName,
        monthlyBudget: body.monthlyBudget ?? null,
      });
      for (const [role, model] of Object.entries(chosen) as [AiModelRole, string][]) {
        await setModel(tx, id, role, model, {
          prices: body.prices?.[role],
          voice: role === "speech" ? body.voice : undefined,
        });
      }
      for (const [role, effort] of Object.entries(body.efforts ?? {}) as [AiChatRole, AiEffort | null][])
        if (chosen[role]) await setEffort(tx, id, role, effort, body.vendor);
      await serveFirstOfKind(tx, id, chosen);
      return id;
    });
    await auth.audit(
      req.staff!.id,
      "ai.connection_added",
      { target: `ai_connection:${id}`, vendor: body.vendor, models: chosen, efforts: body.efforts ?? {} },
      req.ip,
    );
    return reply.code(201).send({ id, ...(await view()) });
  });
}

/**
 * What a change checks with the vendor: the new models, and the kept ones when the key or address changes; the
 * speech model again when only its voice changes. With the voice it reads with.
 */
async function changeChecks(
  sql: Tx,
  id: string,
  body: ConnectionChange,
  chosen: Partial<Record<AiModelRole, string>>,
): Promise<{ toCheck: Partial<Record<AiModelRole, string>>; voice: string | null }> {
  const keep = (await models(sql)).filter((m) => m.connectionId === id);
  const toCheck: Partial<Record<AiModelRole, string>> = { ...chosen };
  if (body.apiKey || body.endpoint !== undefined)
    for (const m of keep) if (body.models?.[m.role] === undefined) toCheck[m.role] = m.model;
  const speechModel = keep.find((m) => m.role === "speech");
  if (body.voice && !toCheck.speech && body.models?.speech !== null && speechModel) toCheck.speech = speechModel.model;
  const voice = body.voice ?? speechModel?.voice ?? null;
  return { toCheck, voice };
}

/** Changing a provider, after adding one. */
function changeConnectionRoute(app: FastifyInstance, ctx: AiContext) {
  const { sql, auth, write, seal, opened, view, load, endpointOf, given, checkAll } = ctx;

  /** Name, key, address, budget, and models per role (null removes one); new models are checked first. */
  app.patch<{ Params: { id: string } }>("/api/ai/connections/:id", write, async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = UpdateConnection.parse(req.body);
    const c = await load(sql, id);
    const endpoint = body.endpoint === undefined ? c.endpoint : await endpointOf(c.vendor, body.endpoint);
    const chosen = given(body.models);
    const { toCheck, voice } = await changeChecks(sql, id, body, chosen);
    const checking = Object.keys(toCheck).length > 0;
    const key = body.apiKey ?? (checking ? opened(c) : null);
    const sealed = body.apiKey ? seal(body.apiKey) : c.apiKey;
    const accountName = await checkAll({ vendor: c.vendor, endpoint }, key, toCheck, voice);
    await sql.begin(async (tx) => {
      const newName = body.name ? await freeName(tx, body.name, id) : c.name;
      const hint = body.apiKey ? keyHint(body.apiKey) : c.keyHint;
      const budget = body.monthlyBudget === undefined ? c.monthlyBudgetEur : body.monthlyBudget;
      await tx`
        update platform.ai_connections set name = ${newName}, endpoint = ${endpoint}, api_key = ${sealed}, key_hint = ${hint}, monthly_budget_eur = ${budget},
          account_name = coalesce(${accountName}, account_name), checked_at = case when ${checking}::boolean then now() else checked_at end,
          check_error = case when ${checking}::boolean then null else check_error end, updated_by = null, updated_at = now()
        where id = ${id} and tenant_id is null`;
      for (const [role, model] of Object.entries(body.models ?? {}) as [AiModelRole, string | null][]) {
        if (model === null) await removeModel(tx, id, role);
        else {
          await setModel(tx, id, role, model, {
            prices: body.prices?.[role],
            voice: role === "speech" ? body.voice : undefined,
          });
        }
      }
      if (body.voice && body.models?.speech === undefined)
        await tx`update platform.ai_models set voice = ${body.voice} where connection_id = ${id} and role = 'speech' and tenant_id is null`;
      for (const [role, p] of Object.entries(body.prices ?? {}) as [AiModelRole, NonNullable<RolePrice>][]) {
        if (body.models?.[role] !== undefined) continue;
        await tx`update platform.ai_models set input_price = ${p.input}, output_price = ${p.output} where connection_id = ${id} and role = ${role} and tenant_id is null`;
        if (p.cacheRead !== undefined)
          await tx`update platform.ai_models set cache_read_price = ${p.cacheRead} where connection_id = ${id} and role = ${role} and tenant_id is null`;
        if (p.cacheWrite !== undefined)
          await tx`update platform.ai_models set cache_write_price = ${p.cacheWrite} where connection_id = ${id} and role = ${role} and tenant_id is null`;
      }
      for (const [role, effort] of Object.entries(body.efforts ?? {}) as [AiChatRole, AiEffort | null][])
        await setEffort(tx, id, role, effort, c.vendor);
      await pruneRoutes(tx);
    });
    await auth.audit(
      req.staff!.id,
      "ai.connection_changed",
      {
        target: `ai_connection:${id}`,
        changed: Object.keys(body)
          .filter((k) => k !== "apiKey")
          .concat(body.apiKey ? ["key"] : []),
        models: body.models ?? {},
        ...(body.efforts ? { efforts: body.efforts } : {}),
      },
      req.ip,
    );
    return view();
  });
}

/**
 * The platform's AI in the AI area (the portal's /v1/operator/ai, /v1/operator/platform-ai and
 * /v1/operator/deepl, ADR 0109, 0110, 0237, 0238): its providers with a key and a model per role,
 * per task the providers in order, its switch, what each provider served, and the platform's DeepL
 * key. Every model is checked with the vendor before anything is stored; keys are sealed with the
 * console's own key (portal ADR 0442) and never shown again (only their start and end).
 *
 * How long the portal takes to notice: its AI router keeps a scope's set-up for a minute on each
 * node (AiRouter, TTL 60 s) and forgets it at once only on the node that changed it, which the
 * console can't reach; so a change here serves in the portal within a minute. Its list of a
 * provider's voices is kept for an hour per provider (providerVoices), forgotten only after a
 * change in the portal: a new key or address here reaches the voice lists within an hour. DeepL's
 * key it reads for every translation.
 */
export function aiRoutes(app: FastifyInstance, db: Db, config: Config) {
  const base = openAi(db, config);
  const ctx: AiContext = { ...base, checkAll: checksOf(base) };
  const { read, view } = ctx;

  app.get("/api/ai", read, view);
  priceRoutes(app, ctx);
  listRoutes(app, ctx);
  addConnectionRoute(app, ctx);
  changeConnectionRoute(app, ctx);
  connectionRoutes(app, ctx);
  platformAiRoutes(app, ctx);
  deeplRoutes(app, ctx);
}
