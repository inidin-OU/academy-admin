/**
 * The one-step set-up of the platform's language model (the portal's /v1/operator/platform-ai): the companion's
 * vendor, key and model, and the platform's AI switch.
 */
import type { FastifyInstance } from "fastify";
import { AuthError } from "../auth.js";
import { LLM_VENDOR_NAMES, llmDefaultModels, speechOnly } from "../ai-catalog.js";
import {
  checkLlm,
  checkServerEndpoint,
  keyHint,
  listChatModels,
  providerFailure,
  type ListModelsResponse,
} from "../ai-providers.js";
import { primaryChat, removePrimaryChat, saveScopeSettings, scopeSettings, setPrimaryChat } from "../ai-setup.js";
import { bad, scrub, type AiContext } from "./context.js";
import { ListPlatformModels, SavePlatformAi } from "./schemas.js";

/** What the platform's AI is set to: with its sealed key for the routes, and without it for the page. */
function platformState(sql: AiContext["sql"]) {
  async function platformAi() {
    const [first, settings, [kept]] = await Promise.all([
      primaryChat(sql),
      scopeSettings(sql),
      sql<{ updatedAt: Date }[]>`select updated_at from platform.ai_scope_settings where tenant_id is null`,
    ]);
    if (!first && !kept)
      return {
        enabled: false,
        vendor: null,
        model: null,
        endpoint: null,
        keyHint: null,
        configured: false,
        updatedAt: null,
        apiKey: null,
      };
    const times = [first?.connection.updatedAt, kept?.updatedAt].filter((d): d is Date => Boolean(d));
    const vendor = first && !speechOnly(first.connection.vendor) ? first.connection.vendor : null;
    return {
      enabled: settings.enabled,
      vendor,
      model: first?.model.model ?? null,
      endpoint: first?.connection.endpoint ?? null,
      keyHint: first?.connection.keyHint || null,
      configured: Boolean(vendor && (vendor === "compatible" || first?.connection.apiKey)),
      updatedAt: times.sort((a, b) => b.getTime() - a.getTime())[0]!.toISOString(),
      apiKey: first?.connection.apiKey ?? null,
    };
  }
  const platformView = async () => {
    const { apiKey: _sealed, ...shown } = await platformAi();
    return { platformAi: shown };
  };
  return { platformAi, platformView };
}

/** The platform AI's routes, after the routing. */
export function platformAiRoutes(app: FastifyInstance, ctx: AiContext) {
  const { config, sql, auth, read, write, caller, seal, open } = ctx;
  const { platformAi, platformView } = platformState(sql);

  app.get("/api/ai/platform", read, platformView);

  /** The models the platform's key may use as the companion's language model (the stored key without a new one, as when saving). */
  app.post("/api/ai/platform/models", write, async (req): Promise<ListModelsResponse> => {
    const body = ListPlatformModels.parse(req.body ?? {});
    const { vendor } = body;
    if (!vendor) throw bad("vendor: Required");
    let endpoint: string | null = null;
    if (vendor === "compatible") {
      if (!body.endpoint) throw bad("endpoint: an own server needs its address");
      endpoint = await checkServerEndpoint(body.endpoint, config.production);
    }
    const before = await platformAi();
    const sameServer = before.vendor === vendor && (vendor !== "compatible" || before.endpoint === endpoint);
    const key = body.apiKey ?? (sameServer && before.apiKey ? open(before.apiKey) : undefined);
    if (vendor !== "compatible" && !key) throw bad(`apiKey: ${LLM_VENDOR_NAMES[vendor]} needs a key`);
    try {
      return await listChatModels(caller, { vendor, apiKey: key, endpoint });
    } catch (err) {
      const failure = providerFailure(err);
      if (failure instanceof Error) failure.message = scrub(failure.message, key);
      throw failure;
    }
  });

  /**
   * Switches the platform's AI on or off and, with a vendor, sets the model serving "Standard" first:
   * checked with one tiny request first, the key sealed. Without a new key the stored one is used
   * again, for the same vendor (and the same address for an own server).
   */
  app.put("/api/ai/platform", write, async (req) => {
    const body = SavePlatformAi.parse(req.body);
    const before = await platformAi();
    const { vendor } = body;
    if (vendor) {
      let endpoint: string | null = null;
      if (vendor === "compatible") {
        if (!body.endpoint) throw bad("endpoint: an own server needs its address");
        if (!body.model) throw bad("model: an own server needs the model's name");
        endpoint = await checkServerEndpoint(body.endpoint, config.production);
      }
      const sameServer = before.vendor === vendor && (vendor !== "compatible" || before.endpoint === endpoint);
      const key = body.apiKey ?? (sameServer && before.apiKey ? open(before.apiKey) : undefined);
      if (vendor !== "compatible" && !key) throw bad(`apiKey: ${LLM_VENDOR_NAMES[vendor]} needs a key`);
      const model = body.model ?? (vendor === "compatible" ? "" : llmDefaultModels[vendor]);
      try {
        await checkLlm(caller, { vendor, apiKey: key, model, baseUrl: endpoint ?? undefined });
      } catch (err) {
        const failure = providerFailure(err);
        if (failure instanceof Error) failure.message = scrub(failure.message, key);
        throw failure;
      }
      const sealed = key ? seal(key) : null;
      await sql.begin(async (tx) => {
        await setPrimaryChat(tx, { vendor, sealedKey: sealed, keyHint: key ? keyHint(key) : null, endpoint, model });
        await saveScopeSettings(tx, { enabled: body.enabled });
      });
    } else {
      if (body.enabled && !before.configured)
        throw new AuthError(409, "platform_ai_not_configured", "choose a vendor and enter its key first");
      await saveScopeSettings(sql, { enabled: body.enabled });
    }
    const after = await platformView();
    await auth.audit(
      req.staff!.id,
      "platform_ai_changed",
      { enabled: after.platformAi.enabled, vendor: after.platformAi.vendor, model: after.platformAi.model },
      req.ip,
    );
    return after;
  });

  /** Removes the companion's model and key; the platform's AI is off until a new one is set. */
  app.delete("/api/ai/platform", write, async (req) => {
    await sql.begin(async (tx) => {
      await removePrimaryChat(tx);
      await saveScopeSettings(tx, { enabled: false });
    });
    await auth.audit(req.staff!.id, "platform_ai_removed", {}, req.ip);
    return platformView();
  });
}
