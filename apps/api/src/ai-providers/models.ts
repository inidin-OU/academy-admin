/** Model lists and embeddings (the portal's integrations/models.ts). */
import { LLM_VENDOR_NAMES, type AiVendor, type LlmVendor } from "../ai-catalog.js";
import { ProviderError } from "../web-search.js";
import { Caller, outbound, providerCall, v1, bearer } from "./net.js";
import { elevenModels } from "./speech.js";

// ── Model lists (the portal's integrations/models.ts) ──

export interface ModelOption {
  id: string;
  label?: string;
  created?: string;
}
export interface ListModelsResponse {
  models: ModelOption[];
  listed: boolean;
}

export const LIST_TIMEOUT_MS = 15_000;
export const PAGES = 10;
export const iso = (seconds: unknown) =>
  typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0
    ? new Date(seconds * 1000).toISOString()
    : undefined;
export const isoDate = (s: unknown) =>
  typeof s === "string" && !Number.isNaN(Date.parse(s)) ? new Date(s).toISOString() : undefined;

export function newestFirst(models: ModelOption[]): ModelOption[] {
  const seen = new Set<string>();
  return models
    .filter((m) => m.id && !seen.has(m.id) && (seen.add(m.id), true))
    .sort(
      (a, b) => (b.created ?? "").localeCompare(a.created ?? "") || b.id.localeCompare(a.id, "en", { numeric: true }),
    );
}

export interface OpenAiModel {
  id?: unknown;
  created?: unknown;
  capabilities?: { completion_chat?: unknown; audio_transcription?: unknown };
  deprecation?: unknown;
  archived?: unknown;
}

/** `GET /v1/models` of an OpenAI-compatible API. Null: the server has no such list (only asked of own servers). */
export async function openAiList(
  caller: Caller,
  provider: string,
  base: string,
  apiKey: string | undefined,
  ownServer: boolean,
): Promise<OpenAiModel[] | null> {
  try {
    const r = await providerCall<{ data?: unknown }>(caller, provider, `${v1(base)}/models`, bearer(apiKey), {
      timeoutMs: LIST_TIMEOUT_MS,
    });
    return Array.isArray(r?.data)
      ? (r.data as OpenAiModel[]).filter((m) => m && typeof m.id === "string")
      : ownServer
        ? null
        : [];
  } catch (err) {
    if (ownServer && err instanceof ProviderError && [404, 405, 501].includes(err.status)) return null;
    throw err;
  }
}

export const options = (list: OpenAiModel[]): ModelOption[] =>
  list.map((m) => ({ id: m.id as string, ...(iso(m.created) ? { created: iso(m.created) } : {}) }));
export const OPENAI_CHAT = /^(gpt-|chatgpt-|o\d)/;
export const OPENAI_NOT_CHAT =
  /embedding|whisper|transcribe|tts|audio|realtime|gpt-live|image|dall-e|moderation|search|babbage|davinci|instruct|codex|deep-research|computer-use|-pro\b/;
export const NOT_CHAT = /embed|whisper|transcribe|tts|rerank/i;

export async function anthropicModels(caller: Caller, apiKey: string): Promise<ModelOption[]> {
  const out: ModelOption[] = [];
  let after: string | undefined;
  for (let page = 0; page < PAGES; page++) {
    const r = await providerCall<{
      data?: { id?: unknown; display_name?: unknown; created_at?: unknown }[];
      has_more?: unknown;
      last_id?: unknown;
    }>(
      caller,
      LLM_VENDOR_NAMES.anthropic,
      `${caller.urls.anthropicUrl}/v1/models?limit=1000${after ? `&after_id=${encodeURIComponent(after)}` : ""}`,
      { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      { timeoutMs: LIST_TIMEOUT_MS },
    );
    for (const m of Array.isArray(r?.data) ? r.data : []) {
      if (typeof m?.id !== "string") continue;
      out.push({
        id: m.id,
        ...(typeof m.display_name === "string" ? { label: m.display_name } : {}),
        ...(isoDate(m.created_at) ? { created: isoDate(m.created_at) } : {}),
      });
    }
    if (r?.has_more !== true || typeof r.last_id !== "string") break;
    after = r.last_id;
  }
  return out;
}

export async function geminiModels(caller: Caller, apiKey: string): Promise<ModelOption[]> {
  const out: ModelOption[] = [];
  let token: string | undefined;
  for (let page = 0; page < PAGES; page++) {
    let r: {
      models?: { name?: unknown; displayName?: unknown; supportedGenerationMethods?: unknown }[];
      nextPageToken?: unknown;
    };
    try {
      r = await providerCall(
        caller,
        LLM_VENDOR_NAMES.gemini,
        `${caller.urls.geminiUrl}/v1beta/models?pageSize=1000${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`,
        { "x-goog-api-key": apiKey },
        { timeoutMs: LIST_TIMEOUT_MS },
      );
    } catch (err) {
      if (err instanceof ProviderError && err.status === 400 && err.keyRefused)
        throw new ProviderError(err.provider, 401, err.message, err.code);
      throw err;
    }
    for (const m of Array.isArray(r?.models) ? r.models : []) {
      if (
        typeof m?.name !== "string" ||
        !Array.isArray(m.supportedGenerationMethods) ||
        !m.supportedGenerationMethods.includes("generateContent")
      )
        continue;
      const id = m.name.replace(/^models\//, "");
      if (/embedding|aqa|imagen|veo|-tts|image-generation|native-audio/.test(id)) continue;
      out.push({ id, ...(typeof m.displayName === "string" ? { label: m.displayName } : {}) });
    }
    if (typeof r?.nextPageToken !== "string" || !r.nextPageToken) break;
    token = r.nextPageToken;
  }
  const version = (id: string) => Number(/^gemini-(\d+(?:\.\d+)?)/.exec(id)?.[1] ?? 0);
  const preview = (id: string) => (/preview|exp|latest|-\d{3}$/.test(id) ? 1 : 0);
  return out.sort(
    (a, b) =>
      version(b.id) - version(a.id) ||
      preview(a.id) - preview(b.id) ||
      b.id.localeCompare(a.id, "en", { numeric: true }),
  );
}

/** A vendor's language models, newest first. */
export async function listChatModels(
  caller: Caller,
  s: { vendor: LlmVendor; apiKey?: string; endpoint: string | null },
): Promise<ListModelsResponse> {
  const { urls } = caller;
  switch (s.vendor) {
    case "anthropic":
      return { models: newestFirst(await anthropicModels(caller, s.apiKey ?? "")), listed: true };
    case "gemini":
      return { models: await geminiModels(caller, s.apiKey ?? ""), listed: true };
    case "openai": {
      const list = (await openAiList(caller, LLM_VENDOR_NAMES.openai, urls.openaiUrl, s.apiKey, false)) ?? [];
      return {
        models: newestFirst(
          options(list.filter((m) => OPENAI_CHAT.test(m.id as string) && !OPENAI_NOT_CHAT.test(m.id as string))),
        ),
        listed: true,
      };
    }
    case "mistral": {
      const list = (await openAiList(caller, LLM_VENDOR_NAMES.mistral, urls.mistralUrl, s.apiKey, false)) ?? [];
      return {
        models: newestFirst(
          options(
            list.filter((m) => m.capabilities?.completion_chat === true && !m.deprecation && m.archived !== true),
          ),
        ),
        listed: true,
      };
    }
    case "compatible": {
      const list = await openAiList(caller, new URL(s.endpoint!).host, s.endpoint!, s.apiKey, true);
      return list
        ? { models: newestFirst(options(list.filter((m) => !NOT_CHAT.test(m.id as string)))), listed: true }
        : { models: [], listed: false };
    }
  }
}

/**
 * A provider's embeddings models. OpenAI and Mistral filtered to theirs (when no own address is
 * given, or the address is theirs), an own server all of its models.
 */
export async function listEmbeddingsModels(
  caller: Caller,
  c: { vendor: AiVendor; endpoint: string | null; apiKey?: string },
): Promise<ListModelsResponse> {
  const host = c.endpoint ? new URL(c.endpoint).host : null;
  const api =
    host === "api.openai.com" || (!host && c.vendor === "openai")
      ? "openai"
      : host === "api.mistral.ai" || (!host && c.vendor === "mistral")
        ? "mistral"
        : null;
  const base =
    api === "openai"
      ? caller.urls.openaiUrl
      : api === "mistral"
        ? caller.urls.mistralUrl
        : (c.endpoint ?? caller.urls.openaiUrl);
  const list = await openAiList(caller, "Embeddings", base, c.apiKey, api === null);
  if (!list) return { models: [], listed: false };
  const fits =
    api === "openai"
      ? (id: string) => id.includes("embedding")
      : api === "mistral"
        ? (id: string) => id.includes("embed")
        : () => true;
  return { models: newestFirst(options(list.filter((m) => fits(m.id as string)))), listed: true };
}

export const AZURE_SERVICES: Partial<Record<string, string>> = {
  transcription: "speech-to-text",
  speech: "neural-tts",
  pronunciation: "pronunciation-assessment",
};

/** Speech-to-speech models: OpenAI's realtime and live models; other vendors have none listed. */
export async function voiceModels(
  caller: Caller,
  target: { vendor: AiVendor; apiKey?: string; endpoint: string | null },
): Promise<ListModelsResponse> {
  const { urls } = caller;
  if (target.vendor !== "openai") return { models: [], listed: true };
  const list =
    (await openAiList(caller, LLM_VENDOR_NAMES.openai, target.endpoint ?? urls.openaiUrl, target.apiKey, false)) ?? [];
  return {
    models: newestFirst(
      options(
        list.filter(
          (m) => /^gpt-(realtime|live)/.test(m.id as string) && !/transcribe|whisper|tts/.test(m.id as string),
        ),
      ),
    ),
    listed: true,
  };
}

/** Which listed models fit speech recognition or speech output: by name at OpenAI, by name and capability at Mistral. */
export const audioFits = (vendor: AiVendor, kind: "transcription" | "speech" | "pronunciation" | "voice") =>
  vendor === "openai"
    ? kind === "transcription"
      ? (m: OpenAiModel) => (m.id as string).startsWith("whisper")
      : (m: OpenAiModel) => /tts/.test(m.id as string)
    : (m: OpenAiModel) => {
        const id = m.id as string;
        if (m.deprecation || m.archived === true || /realtime/.test(id)) return false;
        return kind === "transcription"
          ? m.capabilities?.audio_transcription === true || (id.startsWith("voxtral") && !/tts/.test(id))
          : /tts/.test(id);
      };

/** A provider's models for speech recognition, speech output, pronunciation or speech-to-speech (the portal's listAudioModels). */
export async function listAudioModels(
  caller: Caller,
  target: {
    kind: "transcription" | "speech" | "pronunciation" | "voice";
    vendor: AiVendor;
    apiKey?: string;
    endpoint: string | null;
  },
): Promise<ListModelsResponse> {
  const { kind, vendor } = target;
  const { urls } = caller;
  if (vendor === "azure") return { models: AZURE_SERVICES[kind] ? [{ id: AZURE_SERVICES[kind]! }] : [], listed: true };
  if (vendor === "elevenlabs") {
    if (kind !== "transcription" && kind !== "speech") return { models: [], listed: true };
    return {
      models: await elevenModels(caller, { endpoint: target.endpoint, apiKey: target.apiKey ?? null }, kind),
      listed: true,
    };
  }
  if (vendor === "anthropic" || vendor === "gemini" || kind === "pronunciation") return { models: [], listed: true };
  if (kind === "voice") return voiceModels(caller, target);
  if (vendor === "compatible") {
    const list = await openAiList(caller, new URL(target.endpoint!).host, target.endpoint!, target.apiKey, true);
    return list ? { models: newestFirst(options(list)), listed: true } : { models: [], listed: false };
  }
  const base = target.endpoint ?? (vendor === "openai" ? urls.openaiUrl : urls.mistralUrl);
  const list = (await openAiList(caller, LLM_VENDOR_NAMES[vendor], base, target.apiKey, false)) ?? [];
  return { models: newestFirst(options(list.filter(audioFits(vendor, kind)))), listed: true };
}

// ── Embeddings ──

/** The server makes a vector of "ping" with this key and model; returns its dimension (the portal's checkEmbeddings). */
export async function checkEmbeddings(
  caller: Caller,
  opts: { url: string; apiKey?: string; model: string },
): Promise<number> {
  const base = opts.url.replace(/\/$/, "");
  let res: Response;
  try {
    res = await outbound(caller, `${base}${base.endsWith("/v1") ? "" : "/v1"}/embeddings`, {
      method: "POST",
      headers: { "content-type": "application/json", ...bearer(opts.apiKey) },
      body: JSON.stringify({ model: opts.model, input: ["ping"] }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    throw new ProviderError(
      "Embeddings",
      0,
      `the server could not be reached: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const text = await res.text();
  if (!res.ok) throw new ProviderError("Embeddings", res.status, text.slice(0, 300) || res.statusText);
  const reply = JSON.parse(text) as { data?: { embedding: number[] }[] };
  const vector = reply.data?.[0]?.embedding;
  if (reply.data?.length !== 1 || !Array.isArray(vector) || !vector.length)
    throw new ProviderError("Embeddings", 502, "the server answered without a vector for every text");
  return vector.length;
}
