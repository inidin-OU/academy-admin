/** Voices and speech output, speech-to-speech, and DeepL (the portal's ai/audio.ts, ai/realtime.ts, integrations/deepl.ts). */
import {
  AI_SPEECH_MOODS,
  MISTRAL_DEFAULT_VOICE,
  VENDOR_NAMES,
  aiVendorOffers,
  readsAloud,
  voicesForModel,
  type AiSpeechPurpose,
  type AiVendor,
} from "../ai-catalog.js";
import { ProviderError } from "../web-search.js";
import { Caller, Server, outbound, providerCall, v1, bearer, serverBase, nameOf } from "./net.js";
import { azureHosts, azureKey, azureCall, voiceLocale, azureSpeak, elevenSpeak, elevenVoices } from "./speech.js";
import { unreadBody, warnIgnored } from "../ignored.js";

// ── Voices and speech output (the portal's ai/audio.ts) ──

/** One voice a provider offers: its id, a label to show, the languages it reads and its moods. */
export interface AiVoiceOption {
  id: string;
  label?: string;
  languages?: string[];
  moods?: string[];
  tags?: boolean;
  /** A voice made from a real person's recording (ElevenLabs' cloned and professional ones, the portal's ADR 0315). */
  own?: boolean;
}
/** A provider's voices to choose from; `listed` false: a server without a voice list, the voice is typed in. */
export interface ListAiVoicesResponse {
  voices: AiVoiceOption[];
  listed: boolean;
}

/** Mistral's voice list that can't be read: the voice is checked and read without it. */
const voiceListLost = warnIgnored(
  "ai.voice-list",
  "Mistral's voice list can't be read: the voice is checked without it",
  null,
);

/** OpenAI's voices: its API has no list of them. */
export const OPENAI_VOICES = [
  "alloy",
  "ash",
  "ballad",
  "cedar",
  "coral",
  "echo",
  "fable",
  "marin",
  "nova",
  "onyx",
  "sage",
  "shimmer",
  "verse",
];

export const VOXTRAL2 = /^([a-z]{2})_([a-z]+)_([a-z]+)$/;
export const VOXTRAL2_SPEAKER = /^[a-z]{2}_[a-z]+$/;
export const twoLetters = (l: string) => {
  const code = l.toLowerCase().slice(0, 2);
  return code === "gb" ? "en" : code;
};
export const languagesOf = (raw: unknown): string[] =>
  Array.isArray(raw)
    ? [...new Set(raw.filter((l): l is string => typeof l === "string" && l.length >= 2).map(twoLetters))]
    : [];
export const capitalised = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A voice's id: its slug, else its id, else none. */
export const voiceIdOf = (o: { id?: unknown; slug?: unknown }) =>
  typeof o.slug === "string" && o.slug ? o.slug : typeof o.id === "string" && o.id ? o.id : null;

/** An older Mistral voice (language_speaker_mood) joins its speaker: one entry per speaker, with its moods. */
export function addOlderVoice(out: Map<string, AiVoiceOption>, older: RegExpExecArray, languages: string[]): void {
  const key = `${older[1]}_${older[2]}`;
  const speaker = out.get(key) ?? {
    id: key,
    label: capitalised(older[2]!),
    languages: [twoLetters(older[1]!)],
    moods: [],
  };
  speaker.languages = [...new Set([...(speaker.languages ?? []), ...languages])];
  if (!speaker.moods!.includes(older[3]!)) speaker.moods!.push(older[3]!);
  out.set(key, speaker);
}

/** A vendor's list as speakers to choose (Mistral's older voices, one per speaker and mood, become one speaker with its moods). */
export function speakers(raw: unknown[], vendor: AiVendor): AiVoiceOption[] {
  const out = new Map<string, AiVoiceOption>();
  for (const v of raw) {
    if (typeof v === "string") {
      if (v && !out.has(v)) out.set(v, { id: v });
      continue;
    }
    if (!v || typeof v !== "object") continue;
    const o = v as { id?: unknown; slug?: unknown; name?: unknown; languages?: unknown };
    const id = voiceIdOf(o);
    if (!id) continue;
    const languages = languagesOf(o.languages);
    const older = vendor === "mistral" ? VOXTRAL2.exec(id) : null;
    if (older) {
      addOlderVoice(out, older, languages);
      continue;
    }
    if (out.has(id)) continue;
    out.set(id, {
      id,
      ...(typeof o.name === "string" && o.name && o.name !== id ? { label: o.name } : {}),
      ...(languages.length ? { languages } : {}),
      ...(vendor === "mistral" ? { tags: true } : {}),
    });
  }
  for (const v of out.values()) v.moods?.sort();
  return [...out.values()];
}

/** The voice to read with, as the portal's pickVoice chooses it without a listener's wish. */
export function pickVoice(
  vendor: AiVendor,
  providerVoice: string | null,
  catalog: AiVoiceOption[] | null,
  purpose?: AiSpeechPurpose,
): string | null {
  if (vendor !== "mistral") return providerVoice;
  const list = catalog ?? [];
  const find = (id: string) =>
    list.find((v) => v.id === id) ??
    list.find((v) => v.moods?.length && id.startsWith(`${v.id}_`) && v.moods.includes(id.slice(v.id.length + 1)));
  const wanted = providerVoice ?? MISTRAL_DEFAULT_VOICE;
  const speaker = find(wanted);
  if (!speaker) return catalog === null && VOXTRAL2_SPEAKER.test(wanted) ? `${wanted}_neutral` : wanted;
  const moods = purpose ? AI_SPEECH_MOODS[purpose] : ["neutral"];
  if (speaker.moods?.length)
    return `${speaker.id}_${moods.find((m) => speaker.moods!.includes(m)) ?? (speaker.moods.includes("neutral") ? "neutral" : speaker.moods[0]!)}`;
  // Without a task, the mood is neutral: no mark goes before the text.
  return speaker.id;
}

/** Reads one word aloud: OpenAI and own servers answer with the audio, Mistral with it in base64. */
export async function speak(
  caller: Caller,
  c: Server & { model: string; voice: string | null },
  text: string,
): Promise<void> {
  if (c.vendor === "azure") return azureSpeak(caller, c, text);
  if (c.vendor === "elevenlabs") return elevenSpeak(caller, c, text);
  const provider = nameOf(caller.urls, c);
  const body =
    c.vendor === "mistral"
      ? { model: c.model, input: text, response_format: "mp3", ...(c.voice ? { voice_id: c.voice } : {}) }
      : { model: c.model, input: text, response_format: "mp3", voice: c.voice ?? OPENAI_VOICES[0] };
  let res: Response;
  try {
    res = await outbound(caller, `${v1(serverBase(caller.urls, c))}/audio/speech`, {
      method: "POST",
      headers: { "content-type": "application/json", ...bearer(c.apiKey) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    });
  } catch (err) {
    throw new ProviderError(
      provider,
      0,
      `the server could not be reached: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!res.ok) throw new ProviderError(provider, res.status, (await res.text()).slice(0, 300) || res.statusText);
  if ((res.headers.get("content-type") ?? "").includes("application/json")) {
    const reply = (await res.json()) as { audio_data?: unknown };
    if (typeof reply.audio_data !== "string" || !reply.audio_data)
      throw new ProviderError(provider, 502, "the server answered without audio");
    return;
  }
  if (!(await res.arrayBuffer()).byteLength)
    throw new ProviderError(provider, 502, "the server answered without audio");
}

/** The model reads "Hallo." with this key and voice (the portal's checkSpeechOutput). */
export async function checkSpeechOutput(
  caller: Caller,
  c: Server & { model: string; voice: string | null },
): Promise<void> {
  const listed = c.vendor === "mistral" ? ((await listVoices(caller, c).catch(voiceListLost))?.voices ?? null) : null;
  const catalog = listed && voicesForModel(c.vendor, c.model, listed);
  await speak(caller, { ...c, voice: pickVoice(c.vendor, c.voice, catalog) }, "Hallo.");
}

/** Mistral's voices, presets and the workspace's own, page by page (an API that only knows /v1 still answers). */
export async function mistralVoices(caller: Caller, c: Server): Promise<unknown[]> {
  const base = serverBase(caller.urls, c).replace(/\/$/, "").replace(/\/v1$/, "");
  const out: unknown[] = [];
  let token: string | null = null;
  for (let page = 0; page < 10; page++) {
    let reply: { data?: unknown; next_page_token?: unknown };
    try {
      reply = await providerCall(
        caller,
        VENDOR_NAMES.mistral,
        `${base}/v2/audio/voices?page_size=100&type=all${token ? `&page_token=${encodeURIComponent(token)}` : ""}`,
        bearer(c.apiKey),
        { timeoutMs: 15_000 },
      );
    } catch (err) {
      if (page === 0 && err instanceof ProviderError && err.status === 404) {
        const old = await providerCall<{ items?: unknown }>(
          caller,
          VENDOR_NAMES.mistral,
          `${base}/v1/audio/voices?limit=100&type=all`,
          bearer(c.apiKey),
          { timeoutMs: 15_000 },
        );
        return Array.isArray(old?.items) ? old.items : [];
      }
      throw err;
    }
    if (Array.isArray(reply?.data)) out.push(...reply.data);
    if (typeof reply?.next_page_token !== "string" || !reply.next_page_token) break;
    token = reply.next_page_token;
  }
  return out;
}

/** The voices a provider's speech model may read with, sorted by language, then name (the portal's listVoices). */
export async function listVoices(caller: Caller, c: Server): Promise<ListAiVoicesResponse> {
  const byName = (a: AiVoiceOption, b: AiVoiceOption) => (a.label ?? a.id).localeCompare(b.label ?? b.id);
  if (c.vendor === "openai" && !c.endpoint) return { voices: OPENAI_VOICES.map((id) => ({ id })), listed: true };
  if (c.vendor === "elevenlabs") {
    // Voices without a language last, as below.
    const lang = (v: AiVoiceOption) => v.languages?.[0];
    const voices = (await elevenVoices(caller, c)).sort(
      (a, b) =>
        (lang(a) === undefined ? 1 : 0) - (lang(b) === undefined ? 1 : 0) ||
        (lang(a) ?? "").localeCompare(lang(b) ?? "") ||
        byName(a, b),
    );
    return { voices, listed: true };
  }
  if (c.vendor === "azure") {
    const res = await azureCall(caller, azureHosts(c.endpoint).voices, { headers: azureKey(c) }, 15_000);
    const list = (await res.json()) as {
      ShortName?: string;
      LocalName?: string;
      DisplayName?: string;
      Locale?: string;
    }[];
    const voices = (Array.isArray(list) ? list : [])
      .filter((v) => v.ShortName)
      .map((v) => ({
        id: v.ShortName!,
        label: `${v.LocalName ?? v.DisplayName ?? v.ShortName} (${v.Locale ?? voiceLocale(v.ShortName!)})`,
        languages: [(v.Locale ?? voiceLocale(v.ShortName!)).slice(0, 2)],
      }));
    return {
      voices: voices.sort((a, b) => (a.languages[0] ?? "").localeCompare(b.languages[0] ?? "") || byName(a, b)),
      listed: true,
    };
  }
  let raw: unknown[] | undefined;
  if (c.vendor === "mistral") raw = await mistralVoices(caller, c);
  else {
    let reply: { items?: unknown; data?: unknown; voices?: unknown };
    try {
      reply = await providerCall(
        caller,
        nameOf(caller.urls, c),
        `${v1(serverBase(caller.urls, c))}/audio/voices`,
        bearer(c.apiKey),
        { timeoutMs: 15_000 },
      );
    } catch (err) {
      if (c.vendor === "compatible" && err instanceof ProviderError && [404, 405, 501].includes(err.status))
        return { voices: [], listed: false };
      throw err;
    }
    raw = [reply?.items, reply?.data, reply?.voices].find(Array.isArray) as unknown[] | undefined;
    if (!raw) return c.vendor === "compatible" ? { voices: [], listed: false } : { voices: [], listed: true };
  }
  const voices = speakers(raw, c.vendor);
  const lang = (v: AiVoiceOption) => v.languages?.[0];
  const byLanguage = (a: AiVoiceOption, b: AiVoiceOption) =>
    (lang(a) === undefined ? 1 : 0) - (lang(b) === undefined ? 1 : 0) || (lang(a) ?? "").localeCompare(lang(b) ?? "");
  return { voices: voices.sort((a, b) => byLanguage(a, b) || byName(a, b)), listed: true };
}

/**
 * Whether a provider reads a language aloud (the portal's readsIn, ADR 0238): only Mistral's voice
 * list is asked, and only for a language it reads with an own voice.
 */
export async function readsIn(caller: Caller, link: Server, language: string): Promise<boolean> {
  if (link.vendor !== "mistral" || readsAloud("mistral", language)) return readsAloud(link.vendor, language);
  if (!readsAloud("mistral", language, [language.slice(0, 2).toLowerCase()])) return false;
  const voices = (await listVoices(caller, link).catch(voiceListLost))?.voices ?? [];
  return readsAloud(
    "mistral",
    language,
    voices.flatMap((v) => v.languages ?? []),
  );
}

// ── Speech-to-speech (the portal's ai/realtime.ts) ──

/** A speech-to-speech model answers with this key: a session of ten seconds is minted (it costs nothing until used). */
export async function checkRealtime(caller: Caller, c: Server & { model: string }): Promise<void> {
  if (!aiVendorOffers(c.vendor, "voice"))
    throw new ProviderError(VENDOR_NAMES[c.vendor], 400, "speech-to-speech comes from OpenAI Realtime");
  const name = nameOf(caller.urls, c);
  let res: Response;
  try {
    res = await outbound(caller, `${v1(serverBase(caller.urls, c))}/realtime/client_secrets`, {
      method: "POST",
      headers: { "content-type": "application/json", ...bearer(c.apiKey) },
      body: JSON.stringify({
        expires_after: { anchor: "created_at", seconds: 10 },
        session: {
          type: "realtime",
          model: c.model,
          instructions: "Check.",
          audio: {
            input: {
              transcription: { model: "gpt-transcribe", language: "en" },
              turn_detection: { type: "semantic_vad", eagerness: "low" },
              noise_reduction: { type: "near_field" },
            },
            output: { voice: "marin" },
          },
        },
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    throw new ProviderError(
      name,
      0,
      `the server could not be reached: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!res.ok)
    throw new ProviderError(
      name,
      res.status,
      (await res.text().catch(unreadBody("ai.voice", ""))).slice(0, 300) || res.statusText,
    );
  const reply = (await res.json()) as { value?: string };
  if (!reply.value) throw new ProviderError(VENDOR_NAMES.openai, 502, "the server answered without a client secret");
}

// ── DeepL (the portal's integrations/deepl.ts) ──

/** DeepL answers its usage with this key: free keys (":fx") at api-free.deepl.com unless an address is configured. */
export async function checkDeepl(caller: Caller, deeplUrl: string | null, apiKey: string): Promise<void> {
  const base = deeplUrl ?? (apiKey.trim().endsWith(":fx") ? "https://api-free.deepl.com" : "https://api.deepl.com");
  await providerCall(caller, "DeepL", `${base}/v2/usage`, { authorization: `DeepL-Auth-Key ${apiKey}` });
}
