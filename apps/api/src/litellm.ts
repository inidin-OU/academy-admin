import { z } from "zod";
import type { AiVendor } from "./ai-catalog.js";

/*
 * LiteLLM's public price file, downloaded once a day by the price sync (price-sync.ts). Two readings
 * of the one file: the chat prices the sync compares with OpenRouter's (portal ADR 0421), and the
 * vendors' models per use that the website assistant's page offers (model-catalog.ts, migration
 * 0028). The file is untrusted: every value is checked, implausible ones are left out.
 */

/** Dollars per million tokens above this are taken for a mistake in the list. */
const MAX_PER_MILLION = 1_000;

/** A price per token as the lists write it (a number or a string); a dollar amount per million, or null when missing or implausible. */
export function perMillion(raw: unknown): number | null {
  const n = dollars(raw);
  if (n === null) return null;
  // Rounded to a millionth: 0.000002 × 1,000,000 is 2, not 1.9999999999999998.
  const m = Math.round(n * 1_000_000 * 1_000_000) / 1_000_000;
  return m > 0 && m <= MAX_PER_MILLION ? m : null;
}

/** A dollar amount as the lists write it (number or numeric string); null when missing or not a positive number. */
function dollars(raw: unknown): number | null {
  const n =
    typeof raw === "number"
      ? raw
      : typeof raw === "string" && /^\d+(\.\d+)?(e-?\d+)?$/i.test(raw.trim())
        ? Number(raw)
        : Number.NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** One list's prices in dollars per million tokens, by vendor and the list's id. */
export type RawList = {
  vendor: AiVendor;
  id: string;
  input: number;
  output: number;
  cacheRead: number | null;
  cacheWrite: number | null;
}[];

const LITELLM_VENDOR: Record<string, AiVendor> = {
  anthropic: "anthropic",
  openai: "openai",
  mistral: "mistral",
  gemini: "gemini",
};

const LiteLlmEntry = z
  .object({
    litellm_provider: z.string().max(80).optional(),
    mode: z.string().max(40).optional(),
    input_cost_per_token: z.unknown().optional(),
    output_cost_per_token: z.unknown().optional(),
    cache_read_input_token_cost: z.unknown().optional(),
    cache_creation_input_token_cost: z.unknown().optional(),
    input_cost_per_audio_token: z.unknown().optional(),
    output_cost_per_audio_token: z.unknown().optional(),
    input_cost_per_second: z.unknown().optional(),
    input_cost_per_character: z.unknown().optional(),
    supports_reasoning: z.unknown().optional(),
    supported_endpoints: z.unknown().optional(),
    deprecation_date: z.unknown().optional(),
    successor_model: z.unknown().optional(),
  })
  .passthrough();
type Entry = z.infer<typeof LiteLlmEntry>;

const isObject = (body: unknown): body is Record<string, unknown> =>
  !!body && typeof body === "object" && !Array.isArray(body);
/** The file's model name without a vendor prefix (mistral/mistral-large-4 → mistral-large-4). */
const bare = (key: string) => (key.includes("/") ? key.slice(key.lastIndexOf("/") + 1) : key);

/** LiteLLM's price file: keys with or without a vendor prefix; only chat models of the vendors' own APIs (not Bedrock, Vertex or Azure). */
export function parseLiteLlm(body: unknown): RawList {
  if (!isObject(body)) throw new Error("LiteLLM's price file has an unexpected form");
  const out: RawList = [];
  for (const [key, raw] of Object.entries(body).slice(0, 50_000)) {
    if (key.length > 200 || key === "sample_spec") continue;
    const entry = LiteLlmEntry.safeParse(raw);
    if (!entry.success) continue;
    const vendor = LITELLM_VENDOR[(entry.data.litellm_provider ?? "").toLowerCase()];
    if (!vendor || (entry.data.mode && entry.data.mode !== "chat")) continue;
    const input = perMillion(entry.data.input_cost_per_token);
    const output = perMillion(entry.data.output_cost_per_token);
    if (input === null || output === null) continue;
    out.push({
      vendor,
      id: bare(key),
      input,
      output,
      cacheRead: perMillion(entry.data.cache_read_input_token_cost),
      cacheWrite: perMillion(entry.data.cache_creation_input_token_cost),
    });
  }
  return out;
}

// ── The vendors' models per use (the website assistant's lists) ──

export const CATALOG_VENDORS = ["anthropic", "openai", "mistral"] as const;
export type CatalogVendor = (typeof CATALOG_VENDORS)[number];
export const CATALOG_MODES = ["chat", "audio_transcription", "audio_speech", "realtime"] as const;
export type CatalogMode = (typeof CATALOG_MODES)[number];

/** Euros; each only when the list gives it. */
export interface CatalogPrice {
  /** Per million tokens. */
  in?: number;
  out?: number;
  cacheRead?: number;
  /** Per million audio tokens. */
  audioIn?: number;
  audioOut?: number;
  /** Per minute of audio. */
  minute?: number;
  /** Per million characters. */
  millionChars?: number;
}

export interface CatalogEntry {
  vendor: CatalogVendor;
  mode: CatalogMode;
  model: string;
  price: CatalogPrice;
  endpoints: string[];
  reasoning: boolean;
  deprecation: string | null;
  successor: string | null;
}

/** The most models kept: LiteLLM lists about 300 of the three vendors in these modes. */
const MAX_ENTRIES = 2_000;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/;
const ENDPOINT = /^\/v1\/[a-z0-9_/-]{1,80}$/;

const round = (n: number) => Math.round(n * 10_000) / 10_000;

/** A dollar price per unit as euros per `per` units, when it lies at or below `max` euros (else taken for a mistake). */
function euros(raw: unknown, per: number, usdPerEur: number, max: number): number | undefined {
  const d = dollars(raw);
  if (d === null) return undefined;
  const e = round((d * per) / usdPerEur);
  return e > 0 && e <= max ? e : undefined;
}

/** An entry's prices in the units the site uses, in euros; a cache price not below the input price is left out. */
function priceOf(d: Entry, usdPerEur: number): CatalogPrice {
  const million = (raw: unknown) => euros(raw, 1_000_000, usdPerEur, MAX_PER_MILLION);
  const all: CatalogPrice = {
    in: million(d.input_cost_per_token),
    out: million(d.output_cost_per_token),
    cacheRead: million(d.cache_read_input_token_cost),
    audioIn: million(d.input_cost_per_audio_token),
    audioOut: million(d.output_cost_per_audio_token),
    minute: euros(d.input_cost_per_second, 60, usdPerEur, 10),
    millionChars: million(d.input_cost_per_character),
  };
  if (all.cacheRead !== undefined && (all.in === undefined || all.cacheRead >= all.in)) all.cacheRead = undefined;
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined)) as CatalogPrice;
}

const day = (raw: unknown): string | null =>
  typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw) && !Number.isNaN(Date.parse(raw)) ? raw : null;

/** One key of the file as a catalog entry, or null when it is no model of the three vendors' own APIs in the four modes. */
function catalogEntry(key: string, raw: unknown, usdPerEur: number): CatalogEntry | null {
  const e = LiteLlmEntry.safeParse(raw);
  if (!e.success) return null;
  const d = e.data;
  const vendor = (d.litellm_provider ?? "").toLowerCase() as CatalogVendor;
  const mode = (d.mode ?? "") as CatalogMode;
  const model = bare(key);
  if (!CATALOG_VENDORS.includes(vendor) || !CATALOG_MODES.includes(mode) || !MODEL.test(model)) return null;
  const endpoints = Array.isArray(d.supported_endpoints) ? d.supported_endpoints : [];
  return {
    vendor,
    mode,
    model,
    price: priceOf(d, usdPerEur),
    endpoints: endpoints.filter((x): x is string => typeof x === "string" && ENDPOINT.test(x)).slice(0, 20),
    reasoning: d.supports_reasoning === true,
    deprecation: day(d.deprecation_date),
    successor: typeof d.successor_model === "string" && MODEL.test(d.successor_model) ? d.successor_model : null,
  };
}

/**
 * The file's models of Anthropic's, OpenAI's and Mistral's own APIs (not Azure, Bedrock or Vertex)
 * in the four modes the site uses, with euro prices at the given rate; [] for a file of another form.
 */
export function parseCatalog(body: unknown, usdPerEur: number): CatalogEntry[] {
  if (!isObject(body)) return [];
  const out: CatalogEntry[] = [];
  const seen = new Set<string>();
  for (const [key, raw] of Object.entries(body).slice(0, 50_000)) {
    if (out.length >= MAX_ENTRIES) break;
    const entry = catalogEntry(key, raw, usdPerEur);
    if (!entry) continue;
    const id = `${entry.vendor}|${entry.mode}|${entry.model}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(entry);
  }
  return out;
}
