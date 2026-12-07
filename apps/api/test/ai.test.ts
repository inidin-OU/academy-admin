// The platform's AI in the console: its providers, its language model in one step and its DeepL key. The set-up
// (fake providers, both apps, helpers) is in ai-setup.ts; this file holds the cases.
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { openSecret, sealSecret } from "../src/org-audit.js";
import {
  ANTHROPIC_KEY,
  asked,
  consoleKey,
  db,
  DEEPL_KEY,
  fake,
  member,
  OPENAI_KEY,
  organisationWithProvider,
  portalServes,
  sql,
  useAiApp,
} from "./ai-setup.js";

useAiApp();

describe("the platform's AI providers", () => {
  it("lets ai writers change, auditors read and others nothing", async () => {
    const support = await member(["support"]);
    const auditor = await member(["auditor"]);
    const ops = await member(["ai"]);
    for (const url of ["/api/ai", "/api/ai/usage", "/api/ai/speech-languages", "/api/ai/platform", "/api/deepl"])
      expect((await support.get(url)).statusCode).toBe(403);
    expect((await auditor.get("/api/ai")).json().ai).toEqual({
      enabled: false,
      connections: [],
      routes: {},
      efforts: {},
    });
    expect(
      (
        await auditor.post("/api/ai/connections", {
          vendor: "openai",
          apiKey: OPENAI_KEY,
          models: { standard: "gpt-5" },
        })
      ).statusCode,
    ).toBe(403);
    expect((await auditor.post("/api/ai/models/list", { vendor: "openai", apiKey: OPENAI_KEY })).statusCode).toBe(403);
    expect((await auditor.put("/api/ai/routing", { routes: {} })).statusCode).toBe(403);
    expect((await auditor.put("/api/deepl", { apiKey: DEEPL_KEY })).statusCode).toBe(403);
    expect((await auditor.put("/api/ai/platform", { enabled: false })).statusCode).toBe(403);
    expect(
      (
        await ops.keyless.post("/api/ai/connections", {
          vendor: "openai",
          apiKey: OPENAI_KEY,
          models: { standard: "gpt-5" },
        })
      ).json().error,
    ).toBe("no_console_key");
    expect(asked).toEqual([]);
  });

  it("checks every model, seals the key as the portal opens it, never shows it, and starts serving", async () => {
    const ops = await member(["ai"]);
    const refused = await ops.post("/api/ai/connections", {
      vendor: "openai",
      apiKey: "sk-wrong-0123456789",
      models: { standard: "gpt-5" },
    });
    expect([refused.statusCode, refused.json().error]).toEqual([400, "integration_key_invalid"]);
    const leaky = await ops.post("/api/ai/connections", {
      vendor: "openai",
      apiKey: OPENAI_KEY,
      models: { standard: "leaky" },
    });
    expect([leaky.statusCode, leaky.json().error]).toEqual([502, "integration_provider"]);
    expect(leaky.body).not.toContain(OPENAI_KEY);
    expect((await sql`select 1 from platform.ai_connections where tenant_id is null`).length).toBe(0);

    const listed = (
      await ops.post("/api/ai/models/list", { kind: "chat", vendor: "openai", apiKey: OPENAI_KEY })
    ).json();
    expect(listed).toEqual({
      models: [
        { id: "gpt-5", created: new Date(1_780_000_000_000).toISOString() },
        { id: "gpt-4.1", created: new Date(1_700_000_000_000).toISOString() },
      ],
      listed: true,
    });
    expect(
      (await ops.post("/api/ai/models/list", { kind: "embeddings", vendor: "openai", apiKey: OPENAI_KEY })).json()
        .models,
    ).toEqual([{ id: "text-embedding-3-small" }]);
    expect((await ops.post("/api/ai/voices/list", { vendor: "openai", apiKey: OPENAI_KEY })).json().voices[0]).toEqual({
      id: "alloy",
    });

    asked.length = 0;
    const added = await ops.post("/api/ai/connections", {
      vendor: "openai",
      apiKey: OPENAI_KEY,
      monthlyBudget: 50,
      models: { standard: "gpt-5", embeddings: "text-embedding-3-small", transcription: "whisper-1", speech: "tts-1" },
      prices: { standard: { input: 1.25, output: 10 } },
      voice: "marin",
    });
    expect(added.statusCode).toBe(201);
    expect(added.body).not.toContain(OPENAI_KEY);
    expect(asked.map((a) => a.path)).toEqual([
      "/v1/chat/completions",
      "/v1/embeddings",
      "/v1/audio/transcriptions",
      "/v1/audio/speech",
    ]);
    expect(JSON.parse(asked[0]!.body)).toMatchObject({ model: "gpt-5", store: false, max_completion_tokens: 16 });
    expect(JSON.parse(asked[3]!.body)).toMatchObject({ model: "tts-1", voice: "marin", input: "Hallo." });
    const { id, ai } = added.json();
    expect(ai.connections[0]).toMatchObject({
      id,
      name: "OpenAI",
      vendor: "openai",
      keyHint: "sk-ope…6789",
      monthlyBudget: 50,
      spentThisMonth: 0,
      checkError: null,
    });
    expect(ai.connections[0].models.standard).toMatchObject({
      model: "gpt-5",
      kind: "chat",
      inputPrice: 1.25,
      outputPrice: 10,
    });
    expect(ai.connections[0].models.speech.voice).toBe("marin");
    expect(ai.routes).toEqual({
      "chat.default": [id],
      embeddings: [id],
      "transcription.media": [id],
      "speech.narration": [id],
    });

    const [row] = await sql<
      { apiKey: string; updatedBy: string | null; accountName: string | null }[]
    >`select api_key, updated_by, account_name from platform.ai_connections where id = ${id}`;
    expect(row!.updatedBy).toBeNull();
    expect(row!.accountName).toMatch(/^127\.0\.0\.1:\d+ · 3$/);
    expect(await portalServes("chat.default", "standard")).toEqual({
      vendor: "openai",
      key: OPENAI_KEY,
      model: "gpt-5",
      kind: "chat",
    });
    expect(await portalServes("speech.narration", "speech")).toMatchObject({ model: "tts-1", kind: "speech" });
    expect(await sql`select tenant_id from platform.ai_models where connection_id = ${id}`).toEqual(
      Array(4).fill({ tenantId: null }),
    );
    expect(await sql`select enabled, updated_by from platform.ai_scope_settings where tenant_id is null`).toEqual([
      { enabled: false, updatedBy: null },
    ]);

    // A second provider of the same name gets a number; the stored key lists its models.
    asked.length = 0;
    const second = (
      await ops.post("/api/ai/connections", {
        vendor: "anthropic",
        apiKey: ANTHROPIC_KEY,
        name: "openai",
        models: { reasoning: "claude-opus-5-5" },
      })
    ).json();
    expect(second.ai.connections.map((c: { name: string }) => c.name)).toEqual(["OpenAI", "openai 2"]);
    expect(asked[0]).toMatchObject({ path: "/v1/messages" });
    expect(asked[0]!.headers["x-api-key"]).toBe(ANTHROPIC_KEY);
    const theirs = (await ops.post("/api/ai/models/list", { kind: "chat", connectionId: second.id })).json();
    expect(theirs.models).toEqual([
      { id: "claude-opus-5-5", label: "Claude Opus 5.5", created: "2026-08-01T00:00:00.000Z" },
    ]);

    // The task routes: the default needs a provider, a provider without the model can't serve, embeddings take one.
    expect((await ops.put("/api/ai/routing", { routes: { "chat.companion": [id] } })).json().error).toBe(
      "validation_failed",
    );
    expect(
      (await ops.put("/api/ai/routing", { routes: { "chat.default": [second.id], embeddings: [second.id] } }))
        .statusCode,
    ).toBe(400);
    expect(
      (await ops.put("/api/ai/routing", { routes: { "chat.default": [second.id], embeddings: [id, second.id] } }))
        .statusCode,
    ).toBe(400);
    expect((await ops.put("/api/ai/routing", { enabled: true, routes: {} })).json().error).toBe(
      "platform_ai_not_configured",
    );
    const routed = (
      await ops.put("/api/ai/routing", {
        enabled: true,
        routes: { "chat.default": [second.id, id], embeddings: [id], "speech.narration": [id] },
      })
    ).json();
    expect(routed.ai).toMatchObject({
      enabled: true,
      routes: { "chat.default": [second.id, id], embeddings: [id], "speech.narration": [id] },
    });
    expect(await portalServes("chat.default", "reasoning")).toMatchObject({ vendor: "anthropic", key: ANTHROPIC_KEY });

    // Changing a model of a role; removing the speech model drops narration.
    const changed = (
      await ops.patch(`/api/ai/connections/${id}`, {
        name: "OpenAI EU",
        models: { speech: null, standard: "gpt-4.1" },
        prices: { embeddings: { input: 0.02, output: null } },
      })
    ).json();
    const c = changed.ai.connections.find((x: { id: string }) => x.id === id);
    expect(c).toMatchObject({ name: "OpenAI EU" });
    expect(c.models.speech).toBeUndefined();
    expect(c.models.standard).toMatchObject({ model: "gpt-4.1", inputPrice: null });
    expect(c.models.embeddings.inputPrice).toBe(0.02);
    expect(changed.ai.routes["speech.narration"]).toBeUndefined();
    const [kept] = await sql<{ apiKey: string }[]>`select api_key from platform.ai_connections where id = ${id}`;
    expect(kept!.apiKey).toBe(row!.apiKey);

    // Checking again with the stored key; a refused key is kept as the check's failure.
    expect(
      (await ops.post(`/api/ai/connections/${id}/check`)).json().ai.connections.find((x: { id: string }) => x.id === id)
        .checkError,
    ).toBeNull();
    await sql`update platform.ai_connections set api_key = ${sealSecret(consoleKey, "sk-revoked-0123456789").toString("base64")} where id = ${id}`;
    const failing = (await ops.post(`/api/ai/connections/${id}/check`))
      .json()
      .ai.connections.find((x: { id: string }) => x.id === id);
    expect(failing.checkError).toMatch(/did not accept this key/);

    // Usage per provider, model and task.
    await sql`insert into ai_usage (tenant_id, feature, provider, model, input_tokens, output_tokens, purpose, connection_id, cost_eur) values
      (null, 'companion', 'openai', 'gpt-4.1', 100, 20, 'chat.companion', ${id}, 0.5), (null, 'companion', 'openai', 'gpt-4.1', 50, 10, 'chat.companion', ${id}, 0.25)`;
    const usage = (await ops.get("/api/ai/usage?days=7")).json();
    expect(usage.rows).toEqual([
      expect.objectContaining({
        connectionId: id,
        model: "gpt-4.1",
        purpose: "chat.companion",
        calls: 2,
        inputTokens: 150,
        outputTokens: 30,
        costEur: 0.75,
      }),
    ]);
    expect(
      (await ops.get("/api/ai")).json().ai.connections.find((x: { id: string }) => x.id === id).spentThisMonth,
    ).toBe(0.75);
    expect((await ops.get("/api/ai/usage?days=500")).statusCode).toBe(400);

    // Which languages the assistants speak: no speech output now, so all.
    const speech = (await ops.get("/api/ai/speech-languages")).json();
    expect(speech.speech).toBe(false);
    expect(speech.languages.every((l: { reads: boolean }) => l.reads)).toBe(true);

    expect((await ops.del(`/api/ai/connections/${second.id}`)).json().ai.routes).toEqual({
      "chat.default": [id],
      embeddings: [id],
    });
  }, 60_000);

  it("keeps each model's effort and each text task's own (portal ADR 0416)", async () => {
    const ops = await member(["ai"]);
    const added = await ops.post("/api/ai/connections", {
      vendor: "anthropic",
      apiKey: ANTHROPIC_KEY,
      models: { reasoning: "claude-opus-5-5" },
      efforts: { reasoning: "high", standard: "low" },
    });
    expect(added.statusCode).toBe(201);
    const { id } = added.json();
    // Only a chosen model takes an effort; the others have none to keep.
    expect(added.json().ai.connections[0].models.reasoning.effort).toBe("high");
    expect(await sql`select role, effort from platform.ai_models where connection_id = ${id}`).toEqual([
      { role: "reasoning", effort: "high" },
    ]);

    // Back to the platform default, then max; a wrong level is refused.
    const reset = (await ops.patch(`/api/ai/connections/${id}`, { efforts: { reasoning: null } })).json();
    expect(reset.ai.connections[0].models.reasoning.effort).toBeNull();
    expect((await ops.patch(`/api/ai/connections/${id}`, { efforts: { reasoning: "extreme" } })).statusCode).toBe(400);
    expect((await ops.patch(`/api/ai/connections/${id}`, { efforts: { embeddings: "low" } })).statusCode).toBe(400);
    await ops.patch(`/api/ai/connections/${id}`, { efforts: { reasoning: "max" } });
    // A new model for the role keeps the effort chosen for it.
    const swapped = (await ops.patch(`/api/ai/connections/${id}`, { models: { reasoning: "claude-opus-5" } })).json();
    expect(swapped.ai.connections[0].models.reasoning).toMatchObject({ model: "claude-opus-5", effort: "max" });

    // A task's own effort; left out, a task takes its models' again; only text tasks take one.
    const routes = { "chat.default": [id] };
    const saved = (
      await ops.put("/api/ai/routing", {
        routes,
        efforts: { "chat.companion": "low", "chat.studio.plan": "xhigh", "chat.memory": null },
      })
    ).json();
    expect(saved.ai.efforts).toEqual({ "chat.companion": "low", "chat.studio.plan": "xhigh" });
    expect((await ops.put("/api/ai/routing", { routes, efforts: { "speech.narration": "low" } })).json().error).toBe(
      "validation_failed",
    );
    // The switch alone (no efforts sent) leaves them.
    expect((await ops.put("/api/ai/routing", { enabled: true, routes })).json().ai.efforts).toEqual({
      "chat.companion": "low",
      "chat.studio.plan": "xhigh",
    });
    expect(
      (await ops.put("/api/ai/routing", { routes, efforts: { "chat.companion": "medium" } })).json().ai.efforts,
    ).toEqual({ "chat.companion": "medium" });
    expect(await sql`select purpose, effort, tenant_id from platform.ai_task_efforts`).toEqual([
      { purpose: "chat.companion", effort: "medium", tenantId: null },
    ]);

    const [audit] = await db.admin<{ detail: { efforts?: unknown } }[]>`
      select detail from admin.audit where action = 'ai.routing_changed' order by at desc, id desc limit 1`;
    expect(audit?.detail.efforts).toEqual({ "chat.companion": "medium" });
  }, 60_000);

  it("keeps a text model's cache prices apart from its input price (portal ADR 0418)", async () => {
    const ops = await member(["ai"]);
    const added = (
      await ops.post("/api/ai/connections", {
        vendor: "anthropic",
        apiKey: ANTHROPIC_KEY,
        models: { reasoning: "claude-opus-5-5" },
        prices: { reasoning: { input: 4, output: 20, cacheRead: 0.4, cacheWrite: 5 } },
      })
    ).json();
    expect(added.ai.connections[0].models.reasoning).toMatchObject({
      inputPrice: 4,
      outputPrice: 20,
      cacheReadPrice: 0.4,
      cacheWritePrice: 5,
    });
    // Only the read price given: the write price stays; input and output as sent.
    const changed = (
      await ops.patch(`/api/ai/connections/${added.id}`, {
        prices: { reasoning: { input: 4, output: 20, cacheRead: 0.5 } },
      })
    ).json();
    expect(changed.ai.connections[0].models.reasoning).toMatchObject({ cacheReadPrice: 0.5, cacheWritePrice: 5 });
    // Without cache prices sent, the stored ones stay; a new model drops them with its old prices.
    expect(
      (await ops.patch(`/api/ai/connections/${added.id}`, { prices: { reasoning: { input: 5, output: 25 } } })).json()
        .ai.connections[0].models.reasoning,
    ).toMatchObject({ inputPrice: 5, cacheReadPrice: 0.5 });
    expect(
      (await ops.patch(`/api/ai/connections/${added.id}`, { models: { reasoning: "claude-opus-5" } })).json().ai
        .connections[0].models.reasoning,
    ).toMatchObject({ inputPrice: null, cacheReadPrice: null, cacheWritePrice: null });
  }, 60_000);

  it("never reaches an organisation's providers", async () => {
    const ops = await member(["ai"]);
    const org = await organisationWithProvider();
    const mine = (
      await ops.post("/api/ai/connections", { vendor: "openai", apiKey: OPENAI_KEY, models: { standard: "gpt-5" } })
    ).json();
    expect(mine.ai.connections.map((c: { id: string }) => c.id)).toEqual([mine.id]);
    expect((await ops.patch(`/api/ai/connections/${org.connection}`, { name: "Taken" })).statusCode).toBe(404);
    expect((await ops.del(`/api/ai/connections/${org.connection}`)).statusCode).toBe(404);
    expect((await ops.post(`/api/ai/connections/${org.connection}/check`)).statusCode).toBe(404);
    expect((await ops.post("/api/ai/models/list", { connectionId: org.connection })).statusCode).toBe(404);
    expect((await ops.post("/api/ai/voices/list", { connectionId: org.connection })).statusCode).toBe(404);
    expect((await ops.put("/api/ai/routing", { routes: { "chat.default": [org.connection] } })).json().error).toBe(
      "validation_failed",
    );
    expect((await ops.put("/api/ai/routing", { routes: { "chat.default": [mine.id] } })).statusCode).toBe(200);
    await sql`insert into ai_task_efforts (tenant_id, purpose, effort) values (${org.tenant}, 'chat.default', 'high')`;
    expect(
      (await ops.put("/api/ai/routing", { routes: { "chat.default": [mine.id] }, efforts: {} })).json().ai.efforts,
    ).toEqual({});
    await ops.del(`/api/ai/connections/${mine.id}`);
    await ops.put("/api/ai/platform", { enabled: false });
    expect(await sql`select effort from ai_task_efforts where tenant_id = ${org.tenant}`).toEqual([{ effort: "high" }]);
    // Their provider, model, route and name stay as they were.
    expect(await sql`select name from ai_connections where id = ${org.connection}`).toEqual([{ name: "Their OpenAI" }]);
    expect(await sql`select purpose from ai_task_routes where tenant_id = ${org.tenant}`).toEqual([
      { purpose: "chat.default" },
    ]);
    expect(await sql`select model from ai_models where tenant_id = ${org.tenant}`).toEqual([{ model: "gpt-5" }]);
    expect(await sql`select 1 from ai_scope_settings where tenant_id = ${org.tenant}`).toEqual([]);
  }, 60_000);

  it("refuses an own server's redirect, and never follows it with the key", async () => {
    const ops = await member(["ai"]);
    const base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
    expect(
      (await ops.post("/api/ai/connections", { vendor: "compatible", models: { standard: "llama" } })).json().error,
    ).toBe("validation_failed");
    expect(
      (
        await ops.post("/api/ai/connections", {
          vendor: "compatible",
          endpoint: "ftp://x.test",
          models: { standard: "llama" },
        })
      ).json().error,
    ).toBe("llm_endpoint_insecure");
    const moved = await ops.post("/api/ai/connections", {
      vendor: "compatible",
      endpoint: `${base}/moved`,
      apiKey: OPENAI_KEY,
      models: { standard: "llama" },
    });
    expect([moved.statusCode, moved.json().error]).toEqual([502, "integration_provider"]);
    expect(asked.map((a) => a.path)).toEqual(["/moved/v1/chat/completions"]);
  });
});

describe("the platform's language model in one step", () => {
  it("sets the model serving Standard first, keeps the key for the same vendor and removes it", async () => {
    const ops = await member(["ai"]);
    const auditor = await member(["auditor"]);
    expect((await auditor.get("/api/ai/platform")).json().platformAi).toEqual({
      enabled: false,
      vendor: null,
      model: null,
      endpoint: null,
      keyHint: null,
      configured: false,
      updatedAt: null,
    });
    expect((await ops.put("/api/ai/platform", { enabled: true })).json().error).toBe("platform_ai_not_configured");
    expect((await ops.put("/api/ai/platform", { enabled: true, vendor: "anthropic" })).json().error).toBe(
      "validation_failed",
    );
    expect(
      (await ops.put("/api/ai/platform", { enabled: true, vendor: "anthropic", apiKey: "sk-ant-wrong-012345" })).json()
        .error,
    ).toBe("integration_key_invalid");

    const saved = (
      await ops.put("/api/ai/platform", { enabled: true, vendor: "anthropic", apiKey: ANTHROPIC_KEY })
    ).json().platformAi;
    expect(saved).toMatchObject({
      enabled: true,
      vendor: "anthropic",
      model: "claude-opus-5-5",
      keyHint: "sk-ant…6789",
      configured: true,
    });
    expect(JSON.stringify(saved)).not.toContain(ANTHROPIC_KEY);
    expect(await portalServes("chat.default", "standard")).toEqual({
      vendor: "anthropic",
      key: ANTHROPIC_KEY,
      model: "claude-opus-5-5",
      kind: "chat",
    });
    // The stored key lists the models and stays for another model of the same vendor.
    expect((await ops.post("/api/ai/platform/models", { vendor: "anthropic" })).json().models[0].id).toBe(
      "claude-opus-5-5",
    );
    const again = (
      await ops.put("/api/ai/platform", { enabled: true, vendor: "anthropic", model: "claude-sonnet-5" })
    ).json().platformAi;
    expect(again).toMatchObject({ model: "claude-sonnet-5", keyHint: "sk-ant…6789" });
    expect((await sql`select 1 from platform.ai_connections where tenant_id is null`).length).toBe(1);
    // Another vendor takes first place; the one it replaced goes, as no task uses it.
    const swapped = (
      await ops.put("/api/ai/platform", { enabled: true, vendor: "openai", apiKey: OPENAI_KEY, model: "gpt-5" })
    ).json().platformAi;
    expect(swapped).toMatchObject({ vendor: "openai", model: "gpt-5" });
    expect(await sql`select vendor from platform.ai_connections where tenant_id is null`).toEqual([
      { vendor: "openai" },
    ]);
    expect((await ops.get("/api/ai")).json().ai.enabled).toBe(true);

    const removed = (await ops.del("/api/ai/platform")).json().platformAi;
    expect(removed).toMatchObject({ enabled: false, vendor: null, configured: false });
    expect((await sql`select 1 from platform.ai_connections where tenant_id is null`).length).toBe(0);
  }, 60_000);
});

describe("the platform's DeepL key", () => {
  it("checks the key, seals it as the portal opens it and shows only its hint", async () => {
    const ops = await member(["ai"]);
    const auditor = await member(["auditor"]);
    expect((await auditor.get("/api/deepl")).json()).toEqual({ configured: false, keyHint: null, updatedAt: null });
    expect((await ops.keyless.put("/api/deepl", { apiKey: DEEPL_KEY })).json().error).toBe("no_console_key");
    expect((await ops.put("/api/deepl", { apiKey: "deepl-wrong-0123" })).json().error).toBe("integration_key_invalid");
    const saved = await ops.put("/api/deepl", { apiKey: DEEPL_KEY });
    expect(saved.json()).toMatchObject({ configured: true, keyHint: "deepl-…9:fx" });
    expect(saved.body).not.toContain(DEEPL_KEY);
    // As the portal reads it: raw sealed bytes, opened with kms.openSecret.
    const [row] = await sql<
      { apiKey: Buffer; updatedBy: string | null }[]
    >`select api_key, updated_by from platform_deepl`;
    expect(openSecret(consoleKey, row!.apiKey)).toBe(DEEPL_KEY);
    expect(row!.updatedBy).toBeNull();
    expect(asked.at(-1)).toMatchObject({ path: "/v2/usage" });
    expect((await auditor.get("/api/deepl")).json().keyHint).toBe("deepl-…9:fx");
    expect((await ops.del("/api/deepl")).json().configured).toBe(false);
  });
});
