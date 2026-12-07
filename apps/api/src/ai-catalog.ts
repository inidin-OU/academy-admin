/*
 * The words of the portal's AI set-up (its ADR 0109, 0110, 0114, 0202), copied from its contracts
 * (ai-connections.ts, ai-video.ts, languages.ts): the vendors, the roles of a provider's models, the
 * tasks and which role each needs. The portal checks the rows the console writes against these, so
 * change them only together with the portal.
 */

export const llmVendors = ["anthropic", "openai", "mistral", "gemini", "compatible"] as const;
export type LlmVendor = (typeof llmVendors)[number];
/**
 * The language model vendors, Azure AI Speech for speech only, and ElevenLabs for speech
 * recognition and speech output (the portal's ADR 0202, 0436).
 */
export const speechOnlyVendors = ["azure", "elevenlabs"] as const;
export type SpeechOnlyVendor = (typeof speechOnlyVendors)[number];
export const aiVendors = [...llmVendors, ...speechOnlyVendors] as const;
export type AiVendor = (typeof aiVendors)[number];

/** A vendor of speech only, without language models: Azure AI Speech and ElevenLabs (the portal's speechOnly). */
export const speechOnly = (vendor: AiVendor): vendor is SpeechOnlyVendor =>
  (speechOnlyVendors as readonly string[]).includes(vendor);

export const aiModelKinds = ["chat", "embeddings", "transcription", "speech", "pronunciation", "voice"] as const;
export type AiModelKind = (typeof aiModelKinds)[number];
export const aiModelRoles = [
  "reasoning",
  "standard",
  "fast",
  "embeddings",
  "transcription",
  "speech",
  "pronunciation",
  "voice",
] as const;
export type AiModelRole = (typeof aiModelRoles)[number];
export type AiChatRole = "reasoning" | "standard" | "fast";

export const aiChatRoles = ["reasoning", "standard", "fast"] as const;

/**
 * How hard a language model thinks (the portal's ADR 0416): per model, and per task above it; null
 * is the platform default (the portal's AI_EFFORT, medium). Anthropic takes it as its effort,
 * OpenAI's reasoning models as their reasoning effort (xhigh and max as high); the others ignore it.
 */
export const aiEfforts = ["low", "medium", "high", "xhigh", "max"] as const;
export type AiEffort = (typeof aiEfforts)[number];

export const aiRoleKind = (role: AiModelRole): AiModelKind =>
  role === "reasoning" || role === "standard" || role === "fast" ? "chat" : role;

/** Who offers what besides language models (the portal's aiVendorOffers). */
export const aiVendorOffers = (vendor: AiVendor, kind: AiModelKind): boolean => {
  if (vendor === "azure") return kind === "transcription" || kind === "speech" || kind === "pronunciation";
  if (vendor === "elevenlabs") return kind === "transcription" || kind === "speech";
  if (kind === "pronunciation") return false;
  if (kind === "voice") return vendor === "openai";
  return kind === "chat" || vendor === "openai" || vendor === "mistral" || vendor === "compatible";
};

/** The text roles a provider without the wanted one answers with, in order. */
export const AI_ROLE_STANDINS: Record<AiChatRole, AiChatRole[]> = {
  reasoning: ["reasoning", "standard", "fast"],
  standard: ["standard", "reasoning", "fast"],
  fast: ["fast", "standard", "reasoning"],
};

export const aiPurposes = [
  "chat.default",
  "chat.companion",
  "chat.memory",
  "chat.practice",
  "chat.flashcards",
  "chat.translate",
  "chat.safety",
  "chat.knowledge",
  "chat.knowledge_answer",
  "chat.course",
  "chat.assist",
  "chat.canvas",
  "chat.studio.plan",
  "chat.studio.draft",
  "chat.studio.check",
  "chat.studio.second_check",
  "chat.studio.third_check",
  "chat.studio.blocks",
  "chat.studio.block_check",
  "embeddings",
  "transcription.media",
  "transcription.live",
  "transcription.dictation",
  "transcription.dialog",
  "transcription.realtime",
  "speech.narration",
  "speech.companion",
  "speech.assistant",
  "speech.lesson",
  "pronunciation.assess",
  "voice.agent",
  "lab.workplace",
] as const;
export type AiPurpose = (typeof aiPurposes)[number];
export type AiSpeechPurpose = Extract<AiPurpose, `speech.${string}`>;

/** The kind of model each task needs. */
export const AI_PURPOSE_ROLE: Record<AiPurpose, AiModelRole> = {
  "chat.default": "standard",
  "chat.companion": "standard",
  "chat.memory": "fast",
  "chat.practice": "standard",
  "chat.flashcards": "fast",
  "chat.translate": "fast",
  "chat.safety": "fast",
  "chat.knowledge": "standard",
  "chat.knowledge_answer": "standard",
  "chat.course": "reasoning",
  "chat.assist": "standard",
  "chat.canvas": "standard",
  "chat.studio.plan": "reasoning",
  "chat.studio.draft": "fast",
  "chat.studio.check": "reasoning",
  "chat.studio.second_check": "reasoning",
  "chat.studio.third_check": "reasoning",
  "chat.studio.blocks": "standard",
  "chat.studio.block_check": "reasoning",
  embeddings: "embeddings",
  "transcription.media": "transcription",
  "transcription.live": "transcription",
  "transcription.dictation": "transcription",
  "transcription.dialog": "transcription",
  "transcription.realtime": "transcription",
  "speech.narration": "speech",
  "speech.companion": "speech",
  "speech.assistant": "speech",
  "speech.lesson": "speech",
  "pronunciation.assess": "pronunciation",
  "voice.agent": "voice",
  // The workplace lab's agent (portal ADR 0550): it names standard, fast or reasoning per call.
  "lab.workplace": "standard",
};

/** Whose providers a task without its own takes; tasks left out take only their own. */
export const AI_PURPOSE_DEFAULT: Partial<Record<AiPurpose, AiPurpose>> = {
  ...Object.fromEntries(
    aiPurposes.filter((p) => /^(chat|lab)\./.test(p) && p !== "chat.default").map((p) => [p, "chat.default"]),
  ),
  // Answers from an organisation's knowledge take the companion's providers while they have none (portal ADR 0509).
  "chat.knowledge_answer": "chat.companion",
  "transcription.live": "transcription.media",
  "transcription.dictation": "transcription.media",
  "transcription.dialog": "transcription.dictation",
  "speech.companion": "speech.narration",
  "speech.assistant": "speech.companion",
  "speech.lesson": "speech.narration",
};

/** Whose providers a task serves with: its own, else its default's, and so on up the defaults. */
export function aiPurposeSource(purpose: AiPurpose, has: (p: AiPurpose) => boolean): AiPurpose | null {
  for (let p: AiPurpose | undefined = purpose; p; p = AI_PURPOSE_DEFAULT[p]) if (has(p)) return p;
  return null;
}

/** Tasks that only ever use their first provider. */
export const AI_SINGLE_PROVIDER: readonly AiPurpose[] = ["embeddings", "speech.narration"];
export const aiPurposeKind = (purpose: AiPurpose): AiModelKind => aiRoleKind(AI_PURPOSE_ROLE[purpose]);
export const MAX_ROUTE_MODELS = 5;

/** The mood each speech task reads in, the first a voice can do. */
export const AI_SPEECH_MOODS: Record<AiSpeechPurpose, string[]> = {
  "speech.narration": ["confident", "calm", "neutral"],
  "speech.companion": ["warm", "cheerful", "happy", "neutral"],
  "speech.assistant": ["calm", "neutral"],
  "speech.lesson": ["calm", "neutral"],
};

/** Mistral's voice when a provider names none: English, neutral. */
export const MISTRAL_DEFAULT_VOICE = "en_paul";

/** Whether a Mistral speech model reads the newer voices (Voxtral 3); null: the name doesn't say. */
export function mistralReadsNewerVoices(model: string): boolean | null {
  const m = model.toLowerCase();
  if (/tts-3|tts-v3|-3-\d|-3$/.test(m)) return true;
  if (/latest/.test(m)) return null;
  return false;
}

/** The voices a provider's speech model can read with: for Mistral's older models only the older voices. */
export function voicesForModel<V extends { moods?: string[] }>(
  vendor: AiVendor,
  model: string | null,
  voices: V[],
): V[] {
  if (vendor !== "mistral" || !model || mistralReadsNewerVoices(model) !== false) return voices;
  return voices.filter((v) => v.moods?.length);
}

export const VENDOR_NAMES: Record<AiVendor, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  mistral: "Mistral AI",
  azure: "Azure AI Speech",
  elevenlabs: "ElevenLabs",
  gemini: "Google Gemini",
  compatible: "Own server",
};

/** Brand names in the language model checks' messages (the portal's LLM_VENDOR_NAMES). */
export const LLM_VENDOR_NAMES: Record<LlmVendor, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  mistral: "Mistral AI",
  gemini: "Google Gemini",
  compatible: "OpenAI-compatible server",
};

/** Each vendor's model when a save names none. */
export const llmDefaultModels: Record<Exclude<LlmVendor, "compatible">, string> = {
  anthropic: "claude-opus-5-5",
  openai: "gpt-5",
  mistral: "mistral-large-latest",
  gemini: "gemini-2.5-pro",
};

/** The portal's languages in use, and how Mistral reads each (the others read them all). */
export const locales = ["en", "de", "fr", "es", "it", "et"] as const;
const MISTRAL_SPEECH: Record<string, "voices" | "own_voice" | false> = {
  en: "voices",
  de: "voices",
  fr: "voices",
  es: "voices",
  it: "voices",
  nl: "voices",
  pl: "voices",
  pt: "voices",
  ro: "voices",
  hu: "voices",
  bg: "own_voice",
  hr: "own_voice",
  cs: "own_voice",
  da: "own_voice",
  fi: "own_voice",
  el: "own_voice",
  lv: "own_voice",
  sk: "own_voice",
  sl: "own_voice",
  sv: "own_voice",
  et: false,
  lt: false,
};

/** Whether a speech provider reads a language aloud (the portal's readsAloud, ADR 0238). */
export function readsAloud(vendor: string, language: string, voiceLanguages?: readonly string[] | null): boolean {
  const code = language.slice(0, 2).toLowerCase();
  if (vendor === "openai" || vendor === "azure" || vendor === "elevenlabs" || vendor === "compatible") return true;
  if (vendor !== "mistral") return false;
  const mistral = code in MISTRAL_SPEECH ? MISTRAL_SPEECH[code] : "own_voice";
  return mistral === "voices" || (mistral === "own_voice" && !!voiceLanguages?.includes(code));
}
