/** Speech recognition, Azure AI Speech and ElevenLabs. */
import { VENDOR_NAMES } from "../ai-catalog.js";
import { ProviderError } from "../web-search.js";
import { Caller, Server, outbound, v1, bearer, serverBase } from "./net.js";
import type { ModelOption } from "./models.js";
import type { AiVoiceOption } from "./voices.js";
import { unreadBody } from "../ignored.js";

// ── Speech recognition ──

/** Half a second of silence as WAV: enough to check a speech server answers and accepts the key. */
export function silence(): Buffer {
  const samples = 8000;
  const b = Buffer.alloc(44 + samples * 2);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + samples * 2, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24);
  b.writeUInt32LE(32000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(samples * 2, 40);
  return b;
}

export const PLAIN_TEXT_MODEL = /^gpt-.*transcribe/i;
export class FormatRefused extends Error {}

/** One transcription request as the portal's WhisperHttpTranscription makes it. */
export async function transcribeOnce(caller: Caller, c: Server & { model: string }, timed: boolean): Promise<void> {
  const mistral = c.vendor === "mistral";
  const form = new FormData();
  form.set("file", new Blob([new Uint8Array(silence())], { type: "audio/mpeg" }), "silence.wav");
  form.set("model", c.model);
  if (!mistral) {
    form.set("language", "en");
    form.set("response_format", timed ? "verbose_json" : "json");
  }
  if (timed) form.append("timestamp_granularities[]", "segment");
  const res = await outbound(caller, `${v1(serverBase(caller.urls, c))}/audio/transcriptions`, {
    method: "POST",
    headers: bearer(c.apiKey),
    body: form,
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    if (res.status === 400 && /response_format|verbose_json|timestamp/i.test(detail))
      throw new FormatRefused(`transcription failed: ${res.status} ${detail}`);
    throw new Error(`transcription failed: ${res.status} ${detail}`);
  }
  await res.json();
}

/** The server transcribes a moment of silence with this key and model (the portal's checkTranscription). */
export async function checkTranscription(caller: Caller, c: Server & { model: string }): Promise<void> {
  const timed = c.vendor === "mistral" || !PLAIN_TEXT_MODEL.test(c.model);
  try {
    try {
      await transcribeOnce(caller, c, timed);
    } catch (err) {
      if (timed && c.vendor !== "mistral" && err instanceof FormatRefused) await transcribeOnce(caller, c, false);
      else throw err;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const status = Number(/transcription failed: (\d{3})/.exec(message)?.[1] ?? 0);
    throw new ProviderError(
      VENDOR_NAMES[c.vendor],
      status,
      status ? message.replace(/^transcription failed: /, "") : `the server could not be reached: ${message}`,
    );
  }
}

// ── Azure AI Speech (the portal's ai/azure-speech.ts) ──

export const AZURE = "Azure AI Speech";

/** The hosts of a region or a resource. */
export function azureHosts(endpoint: string | null): { tts: string; token: string; voices: string } {
  if (!endpoint)
    throw new ProviderError(
      AZURE,
      400,
      "the provider needs its region's address, e.g. https://westeurope.api.cognitive.microsoft.com",
    );
  const url = new URL(endpoint);
  const resource =
    url.hostname.endsWith(".cognitiveservices.azure.com") || !/\.(microsoft|azure)\.com$/.test(url.hostname);
  if (resource) {
    const base = `${url.protocol}//${url.host}`;
    return {
      tts: `${base}/tts/cognitiveservices/v1`,
      token: `${base}/sts/v1.0/issueToken`,
      voices: `${base}/tts/cognitiveservices/voices/list`,
    };
  }
  const region = url.hostname.split(".")[0]!;
  return {
    tts: `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`,
    token: `https://${region}.api.cognitive.microsoft.com/sts/v1.0/issueToken`,
    voices: `https://${region}.tts.speech.microsoft.com/cognitiveservices/voices/list`,
  };
}

/** The headers that carry an Azure Speech key; none without a key. */
export const azureKey = (c: { apiKey: string | null }): Record<string, string> =>
  c.apiKey ? { "ocp-apim-subscription-key": c.apiKey } : {};

/** One call to Azure Speech with the caller's TLS and a timeout; an answer other than 2xx is a ProviderError. */
export async function azureCall(caller: Caller, url: string, init: RequestInit, timeoutMs = 60_000): Promise<Response> {
  let res: Response;
  try {
    res = await outbound(caller, url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    throw new ProviderError(
      AZURE,
      0,
      `the server could not be reached: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!res.ok)
    throw new ProviderError(
      AZURE,
      res.status,
      (await res.text().catch(unreadBody("ai.speech", ""))).slice(0, 300) || res.statusText,
    );
  return res;
}

/** The key opens the region: a token is issued (free). */
export async function checkAzure(caller: Caller, c: { endpoint: string | null; apiKey: string | null }): Promise<void> {
  await azureCall(
    caller,
    azureHosts(c.endpoint).token,
    { method: "POST", headers: { ...azureKey(c), "content-type": "application/x-www-form-urlencoded" } },
    15_000,
  );
}

export const escapeXml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const voiceLocale = (voice: string) => /^([a-z]{2,3}-[A-Z]{2})-/.exec(voice)?.[1] ?? "en-GB";

export async function azureSpeak(
  caller: Caller,
  c: { endpoint: string | null; apiKey: string | null; voice: string | null },
  text: string,
): Promise<void> {
  const voice = c.voice ?? "en-GB-SoniaNeural";
  const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${voiceLocale(voice)}"><voice name="${escapeXml(voice)}">${escapeXml(text)}</voice></speak>`;
  const res = await azureCall(caller, azureHosts(c.endpoint).tts, {
    method: "POST",
    headers: {
      ...azureKey(c),
      "content-type": "application/ssml+xml",
      "x-microsoft-outputformat": "audio-24khz-48kbitrate-mono-mp3",
      "user-agent": "academy",
    },
    body: ssml,
  });
  if (!(await res.arrayBuffer()).byteLength) throw new ProviderError(AZURE, 502, "the server answered without audio");
}

// ── ElevenLabs (the portal's ai/elevenlabs.ts, its ADR 0436) ──

export const ELEVENLABS = "ElevenLabs";
/** ElevenLabs' usual address; an account with data residency in the EU names its own, https://api.eu.residency.elevenlabs.io. */
export const ELEVENLABS_BASE = "https://api.elevenlabs.io";
/** The output: MP3, 44.1 kHz, 64 kbit/s, as the portal asks for it. */
export const ELEVEN_OUTPUT = "mp3_44100_64";

/** ElevenLabs' address without a trailing slash or /v1: the calls add their own path. */
export const elevenBase = (c: { endpoint: string | null }) =>
  (c.endpoint ?? ELEVENLABS_BASE).replace(/\/$/, "").replace(/\/v1$/, "");
/** The headers that carry an ElevenLabs key; none without a key. */
export const elevenKey = (c: { apiKey: string | null }): Record<string, string> =>
  c.apiKey ? { "xi-api-key": c.apiKey } : {};

/** One call to ElevenLabs with the caller's TLS and a timeout; an answer other than 2xx is a ProviderError. */
export async function elevenCall(
  caller: Caller,
  url: string,
  init: RequestInit,
  timeoutMs = 60_000,
): Promise<Response> {
  let res: Response;
  try {
    res = await outbound(caller, url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    throw new ProviderError(
      ELEVENLABS,
      0,
      `the server could not be reached: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!res.ok)
    throw new ProviderError(
      ELEVENLABS,
      res.status,
      (await res.text().catch(unreadBody("ai.speech", ""))).slice(0, 300) || res.statusText,
    );
  return res;
}

/** The key opens the account: the list of models is read (free), as the portal checks speech recognition. */
export async function checkElevenLabs(
  caller: Caller,
  c: { endpoint: string | null; apiKey: string | null },
): Promise<void> {
  await elevenCall(caller, `${elevenBase(c)}/v1/models`, { headers: elevenKey(c) }, 15_000);
}

/** Models that take the language as a code: all but Multilingual v2, which finds it itself. */
export const takesLanguage = (model: string) => !model.startsWith("eleven_multilingual_v2");

/** Reads a text aloud with the voice; ElevenLabs has no default voice, so one is needed. */
export async function elevenSpeak(
  caller: Caller,
  c: { endpoint: string | null; apiKey: string | null; model: string; voice: string | null },
  text: string,
  language?: string,
): Promise<void> {
  if (!c.voice) throw new ProviderError(ELEVENLABS, 400, "the provider needs a voice to read with");
  const lang = language?.slice(0, 2).toLowerCase();
  const body = { text, model_id: c.model, ...(lang && takesLanguage(c.model) ? { language_code: lang } : {}) };
  const res = await elevenCall(
    caller,
    `${elevenBase(c)}/v1/text-to-speech/${encodeURIComponent(c.voice)}?output_format=${ELEVEN_OUTPUT}`,
    {
      method: "POST",
      headers: { ...elevenKey(c), "content-type": "application/json", accept: "audio/mpeg" },
      body: JSON.stringify(body),
    },
    120_000,
  );
  if (!(await res.arrayBuffer()).byteLength)
    throw new ProviderError(ELEVENLABS, 502, "the server answered without audio");
}

export interface ElevenVoice {
  voice_id?: string;
  name?: string;
  category?: string;
  labels?: Record<string, string>;
  verified_languages?: { language?: string }[];
}

/** A voice made from a person's recording is a real person's (the portal's ADR 0315); the ready-made and generated ones are not. */
export const personVoice = (v: ElevenVoice) =>
  v.category === "cloned" || v.category === "professional" || v.category === "famous";

/** The voices of the account (`/v2/voices`, pages of a hundred, at most ten pages), with their languages. */
export async function elevenVoices(
  caller: Caller,
  c: { endpoint: string | null; apiKey: string | null },
): Promise<AiVoiceOption[]> {
  const out: AiVoiceOption[] = [];
  let token: string | null = null;
  for (let page = 0; page < 10; page++) {
    const res = await elevenCall(
      caller,
      `${elevenBase(c)}/v2/voices?page_size=100${token ? `&next_page_token=${encodeURIComponent(token)}` : ""}`,
      { headers: elevenKey(c) },
      15_000,
    );
    const reply = (await res.json()) as { voices?: ElevenVoice[]; has_more?: boolean; next_page_token?: string | null };
    for (const v of Array.isArray(reply.voices) ? reply.voices : []) {
      if (!v.voice_id) continue;
      const verified = (v.verified_languages ?? [])
        .map((l) => l.language?.slice(0, 2).toLowerCase())
        .filter((l): l is string => !!l && l.length === 2);
      const labelled = v.labels?.language ? [v.labels.language.slice(0, 2).toLowerCase()] : [];
      const languages = [...new Set([...verified, ...labelled])];
      out.push({
        id: v.voice_id,
        ...(v.name ? { label: v.name } : {}),
        ...(languages.length ? { languages } : {}),
        ...(personVoice(v) ? { own: true } : {}),
      });
    }
    if (!reply.has_more || !reply.next_page_token) break;
    token = reply.next_page_token;
  }
  return out;
}

/** Scribe's models for speech recognition (ElevenLabs' models page; scribe_v1 is retired). */
export const ELEVEN_SCRIBE_MODELS = ["scribe_v3", "scribe_v2"];

/** The account's models that read text aloud (`/v1/models`), or Scribe's for recognition. */
export async function elevenModels(
  caller: Caller,
  c: { endpoint: string | null; apiKey: string | null },
  kind: "transcription" | "speech",
): Promise<ModelOption[]> {
  if (kind === "transcription") return ELEVEN_SCRIBE_MODELS.map((id) => ({ id }));
  const res = await elevenCall(caller, `${elevenBase(c)}/v1/models`, { headers: elevenKey(c) }, 15_000);
  const list = (await res.json()) as { model_id?: string; name?: string; can_do_text_to_speech?: boolean }[];
  return (Array.isArray(list) ? list : [])
    .filter((m) => m.model_id && m.can_do_text_to_speech !== false && !m.model_id.startsWith("scribe"))
    .map((m) => ({ id: m.model_id!, ...(m.name ? { label: m.name } : {}) }));
}
