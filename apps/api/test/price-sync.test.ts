// Covers “reading the lists” and “matching our models”.
import { describe, expect, it } from "vitest";
import {
  confidentPrice,
  decide,
  inEuro,
  lookup,
  normalise,
  parseEcb,
  parseLiteLlm,
  parseOpenRouter,
  perMillion,
  undated,
  type ListPrice,
} from "../src/price-sync.js";

// Shaped like the real lists, shortened.
const openrouter = {
  data: [
    {
      id: "anthropic/claude-opus-4.5",
      pricing: {
        prompt: "0.000005",
        completion: "0.000025",
        input_cache_read: "0.0000005",
        input_cache_write: "0.00000625",
      },
    },
    { id: "anthropic/claude-3.5-sonnet", pricing: { prompt: "0.000003", completion: "0.000015" } },
    { id: "openai/gpt-4.1", pricing: { prompt: "0.000002", completion: "0.000008", input_cache_read: "0.0000005" } },
    { id: "openai/gpt-4o-2024-08-06", pricing: { prompt: "0.0000025", completion: "0.00001" } },
    { id: "mistralai/mistral-large-2411", pricing: { prompt: "0.000002", completion: "0.000006" } },
    { id: "google/gemini-2.5-pro", pricing: { prompt: "0.00000125", completion: "0.00001" } },
    { id: "google/gemini-2.5-pro:free", pricing: { prompt: "0", completion: "0" } },
    { id: "meta-llama/llama-4", pricing: { prompt: "0.0000002", completion: "0.0000006" } },
    { id: "openai/gpt-weird", pricing: { prompt: "-1", completion: "0.00001" } },
  ],
};
const litellm = {
  sample_spec: { input_cost_per_token: 0 },
  "claude-opus-4-5-20251101": {
    litellm_provider: "anthropic",
    mode: "chat",
    input_cost_per_token: 5e-6,
    output_cost_per_token: 2.5e-5,
    cache_read_input_token_cost: 5e-7,
    cache_creation_input_token_cost: 6.25e-6,
  },
  "claude-opus-4-5": {
    litellm_provider: "anthropic",
    mode: "chat",
    input_cost_per_token: 5e-6,
    output_cost_per_token: 2.5e-5,
  },
  "claude-3-5-sonnet-20241022": {
    litellm_provider: "anthropic",
    mode: "chat",
    input_cost_per_token: 3e-6,
    output_cost_per_token: 1.5e-5,
  },
  "gpt-4.1": {
    litellm_provider: "openai",
    mode: "chat",
    input_cost_per_token: 2e-6,
    output_cost_per_token: 8e-6,
    cache_read_input_token_cost: 5e-7,
  },
  "gpt-4o-2024-08-06": {
    litellm_provider: "openai",
    mode: "chat",
    input_cost_per_token: 2.5e-6,
    output_cost_per_token: 1e-5,
  },
  "mistral/mistral-large-2411": {
    litellm_provider: "mistral",
    mode: "chat",
    input_cost_per_token: 2e-6,
    output_cost_per_token: 6e-6,
  },
  "gemini/gemini-2.5-pro": {
    litellm_provider: "gemini",
    mode: "chat",
    input_cost_per_token: 1.25e-6,
    output_cost_per_token: 1e-5,
  },
  "vertex_ai/gemini-2.5-pro": {
    litellm_provider: "vertex_ai-language-models",
    mode: "chat",
    input_cost_per_token: 9e-6,
    output_cost_per_token: 9e-5,
  },
  "text-embedding-3-small": {
    litellm_provider: "openai",
    mode: "embedding",
    input_cost_per_token: 2e-8,
    output_cost_per_token: 0,
  },
  bad: "not an object",
};

describe("reading the lists", () => {
  it("takes prices per token as numbers or strings, and leaves out free, negative and absurd ones", () => {
    expect(perMillion("0.000005")).toBeCloseTo(5, 10);
    expect(perMillion(2.5e-5)).toBeCloseTo(25, 10);
    expect([perMillion("0"), perMillion("-1"), perMillion("abc"), perMillion(0.5), perMillion(null)]).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it("keeps the vendors' own chat models, not variants, other vendors, clouds or embeddings", () => {
    const or = parseOpenRouter(openrouter);
    expect(or.map((m) => `${m.vendor}:${m.id}`)).toEqual([
      "anthropic:claude-opus-4.5",
      "anthropic:claude-3.5-sonnet",
      "openai:gpt-4.1",
      "openai:gpt-4o-2024-08-06",
      "mistral:mistral-large-2411",
      "gemini:gemini-2.5-pro",
    ]);
    expect(or[0]).toMatchObject({ input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 });
    const ll = parseLiteLlm(litellm);
    expect(ll.map((m) => m.id)).toEqual([
      "claude-opus-4-5-20251101",
      "claude-opus-4-5",
      "claude-3-5-sonnet-20241022",
      "gpt-4.1",
      "gpt-4o-2024-08-06",
      "mistral-large-2411",
      "gemini-2.5-pro",
    ]);
    expect(() => parseOpenRouter({ data: "x" })).toThrow();
    expect(() => parseLiteLlm([])).toThrow();
  });

  it("reads the ECB's dollar rate and refuses an implausible one", () => {
    const xml = `<gesmes:Envelope><Cube><Cube time='2026-11-17'><Cube currency='USD' rate='1.0850'/><Cube currency='JPY' rate='160.1'/></Cube></Cube></gesmes:Envelope>`;
    expect(parseEcb(xml)).toEqual({ usdPerEur: 1.085, date: "2026-11-17" });
    expect(() => parseEcb(xml.replace("1.0850", "108.5"))).toThrow();
    expect(() => parseEcb("<html>")).toThrow();
  });
});

describe("matching our models", () => {
  it("compares ids in lower case, without vendor prefix, dots as dashes, dates apart", () => {
    expect(normalise("anthropic/Claude-Opus-4.5")).toBe("claude-opus-4-5");
    expect(undated("claude-opus-4-5-20251101")).toBe("claude-opus-4-5");
    expect(undated("gpt-4o-2024-08-06")).toBe("gpt-4o");
    expect(undated("claude-3-5-sonnet@20241022")).toBe("claude-3-5-sonnet");
    // Mistral's version is part of the name.
    expect(undated("mistral-large-2411")).toBe("mistral-large-2411");
  });

  it("finds Anthropic, OpenAI, Mistral and Gemini models in both lists", () => {
    const or = lookup(parseOpenRouter(openrouter));
    const ll = lookup(parseLiteLlm(litellm));
    // A dated model of ours finds the undated list entry, and the dated one where the list has it.
    expect(or("anthropic", "claude-opus-4-5-20251101")?.id).toBe("claude-opus-4.5");
    expect(ll("anthropic", "claude-opus-4-5-20251101")?.id).toBe("claude-opus-4-5-20251101");
    expect(ll("anthropic", "claude-opus-4-5")?.id).toBe("claude-opus-4-5");
    expect(or("anthropic", "claude-3-5-sonnet-20241022")?.id).toBe("claude-3.5-sonnet");
    expect(or("openai", "gpt-4.1")?.input).toBe(2);
    expect(ll("openai", "gpt-4o")?.id).toBe("gpt-4o-2024-08-06");
    expect(or("mistral", "mistral-large-2411")?.output).toBe(6);
    expect(ll("gemini", "gemini-2.5-pro")?.input).toBeCloseTo(1.25, 10);
    // Another vendor's model of the same name isn't ours; an unknown one isn't found.
    expect(or("openai", "claude-opus-4-5")).toBeNull();
    expect(ll("mistral", "mistral-medium-3")).toBeNull();
  });
});

describe("deciding", () => {
  const eur = (input: number, output: number, cache: Partial<ListPrice> = {}): ListPrice => ({
    id: "x",
    input,
    output,
    cacheRead: null,
    cacheWrite: null,
    ...cache,
  });
  const settings = { autoApply: true, tolerance: 0.05 };
  const empty = { input: null, output: null, cacheRead: null, cacheWrite: null };

  it("converts to euros at the rate", () => {
    expect(
      inEuro({ vendor: "anthropic", id: "a", input: 5, output: 25, cacheRead: 0.5, cacheWrite: null }, 1.25),
    ).toEqual({ id: "a", input: 4, output: 20, cacheRead: 0.4, cacheWrite: null });
  });

  it("is confident only when both lists agree within the tolerance; cache prices only where they fit", () => {
    expect(confidentPrice(eur(4, 20), eur(4.1, 20.5), 0.05)).toEqual({
      input: 4.05,
      output: 20.25,
      cacheRead: null,
      cacheWrite: null,
    });
    expect(confidentPrice(eur(4, 20), eur(5, 20), 0.05)).toBeNull();
    expect(confidentPrice(eur(4, 20), null, 0.05)).toBeNull();
    // A cache read price above the input price is no cache price.
    expect(
      confidentPrice(eur(4, 20, { cacheRead: 0.4, cacheWrite: 5 }), eur(4, 20, { cacheRead: 9 }), 0.05),
    ).toMatchObject({ cacheRead: 0.4, cacheWrite: 5 });
  });

  it("applies an agreed price to an empty model or one the sync set, but never a fall by more than half", () => {
    const both = { openrouter: eur(4, 20), litellm: eur(4, 20) };
    expect(decide(both, empty, null, settings)).toMatchObject({ status: "applied", apply: { input: 4, output: 20 } });
    const bySync = { input: 5, output: 25, cacheRead: null, cacheWrite: null };
    expect(decide(both, bySync, bySync, settings)).toMatchObject({ status: "applied", apply: { input: 4 } });
    expect(decide({ openrouter: eur(1, 5), litellm: eur(1, 5) }, bySync, bySync, settings)).toMatchObject({
      status: "pending",
      apply: null,
    });
    expect(decide(both, empty, null, { ...settings, autoApply: false })).toMatchObject({
      status: "pending",
      apply: null,
    });
    expect(decide(both, { input: 4, output: 20, cacheRead: null, cacheWrite: null }, null, settings)).toMatchObject({
      status: "matches",
      apply: null,
    });
    // Nor a rise by more than half: 5 → 8 waits for a person, 5 → 6 doesn't.
    expect(decide({ openrouter: eur(8, 40), litellm: eur(8, 40) }, bySync, bySync, settings)).toMatchObject({
      status: "pending",
      apply: null,
    });
    expect(decide({ openrouter: eur(6, 30), litellm: eur(6, 30) }, bySync, bySync, settings)).toMatchObject({
      status: "applied",
      apply: { input: 6 },
    });
    // A cache price a person set since the sync's makes the model theirs.
    const cacheByHand = { ...bySync, cacheRead: 0.3 };
    expect(decide(both, cacheByHand, { ...bySync, cacheRead: 0.5 }, settings)).toMatchObject({
      status: "manual",
      apply: null,
    });
  });

  it("never overwrites a price a person entered, and flags one far below the list (cache prices entered as the model's)", () => {
    const both = { openrouter: eur(4, 20), litellm: eur(4, 20) };
    expect(decide(both, { input: 3, output: 15, cacheRead: null, cacheWrite: null }, null, settings)).toMatchObject({
      status: "manual",
      apply: null,
    });
    expect(decide(both, { input: 0.4, output: 5, cacheRead: null, cacheWrite: null }, null, settings)).toMatchObject({
      status: "below_list",
      apply: null,
    });
    // A person changed what the sync had set: theirs now.
    expect(
      decide(
        both,
        { input: 3, output: 15, cacheRead: null, cacheWrite: null },
        { input: 5, output: 25, cacheRead: null, cacheWrite: null },
        settings,
      ).status,
    ).toBe("manual");
  });

  it("leaves one list, two lists that differ, and none for a person", () => {
    expect(decide({ openrouter: eur(4, 20), litellm: null }, empty, null, settings)).toMatchObject({
      status: "single",
      apply: null,
    });
    expect(decide({ openrouter: eur(4, 20), litellm: eur(6, 20) }, empty, null, settings)).toMatchObject({
      status: "differs",
      apply: null,
    });
    expect(decide({ openrouter: null, litellm: null }, empty, null, settings)).toMatchObject({
      status: "not_found",
      apply: null,
    });
  });
});
