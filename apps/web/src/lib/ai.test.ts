// Covers the AI page's texts and the course factory keeps to the set-up (portal ADR 0420).
import { describe, expect, it } from "vitest";
import {
  AI_VENDORS,
  ASSIGN_STRATEGIES,
  EFFORTS,
  MODEL_ROLES,
  PURPOSES,
  PURPOSE_DEFAULT,
  assignRoutes,
  belowListPrice,
  factoryPick,
  listPricesByModel,
  taskUse,
  voiceText,
  type ConnectionView,
  type ModelRole,
  type ModelView,
  type Routes,
  taskRowShape,
} from "./ai";
import { t, type MessageKey } from "./i18n";

const has = (key: string) => t(key as MessageKey) !== key;

describe("the AI page's texts", () => {
  it("names every vendor, role and task, with a hint each", () => {
    const missing = [
      ...AI_VENDORS.map((v) => `ai.vendors.${v}`),
      ...MODEL_ROLES.flatMap((r) => [`ai.roles.${r}`, `ai.roleHints.${r}`]),
      ...PURPOSES.flatMap((p) => [`ai.purposes.${p}`, `ai.purposeHints.${p}`]),
      ...Object.values(PURPOSE_DEFAULT).map((p) => `ai.tasks.inherit.${p}`),
      ...["en", "de", "fr", "es", "it", "et"].map((l) => `ai.languages.${l}`),
      ...EFFORTS.map((e) => `ai.efforts.${e}`),
      ...ASSIGN_STRATEGIES.flatMap((s) => [`ai.assign.strategies.${s}`, `ai.assign.about.${s}`]),
    ].filter((k) => !has(k));
    expect(missing).toEqual([]);
  });

  it("matches the API's tasks and roles", async () => {
    const { readFileSync } = await import("node:fs");
    const api = readFileSync(new URL("../../../api/src/ai-catalog.ts", import.meta.url), "utf8");
    const list = (name: string) =>
      [...new RegExp(`export const ${name} = \\[([^\\]]+)\\]`).exec(api)![1]!.matchAll(/"([a-z_.]+)"/g)].map(
        (m) => m[1],
      );
    expect(list("aiPurposes")).toEqual([...PURPOSES]);
    expect(list("aiModelRoles")).toEqual([...MODEL_ROLES]);
  });
});

const model = (
  connectionId: string,
  role: ModelRole,
  name: string,
  inputPrice: number | null,
  outputPrice: number | null,
): ModelView => ({
  id: `${connectionId}-${role}`,
  connectionId,
  role,
  kind: "chat",
  model: name,
  inputPrice,
  outputPrice,
  voice: null,
  effort: null,
  cacheReadPrice: null,
  cacheWritePrice: null,
});
const connection = (id: string, vendor: ConnectionView["vendor"], models: ModelView[]): ConnectionView => ({
  id,
  name: id,
  vendor,
  keyHint: null,
  endpoint: null,
  monthlyBudget: null,
  spentThisMonth: 0,
  checkedAt: null,
  checkError: null,
  updatedAt: "",
  models: Object.fromEntries(models.map((m) => [m.role, m])),
});

describe("the course factory keeps to the set-up (portal ADR 0420)", () => {
  const mistral = connection("mistral", "mistral", [
    model("mistral", "reasoning", "mistral-large", 0.7, 2.1),
    model("mistral", "standard", "mistral-large", 0.7, 2.1),
  ]);
  const openai = connection("openai", "openai", [
    model("openai", "reasoning", "gpt-6-astra", 10, 50),
    model("openai", "standard", "gpt-6.1-sol", 2, 10),
  ]);
  const anthropic = connection("anthropic", "anthropic", [
    model("anthropic", "reasoning", "claude-opus-5-5", 4, 20),
    model("anthropic", "standard", "claude-sonnet-5-5", 2, 10),
  ]);
  const all = [mistral, openai, anthropic];

  it("takes a check's own providers, else Standard's, in order, only leaving out the provider whose work it checks", () => {
    // A typical set-up: Anthropic writes; third review asks OpenAI, Mistral, Anthropic; checking blocks as Standard.
    const routes: Routes = {
      "chat.default": ["mistral", "openai"],
      "chat.studio.blocks": ["anthropic", "openai"],
      "chat.studio.third_check": ["openai", "mistral", "anthropic"],
    };
    expect(factoryPick(all, routes, "chat.studio.block_check")).toMatchObject({
      connection: { id: "mistral" },
      model: { model: "mistral-large" },
      left: { id: "anthropic" },
    });
    expect(factoryPick(all, routes, "chat.studio.third_check")).toMatchObject({
      connection: { id: "openai" },
      left: { id: "anthropic" },
    });
    // The writer first in the check's own list: the next one set.
    expect(
      factoryPick(all, { ...routes, "chat.studio.block_check": ["anthropic", "openai"] }, "chat.studio.block_check"),
    ).toMatchObject({ connection: { id: "openai" } });
    // Only the writer set: nothing left, the factory stops there.
    expect(factoryPick(all, { "chat.default": ["anthropic"] }, "chat.studio.block_check")).toBeNull();
    // The review of the design leaves out the planner's provider.
    expect(
      factoryPick(
        all,
        { "chat.default": ["anthropic"], "chat.studio.plan": ["openai"], "chat.studio.check": ["openai", "mistral"] },
        "chat.studio.check",
      ),
    ).toMatchObject({ connection: { id: "mistral" } });
  });

  it("fills every text task by price for auto-assign, a check never with the provider whose work it checks", () => {
    const cheapest = assignRoutes(all, "cheapest").routes;
    expect(cheapest["chat.default"]).toEqual(["mistral", "openai", "anthropic"]);
    expect(cheapest["chat.studio.blocks"]).toEqual(["mistral", "openai", "anthropic"]);
    // Mistral writes: its checks start with the next cheapest of the others and never list Mistral.
    expect(cheapest["chat.studio.block_check"]).toEqual(["anthropic", "openai"]);
    expect(cheapest["chat.studio.third_check"]).toEqual(["anthropic", "openai"]);
    const best = assignRoutes(all, "best").routes;
    expect(best["chat.studio.plan"]).toEqual(["openai", "anthropic", "mistral"]);
    expect(best["chat.studio.check"]).toEqual(["anthropic", "mistral"]);
    // Balanced: the middle of the price order first (standard: Mistral 1.23, OpenAI 4.5, Anthropic 4.5; a tie keeps the providers' order).
    expect(assignRoutes(all, "balanced").routes["chat.default"]).toEqual(["openai", "anthropic", "mistral"]);
    // Speech tasks stay as they were; what changed is counted.
    const made = assignRoutes(all, "cheapest", {
      "speech.narration": ["mistral"],
      "chat.default": ["mistral", "openai", "anthropic"],
    });
    expect(made.routes["speech.narration"]).toEqual(["mistral"]);
    expect(made.changed).not.toContain("chat.default");
    expect(assignRoutes([], "best").empty).toContain("chat.default");
  });

  it("flags a price far below the model's list price", () => {
    // The list prices are the price sync's, by model name: none known, no note.
    const model = (id: string, name: string, input: number | null = null, output: number | null = null) =>
      ({
        id,
        connectionId: "c",
        role: "standard",
        kind: "chat",
        model: name,
        inputPrice: input,
        outputPrice: output,
        voice: null,
        effort: null,
        cacheReadPrice: null,
        cacheWritePrice: null,
      }) as ModelView;
    const connections = [
      {
        id: "c",
        models: {
          reasoning: model("m1", "claude-opus-5-5"),
          standard: model("m2", "claude-haiku-4-5"),
          fast: model("m3", "mistral-small"),
        },
      },
    ] as unknown as ConnectionView[];
    const listed = (input: number, output: number) => ({
      status: "matches" as const,
      sources: { openrouter: null, litellm: null },
      confident: { input, output, cacheRead: null, cacheWrite: null },
      appliedAt: null,
      checkedAt: "2026-11-21T00:00:00Z",
    });
    const prices = {
      settings: { autoApply: true, tolerance: 0.05 },
      run: { startedAt: null, finishedAt: null, error: null, usdPerEur: 1.16, rateDate: null, counts: {} },
      models: { m1: listed(3.45, 17.24), m2: listed(0.86, 4.31), m3: { ...listed(1, 1), confident: null } },
    };
    const lists = listPricesByModel(connections, prices);
    expect([...lists.keys()]).toEqual(["claude-opus-5-5", "claude-haiku-4-5"]);
    expect(listPricesByModel(connections, null).size).toBe(0);
    expect(belowListPrice("claude-opus-5-5", 0.2, 5, lists)).toEqual({ input: 3.45, output: 17.24 });
    expect(belowListPrice("claude-opus-5-5", 3.45, 17.24, lists)).toBeNull();
    expect(belowListPrice("claude-haiku-4-5-20251001", 0.1, 4, lists)).toEqual({ input: 0.86, output: 4.31 });
    expect(belowListPrice("claude-opus-5-5", null, null, lists)).toBeNull();
    expect(belowListPrice("mistral-small", 0.01, 0.01, lists)).toBeNull();
    expect(belowListPrice("claude-opus-5-5", 0.2, 5, new Map())).toBeNull();
  });
});

describe("what each task uses now, with its effort (portal ADR 0416)", () => {
  const claude = connection("anthropic", "anthropic", [
    { ...model("anthropic", "reasoning", "claude-opus-5-5", 4, 20), effort: "high" },
    model("anthropic", "standard", "claude-sonnet-5-5", 2, 10),
  ]);
  const gpt = connection("openai", "openai", [{ ...model("openai", "standard", "gpt-6.1-sol", 2, 10), effort: "max" }]);
  const mistral = connection("mistral", "mistral", [
    { ...model("mistral", "standard", "mistral-large", 0.7, 2.1), effort: "high" },
  ]);
  const all = [claude, gpt, mistral];

  it("takes the task's own effort, else the model's, else the platform default", () => {
    const routes: Routes = { "chat.default": ["anthropic", "openai"], "chat.course": ["anthropic"] };
    expect(taskUse(all, routes, {}, "chat.default")).toMatchObject({
      via: "own",
      backups: 1,
      model: { model: "claude-sonnet-5-5" },
      effort: { level: "medium", from: "default" },
    });
    expect(taskUse(all, routes, {}, "chat.course")).toMatchObject({
      model: { model: "claude-opus-5-5" },
      effort: { level: "high", from: "model" },
    });
    expect(taskUse(all, routes, { "chat.course": "low" }, "chat.course")?.effort).toEqual({
      level: "low",
      from: "task",
      sent: "low",
    });
    // An inherited task takes the provider of the task it does as, but only its own effort.
    expect(taskUse(all, routes, { "chat.default": "high" }, "chat.memory")).toMatchObject({
      via: "inherited",
      from: "chat.default",
      effort: { level: "medium", from: "default" },
    });
  });

  it("sends OpenAI high for xhigh and max, and says when a provider ignores it", () => {
    expect(taskUse(all, { "chat.default": ["openai"] }, {}, "chat.default")?.effort).toEqual({
      level: "max",
      from: "model",
      sent: "high",
    });
    expect(taskUse(all, { "chat.default": ["mistral"] }, {}, "chat.default")?.effort).toBeNull();
    expect(taskUse(all, { "chat.default": ["mistral"] }, {}, "embeddings")).toBeNull();
  });

  it("shows a factory task as set: writing takes Standard's first, a check leaves out the writer's provider (portal ADR 0420)", () => {
    const use = taskUse(
      all,
      { "chat.default": ["mistral", "anthropic"] },
      { "chat.studio.blocks": "low" },
      "chat.studio.blocks",
    );
    expect(use).toMatchObject({ via: "inherited", connection: { id: "mistral" }, effort: null, backups: 1 });
    expect(
      taskUse(all, { "chat.default": ["anthropic"] }, { "chat.studio.blocks": "low" }, "chat.studio.blocks"),
    ).toMatchObject({ via: "inherited", effort: { level: "low", from: "task" } });
    const check = taskUse(
      all,
      { "chat.default": ["mistral", "anthropic"], "chat.studio.blocks": ["anthropic"] },
      {},
      "chat.studio.block_check",
    );
    expect(check).toMatchObject({ via: "factory", connection: { id: "mistral" }, backups: 1 });
  });
});

describe("the voice list", () => {
  it("marks an own voice, made from a person's recording", () => {
    expect(voiceText({ id: "v1", label: "Studio clone", languages: ["de"], own: true })).toBe(
      `Studio clone · ${t("ai.providers.voiceOwn")} · de`,
    );
    expect(t("ai.providers.voiceOwn")).not.toBe("ai.providers.voiceOwn");
  });
  it("shows a ready-made voice without the mark", () => {
    expect(voiceText({ id: "v2", label: "Rachel", languages: ["en"] })).toBe("Rachel · en");
    expect(voiceText({ id: "paul", moods: ["calm"] })).toBe(
      `paul · ${t("ai.providers.voiceMoods", { moods: "calm" })}`,
    );
  });
});

describe("a task's row (portal ADR 0181)", () => {
  it("names a course factory check's further providers as other providers, not backups, and always shows who checks", () => {
    const check = taskRowShape("chat.studio.block_check");
    expect([t(check.slot, { n: 1 }), t(check.add)]).toEqual(["Other provider 1", "+ Other provider"]);
    expect(t(check.label, { n: 2, task: "x" })).toBe("Other provider 2 for x");
    expect([check.uses(0), check.uses(2)]).toEqual([true, true]);
    const text = taskRowShape("chat.companion");
    expect([t(text.slot, { n: 1 }), t(text.add)]).toEqual(["Backup 1", "+ Backup"]);
    expect([text.uses(0), text.uses(1), text.max]).toEqual([true, false, 5]);
    expect(taskRowShape("embeddings").max).toBe(1);
  });
});
