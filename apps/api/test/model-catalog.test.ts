// Covers the website assistant's model lists from LiteLLM's price file (migration 0028), including the case “keeps the vendors' own models in the four modes, in euros, and leaves out the rest”.
import { describe, expect, it } from "vitest";
import { parseCatalog } from "../src/litellm.js";
import { offersFor } from "../src/model-catalog.js";

/** A slice of LiteLLM's price file as it reads in November 2026, in dollars per unit. */
const FILE = {
  sample_spec: { mode: "chat" },
  "claude-sonnet-5-5": {
    litellm_provider: "anthropic",
    mode: "chat",
    input_cost_per_token: 2e-6,
    output_cost_per_token: 1e-5,
    cache_read_input_token_cost: 1e-7,
    supports_reasoning: true,
  },
  "claude-opus-4-5-20251101": {
    litellm_provider: "anthropic",
    mode: "chat",
    input_cost_per_token: 5e-6,
    output_cost_per_token: 2.5e-5,
  },
  "claude-opus-4-5": {
    litellm_provider: "anthropic",
    mode: "chat",
    input_cost_per_token: 5e-6,
    output_cost_per_token: 2.5e-5,
  },
  "bedrock/anthropic.claude-x": {
    litellm_provider: "bedrock",
    mode: "chat",
    input_cost_per_token: 1e-6,
    output_cost_per_token: 1e-6,
  },
  "gpt-6.1-sol": {
    litellm_provider: "openai",
    mode: "chat",
    input_cost_per_token: "0.000002",
    output_cost_per_token: 1e-5,
  },
  "gpt-5-search-api": {
    litellm_provider: "openai",
    mode: "chat",
    input_cost_per_token: 1e-6,
    output_cost_per_token: 1e-6,
  },
  "gpt-old": {
    litellm_provider: "openai",
    mode: "chat",
    input_cost_per_token: 1e-6,
    output_cost_per_token: 1e-6,
    deprecation_date: "2026-01-01",
  },
  "mistral/mistral-large-4": {
    litellm_provider: "mistral",
    mode: "chat",
    input_cost_per_token: 7e-7,
    output_cost_per_token: 2.1e-6,
    cache_read_input_token_cost: 7e-8,
  },
  "mistral/voxtral-small-latest": {
    litellm_provider: "mistral",
    mode: "chat",
    input_cost_per_token: 1e-7,
    output_cost_per_token: 3e-7,
  },
  "whisper-1": {
    litellm_provider: "openai",
    mode: "audio_transcription",
    input_cost_per_second: 0.0001,
    supported_endpoints: ["/v1/audio/transcriptions"],
    deprecation_date: "2027-02-26",
    successor_model: "gpt-live-transcribe",
  },
  "gpt-transcribe": {
    litellm_provider: "openai",
    mode: "audio_transcription",
    input_cost_per_second: 0.000075,
    supported_endpoints: ["/v1/audio/transcriptions", "/v1/realtime/transcription_sessions"],
  },
  "gpt-live-transcribe": {
    litellm_provider: "openai",
    mode: "audio_transcription",
    input_cost_per_second: 0.000283333333333,
    supported_endpoints: ["/v1/realtime", "/v1/realtime/transcription_sessions"],
  },
  "gpt-4o-transcribe-diarize": {
    litellm_provider: "openai",
    mode: "audio_transcription",
    input_cost_per_second: 0.0001,
  },
  "mistral/voxtral-mini-transcribe-3": {
    litellm_provider: "mistral",
    mode: "audio_transcription",
    input_cost_per_second: 0.00005,
  },
  "mistral/voxtral-mini-transcribe-realtime-3": {
    litellm_provider: "mistral",
    mode: "audio_transcription",
    input_cost_per_second: 0.000133333,
  },
  "tts-1": { litellm_provider: "openai", mode: "audio_speech", input_cost_per_character: 0.000015 },
  "mistral/voxtral-mini-tts-3": {
    litellm_provider: "mistral",
    mode: "audio_speech",
    input_cost_per_character: 0.000013,
  },
  "gpt-realtime-2.1-mini": {
    litellm_provider: "openai",
    mode: "realtime",
    input_cost_per_token: 6e-7,
    output_cost_per_token: 2.4e-6,
    output_cost_per_audio_token: 2e-5,
  },
  "gpt-realtime-translate": { litellm_provider: "openai", mode: "realtime", input_cost_per_token: 1e-6 },
  "gpt-live-1": { litellm_provider: "openai", mode: "realtime", input_cost_per_token: 1e-6 },
  "text-embedding-3-large": { litellm_provider: "openai", mode: "embedding", input_cost_per_token: 1.3e-7 },
  "bad name with spaces": {
    litellm_provider: "openai",
    mode: "chat",
    input_cost_per_token: 1e-6,
    output_cost_per_token: 1e-6,
  },
  "gpt-absurd": { litellm_provider: "openai", mode: "chat", input_cost_per_token: 5, output_cost_per_token: 5 },
};

describe("the website assistant's model lists from LiteLLM's price file (migration 0028)", () => {
  // 1.25 dollars a euro: $2 → 1.6 €.
  const entries = parseCatalog(FILE, 1.25);
  const offers = offersFor(entries, "2026-11-25");

  it("keeps the vendors' own models in the four modes, in euros, and leaves out the rest", () => {
    const names = entries.map((e) => e.model);
    expect(names).not.toContain("anthropic.claude-x");
    expect(names).not.toContain("text-embedding-3-large");
    expect(names).not.toContain("bad name with spaces");
    expect(entries.find((e) => e.model === "claude-sonnet-5-5")).toEqual({
      vendor: "anthropic",
      mode: "chat",
      model: "claude-sonnet-5-5",
      price: { in: 1.6, out: 8, cacheRead: 0.08 },
      endpoints: [],
      reasoning: true,
      deprecation: null,
      successor: null,
    });
    // A price far above any real one is taken for a mistake in the list.
    expect(entries.find((e) => e.model === "gpt-absurd")?.price).toEqual({});
    expect(parseCatalog([], 1.25)).toEqual([]);
    expect(parseCatalog("x", 1.25)).toEqual([]);
  });

  it("offers per task and provider what the site can use there, with prices in its units", () => {
    expect(offers.chat.anthropic?.map((o) => o.model)).toEqual(["claude-sonnet-5-5", "claude-opus-4-5"]);
    expect(offers.chat.anthropic?.[0]).toEqual({
      model: "claude-sonnet-5-5",
      price: { in: 1.6, out: 8, cacheRead: 0.08 },
      reasoning: true,
    });
    // Search models and ended ones are not offered; a dated copy only when no undated one is listed.
    expect(offers.chat.openai?.map((o) => o.model)).toEqual(["gpt-6.1-sol"]);
    expect(offers.chat.mistral?.map((o) => o.model)).toEqual(["mistral-large-4"]);

    expect(offers.transcription.openai).toEqual([
      { model: "whisper-1", price: { minute: 0.0048 }, deprecation: "2027-02-26", successor: "gpt-live-transcribe" },
      { model: "gpt-transcribe", price: { minute: 0.0036 } },
    ]);
    expect(offers.transcription.mistral?.map((o) => o.model)).toEqual(["voxtral-mini-transcribe-3"]);
    expect(offers.realtime.openai?.map((o) => o.model)).toEqual(["gpt-transcribe", "gpt-live-transcribe"]);
    expect(offers.realtime.mistral).toEqual([
      { model: "voxtral-mini-transcribe-realtime-3", price: { minute: 0.0064 } },
    ]);

    // Speech: per character through /audio/speech, OpenAI's realtime voices in tokens (text in, audio out).
    expect(offers.speech.openai).toEqual([
      { model: "tts-1", price: { millionChars: 12 } },
      { model: "gpt-realtime-2.1-mini", price: { in: 0.48, out: 16 } },
    ]);
    expect(offers.speech.mistral).toEqual([{ model: "voxtral-mini-tts-3", price: { millionChars: 10.4 } }]);
    expect(offers.speech.anthropic).toBeUndefined();
    expect(offers.transcription.anthropic).toBeUndefined();
  });
});
