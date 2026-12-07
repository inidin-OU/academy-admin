/** Language models: a provider's answer to a ping, and checking a key and model. */
import { LLM_VENDOR_NAMES, llmDefaultModels, type LlmVendor } from "../ai-catalog.js";
import { ProviderError } from "../web-search.js";
import { Caller, outbound, v1, bearer, answerError } from "./net.js";

// ── Language models ──

/** One tiny request of each vendor's client (the portal's providers' check()). */
export async function pingLlm(
  caller: Caller,
  s: { vendor: LlmVendor; apiKey?: string; model: string; baseUrl?: string },
): Promise<void> {
  const { urls } = caller;
  const signal = AbortSignal.timeout(30_000);
  if (s.vendor === "anthropic") {
    const res = await outbound(caller, `${urls.anthropicUrl}/v1/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "anthropic-version": "2023-06-01",
        ...(s.apiKey ? { "x-api-key": s.apiKey } : {}),
      },
      body: JSON.stringify({ model: s.model, max_tokens: 1, messages: [{ role: "user", content: "ping" }] }),
      signal,
    });
    if (!res.ok) throw await answerError("anthropic", res);
    await res.text();
    return;
  }
  if (s.vendor === "gemini") {
    const res = await outbound(
      caller,
      `${urls.geminiUrl}/v1beta/models/${encodeURIComponent(s.model)}:generateContent`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": s.apiKey ?? "" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: "ping" }] }],
          generationConfig: { maxOutputTokens: 16 },
        }),
        signal,
      },
    );
    if (!res.ok) throw await answerError("gemini", res);
    await res.text();
    return;
  }
  if (s.vendor === "compatible" && !s.baseUrl) throw new Error("an own OpenAI-compatible server needs its address");
  const base =
    s.vendor === "compatible"
      ? v1(s.baseUrl!)
      : (s.baseUrl ?? `${s.vendor === "openai" ? urls.openaiUrl : urls.mistralUrl}/v1`).replace(/\/$/, "");
  const tokens = s.vendor === "openai" ? { max_completion_tokens: 16 } : { max_tokens: 16 };
  const res = await outbound(caller, `${base}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", ...bearer(s.apiKey) },
    body: JSON.stringify({
      model: s.model,
      ...(s.vendor === "openai" ? { store: false } : {}),
      messages: [{ role: "user", content: "ping" }],
      ...tokens,
    }),
    signal,
  });
  if (!res.ok) throw await answerError(s.vendor, res);
  await res.text();
}

/** A language model answers with this key and model (the portal's checkLlm); failures become ProviderError. */
export async function checkLlm(
  caller: Caller,
  s: { vendor: LlmVendor; apiKey?: string; model?: string; baseUrl?: string },
): Promise<void> {
  const name = LLM_VENDOR_NAMES[s.vendor];
  try {
    const model = s.model ?? (s.vendor === "compatible" ? undefined : llmDefaultModels[s.vendor]);
    if (!model) throw new Error("an own OpenAI-compatible server needs a model name");
    await pingLlm(caller, { ...s, model });
  } catch (err) {
    let status = typeof (err as { status?: unknown }).status === "number" ? (err as { status: number }).status : 0;
    const message = err instanceof Error ? err.message : String(err);
    // Gemini answers a wrong key with 400 "API key not valid".
    if (status === 400 && /api[ _]?key/i.test(message)) status = 401;
    throw new ProviderError(name, status, status ? message : `the server could not be reached: ${message}`);
  }
}
