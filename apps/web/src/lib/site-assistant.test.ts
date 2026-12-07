// Covers the website assistant's draft and “choosing a model from the list (the console's daily price list)”.
import { describe, expect, it } from "vitest";
import {
  centsOf,
  draftOf,
  emptyEntry,
  euroOf,
  moved,
  offersOf,
  settingsOf,
  withOffer,
  type ModelsView,
  type SiteAssistantView,
  type Vendor,
} from "./site-assistant";

const tasks = {
  chat: [
    {
      connection: "openai",
      model: "gpt-6-luna",
      reasoning: "low" as const,
      price: { in: 0.1, out: 0.5, cacheRead: 0.01 },
    },
    { connection: "claude", model: "claude-haiku-5-5", fallbacks: "default" as const, price: { in: 0.1, out: 0.5 } },
  ],
  transcription: [{ connection: "openai", model: "gpt-transcribe", price: { minute: 0.0045 } }],
  realtime: [{ connection: "mistral", model: "voxtral-mini-transcribe-realtime-3", price: { minute: 0.006 } }],
  speech: [
    { connection: "openai", model: "gpt-realtime-2.1-mini", voice: "marin", price: { in: 0.6, out: 20 } },
    {
      connection: "mistral",
      model: "voxtral-mini-tts-3",
      voices: { en: "voice_478", de: "voice_481" },
      price: { millionChars: 16 },
    },
  ],
};
const view: SiteAssistantView = {
  available: true,
  sealKey: null,
  connections: [],
  problems: [],
  settings: {
    enabled: true,
    voice: true,
    dailyBudgetCents: 1234,
    tasks,
    updatedAt: "2026-11-12T10:00:00Z",
    updatedBy: "Ada",
  },
};
const vendors = new Map<string, Vendor>([
  ["openai", "openai"],
  ["claude", "anthropic"],
  ["mistral", "mistral"],
]);

describe("the website assistant's draft", () => {
  it("comes back as the same request it was made from", () => {
    expect(settingsOf(draftOf(view), vendors)).toEqual({ enabled: true, voice: true, dailyBudgetCents: 1234, tasks });
  });

  it("sends only the fields an entry's vendor takes, and the price kind its model needs", () => {
    const draft = draftOf(view);
    draft.tasks.chat[0] = { ...draft.tasks.chat[0]!, connection: "mistral", fallbacks: true };
    draft.tasks.speech[0] = { ...draft.tasks.speech[0]!, model: "gpt-4o-mini-tts", millionChars: "12" };
    const sent = settingsOf(draft, vendors);
    expect(sent.tasks.chat[0]).toEqual({
      connection: "mistral",
      model: "gpt-6-luna",
      price: { in: 0.1, out: 0.5, cacheRead: 0.01 },
    });
    expect(sent.tasks.speech[0]!.price).toEqual({ millionChars: 12 });
    expect(
      settingsOf({ ...draft, tasks: { ...draft.tasks, chat: [emptyEntry("openai")] } }, vendors).tasks.chat[0]!.price,
    ).toEqual({ in: undefined, out: undefined });
  });

  it("shows cents as euro and moves entries", () => {
    expect(euroOf(500)).toBe("5.00");
    expect(centsOf("12,34")).toBe(1234);
    expect(centsOf("")).toBeNaN();
    expect(moved(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
    expect(moved(["a", "b"], 0, -1)).toEqual(["a", "b"]);
  });
});

describe("choosing a model from the list (the console's daily price list)", () => {
  const models: ModelsView = {
    checkedAt: "2026-11-25T06:00:00.000Z",
    offers: {
      chat: { openai: [{ model: "gpt-6.1-sol", price: { in: 1.7, out: 8.6, cacheRead: 0.09 }, reasoning: true }] },
      transcription: { mistral: [{ model: "voxtral-mini-transcribe-3", price: { minute: 0.0026 } }] },
      speech: {
        openai: [
          { model: "gpt-realtime-2.1-mini", price: { in: 0.52, out: 17.2 } },
          { model: "gpt-4o-mini-tts", price: {}, deprecation: "2027-01-06", successor: "gpt-realtime-2.1-mini" },
        ],
      },
      realtime: {},
    },
  };

  it("offers a provider's models for the task, none for an own server or without a list", () => {
    expect(offersOf(models, "chat", "openai").map((o) => o.model)).toEqual(["gpt-6.1-sol"]);
    expect(offersOf(models, "chat", "mistral")).toEqual([]);
    expect(offersOf(models, "chat", "openai-compatible")).toEqual([]);
    expect(offersOf(models, "chat", undefined)).toEqual([]);
    expect(offersOf(null, "chat", "openai")).toEqual([]);
  });

  it("fills in the chosen model's list prices, and empties those the list doesn't give", () => {
    const old = { ...emptyEntry("openai"), model: "gpt-6-luna", in: "0.1", out: "0.5", cacheRead: "0.01" };
    expect(withOffer(old, "chat", models.offers.chat.openai![0]!, "openai")).toMatchObject({
      model: "gpt-6.1-sol",
      in: "1.7",
      out: "8.6",
      cacheRead: "0.09",
    });
    expect(
      withOffer({ ...old, cacheRead: "0.5" }, "chat", { model: "x", price: { in: 1, out: 2 } }, "openai").cacheRead,
    ).toBe("");
    expect(
      withOffer(emptyEntry("mistral"), "transcription", models.offers.transcription.mistral![0]!, "mistral").minute,
    ).toBe("0.0026");
    // OpenAI's realtime voices are priced in tokens, the others per million characters.
    const [live, tts] = models.offers.speech.openai!;
    expect(withOffer({ ...emptyEntry("openai"), millionChars: "15" }, "speech", live!, "openai")).toMatchObject({
      in: "0.52",
      out: "17.2",
      millionChars: "",
    });
    expect(withOffer({ ...emptyEntry("openai"), in: "1", out: "2" }, "speech", tts!, "openai")).toMatchObject({
      model: "gpt-4o-mini-tts",
      millionChars: "",
      in: "",
      out: "",
    });
  });
});
