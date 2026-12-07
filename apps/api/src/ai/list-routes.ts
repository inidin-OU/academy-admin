/**
 * What the platform's AI and a provider offer, to choose from in the AI area: the languages the assistants can
 * speak, a key's models and a speech model's voices. Nothing here is stored.
 */
import type { FastifyInstance } from "fastify";
import { aiVendorOffers, locales, speechOnly } from "../ai-catalog.js";
import {
  listAudioModels,
  listChatModels,
  listEmbeddingsModels,
  listVoices,
  providerFailure,
  readsIn,
  type ListAiVoicesResponse,
  type ListModelsResponse,
} from "../ai-providers.js";
import { chainFor, scopeSettings } from "../ai-setup.js";
import { scrub, type AiContext } from "./context.js";
import { ListProviderModels, ListVoices } from "./schemas.js";

/** The routes that list languages, models and voices, after the list prices. */
export function listRoutes(app: FastifyInstance, ctx: AiContext) {
  const { config, sql, read, write, caller, open, serverOf } = ctx;

  /** Which languages the assistants can speak on the platform's AI (ADR 0238): those a provider reading the companion's answers reads. */
  app.get("/api/ai/speech-languages", read, async () => {
    const enabled = (await scopeSettings(sql)).enabled;
    const links = enabled ? await chainFor(sql, "speech.companion") : [];
    const servers = links.map((l) => {
      let key: string | null = null;
      try {
        key = config.consoleKey && l.connection.apiKey ? open(l.connection.apiKey) : null;
      } catch {
        // A key that doesn't open lists no voices.
      }
      return { vendor: l.connection.vendor, endpoint: l.connection.endpoint, apiKey: key };
    });
    const languages = await Promise.all(
      locales.map(async (code) => {
        const vendors = [
          ...new Set(
            (await Promise.all(servers.map(async (s) => ((await readsIn(caller, s, code)) ? s.vendor : null)))).filter(
              (v) => v !== null,
            ),
          ),
        ];
        return { code, reads: !servers.length || vendors.length > 0, vendors };
      }),
    );
    return { speech: servers.length > 0, languages };
  });

  /** The models a key may use, newest first, to pick from: for a new provider, or a stored one with its key. */
  app.post("/api/ai/models/list", write, async (req): Promise<ListModelsResponse> => {
    const body = ListProviderModels.parse(req.body ?? {});
    const { server, key } = await serverOf(body, true);
    const k = key ?? undefined;
    try {
      if (body.kind === "chat") {
        if (speechOnly(server.vendor)) return { models: [], listed: true };
        return await listChatModels(caller, { vendor: server.vendor, apiKey: k, endpoint: server.endpoint });
      }
      if (!aiVendorOffers(server.vendor, body.kind)) return { models: [], listed: true };
      if (body.kind === "embeddings") return await listEmbeddingsModels(caller, { ...server, apiKey: k });
      return await listAudioModels(caller, {
        kind: body.kind,
        vendor: server.vendor,
        apiKey: k,
        endpoint: server.endpoint,
      });
    } catch (err) {
      const failure = providerFailure(err);
      if (failure instanceof Error) failure.message = scrub(failure.message, key);
      throw failure;
    }
  });

  /** The voices a speech output model may read with: for a new provider, or a stored one with its key. */
  app.post("/api/ai/voices/list", write, async (req): Promise<ListAiVoicesResponse> => {
    const body = ListVoices.parse(req.body ?? {});
    const { server, key } = await serverOf(body, false);
    if (!aiVendorOffers(server.vendor, "speech")) return { voices: [], listed: true };
    try {
      return await listVoices(caller, { ...server, apiKey: key });
    } catch (err) {
      const failure = providerFailure(err);
      if (failure instanceof Error) failure.message = scrub(failure.message, key);
      throw failure;
    }
  });
}
