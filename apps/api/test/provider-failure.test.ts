// Covers a provider's failure, including the case “names an account without credit, whatever the key”.
import { describe, expect, it } from "vitest";
import { providerFailure } from "../src/ai-providers.js";
import { ProviderError, providerCode } from "../src/web-search.js";

/** A provider's failure says why, in the provider's words: an empty account isn't a wrong key (owner, 30.11.). */
describe("a provider's failure", () => {
  const answer = (status: number, message: string) =>
    providerFailure(new ProviderError("Mojeek", status, message)) as { status: number; code: string; message: string };

  it("names an account without credit, whatever the key", () => {
    expect(answer(402, "Payment Required")).toMatchObject({
      status: 402,
      code: "integration_no_credit",
      message: "Mojeek: Payment Required",
    });
    expect(answer(502, "Access Denied: insufficient credit balance")).toMatchObject({ code: "integration_no_credit" });
    expect(answer(429, "You exceeded your current quota, please check your plan and billing details")).toMatchObject({
      code: "integration_no_credit",
    });
  });

  it("keeps a refused key apart, with what the provider said", () => {
    expect(answer(401, "Access Denied: invalid key/password")).toMatchObject({
      status: 400,
      code: "integration_key_invalid",
      message: "Mojeek did not accept this key: Access Denied: invalid key/password",
    });
  });

  it("passes any other failure on with the provider's words", () => {
    expect(answer(503, "Service temporarily unavailable")).toMatchObject({
      status: 502,
      code: "integration_provider",
      message: "Mojeek: Service temporarily unavailable",
    });
  });

  it("leaves other errors as they are", () => {
    const err = new Error("boom");
    expect(providerFailure(err)).toBe(err);
  });

  it("knows an empty account by the provider's code, whatever its words (portal ADR 0527)", () => {
    const openai = {
      error: { message: "Kontingent erschöpft", type: "insufficient_quota", code: "insufficient_quota" },
    };
    const err = new ProviderError("OpenAI", 429, openai.error.message, providerCode(openai));
    expect(providerFailure(err)).toMatchObject({ code: "integration_no_credit" });
    expect(new ProviderError("OpenAI", 429, "Rate limit reached", "rate_limit_exceeded").noCredit).toBe(false);
  });

  it("reads the most specific code an answer gives", () => {
    const google = { error: { code: 400, status: "INVALID_ARGUMENT", details: [{}, { reason: "API_KEY_INVALID" }] } };
    expect(providerCode(google)).toBe("API_KEY_INVALID");
    expect(providerCode({ error: { type: "billing_error", message: "…" } })).toBe("billing_error");
    expect(providerCode({ detail: { status: "quota_exceeded" } })).toBe("quota_exceeded");
    expect(providerCode({ error: "plain words" })).toBeNull();
    expect(providerCode(undefined)).toBeNull();
  });
});
