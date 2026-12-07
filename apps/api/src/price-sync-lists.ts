/*
 * Reading the two public price lists' forms for the AI price sync (price-sync.ts): OpenRouter's model
 * list and the ECB's daily reference rate. Everything read is untrusted: validated, and models
 * the lists can't price are left out.
 */
import { z } from "zod";
import type { AiVendor } from "./ai-catalog.js";
import { perMillion, type RawList } from "./litellm.js";

/** Vendors the lists can price, by their name in each list. */
const OPENROUTER_VENDOR: Record<string, AiVendor> = {
  anthropic: "anthropic",
  openai: "openai",
  mistralai: "mistral",
  google: "gemini",
};
const OpenRouterList = z.object({
  data: z
    .array(
      z
        .object({
          id: z.string().min(1).max(200),
          pricing: z
            .object({
              prompt: z.unknown(),
              completion: z.unknown(),
              input_cache_read: z.unknown().optional(),
              input_cache_write: z.unknown().optional(),
            })
            .passthrough(),
        })
        .passthrough(),
    )
    .max(20_000),
});

/** OpenRouter's model list: `anthropic/claude-…` ids; variants such as `:free` are other offers and left out. */
export function parseOpenRouter(body: unknown): RawList {
  const parsed = OpenRouterList.safeParse(body);
  if (!parsed.success) throw new Error("OpenRouter's list has an unexpected form");
  const out: RawList = [];
  for (const m of parsed.data.data) {
    if (m.id.includes(":")) continue;
    const [prefix, ...rest] = m.id.split("/");
    const vendor = OPENROUTER_VENDOR[prefix!.toLowerCase()];
    if (!vendor || !rest.length) continue;
    const input = perMillion(m.pricing.prompt);
    const output = perMillion(m.pricing.completion);
    if (input === null || output === null) continue;
    out.push({
      vendor,
      id: rest.join("/"),
      input,
      output,
      cacheRead: perMillion(m.pricing.input_cache_read),
      cacheWrite: perMillion(m.pricing.input_cache_write),
    });
  }
  return out;
}

/** The ECB's daily reference rate: dollars per euro, and its day. */
export function parseEcb(xml: string): { usdPerEur: number; date: string } {
  const rate = /currency=['"]USD['"]\s+rate=['"]([0-9.]+)['"]/.exec(xml)?.[1];
  const date = /time=['"](\d{4}-\d{2}-\d{2})['"]/.exec(xml)?.[1];
  const n = Number(rate);
  if (!rate || !date || !Number.isFinite(n) || n < 0.5 || n > 2.5)
    throw new Error("the ECB's rates have an unexpected form");
  return { usdPerEur: n, date };
}
