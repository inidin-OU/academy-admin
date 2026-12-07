/** What a provider's form sends: the model lists to load, a new provider, or only what changed on one. */
import {
  isText,
  MODEL_ROLES,
  takesEffort,
  type AiVendor,
  type ConnectionView,
  type Effort,
  type ModelRole,
} from "@/lib/ai";
import { amountOf } from "./common";
import type { Prices } from "./model-fields";

/** The form as the bodies read it. */
export interface ProviderInput {
  vendor: AiVendor;
  key: string;
  endpoint: string;
  name: string;
  models: Partial<Record<ModelRole, string>>;
  prices: Prices;
  efforts: Partial<Record<ModelRole, Effort | "">>;
  chosen: ModelRole[];
}

/** Whether a new provider's address goes along: an own server, Azure, or ElevenLabs with an address given. */
const sendsEndpoint = (f: Pick<ProviderInput, "vendor" | "endpoint">) =>
  f.vendor === "compatible" || f.vendor === "azure" || (f.vendor === "elevenlabs" && !!f.endpoint.trim());

/** What loading the lists of models and voices asks with: the stored provider, or the vendor with its address and key. */
export const listBody = (f: ProviderInput, connection: ConnectionView | undefined) =>
  connection
    ? { connectionId: connection.id, ...(f.key ? { apiKey: f.key } : {}) }
    : {
        vendor: f.vendor,
        ...(sendsEndpoint(f) ? { endpoint: f.endpoint.trim() } : {}),
        ...(f.key ? { apiKey: f.key } : {}),
      };

/** A role's prices; text models with their cache prices (portal ADR 0418). */
export const priceOf = (prices: Prices, role: ModelRole) => {
  const base = { input: amountOf(prices[role]?.input ?? ""), output: amountOf(prices[role]?.output ?? "") };
  return isText(role)
    ? {
        ...base,
        cacheRead: amountOf(prices[role]?.cacheRead ?? ""),
        cacheWrite: amountOf(prices[role]?.cacheWrite ?? ""),
      }
    : base;
};

/** A new provider: everything given. */
export function addBody(f: ProviderInput, budget: number | null, voice: string) {
  const textChosen = f.chosen.filter(isText);
  const rolePrices: Record<string, { input: number | null; output: number | null }> = {};
  for (const r of f.chosen) {
    const p = priceOf(f.prices, r);
    if (Object.values(p).some((v) => v !== null)) rolePrices[r] = p;
  }
  return {
    vendor: f.vendor,
    ...(f.name.trim() ? { name: f.name.trim() } : {}),
    ...(f.key ? { apiKey: f.key } : {}),
    ...(sendsEndpoint(f) ? { endpoint: f.endpoint.trim() } : {}),
    monthlyBudget: budget,
    models: Object.fromEntries(f.chosen.map((r) => [r, f.models[r]!.trim()])),
    ...(Object.keys(rolePrices).length ? { prices: rolePrices } : {}),
    ...(takesEffort(f.vendor) && textChosen.some((r) => f.efforts[r])
      ? { efforts: Object.fromEntries(textChosen.filter((r) => f.efforts[r]).map((r) => [r, f.efforts[r]])) }
      : {}),
    ...(voice ? { voice } : {}),
  };
}

/** The efforts that differ from the stored ones. */
function changedEfforts(f: ProviderInput, c: ConnectionView): Record<string, Effort | null> {
  const changed: Record<string, Effort | null> = {};
  if (takesEffort(f.vendor))
    for (const r of f.chosen.filter(isText))
      if ((f.efforts[r] || null) !== (c.models[r]?.effort ?? null)) changed[r] = f.efforts[r] || null;
  return changed;
}

/** Whether a role's prices differ from the stored ones, cache prices included where the role has them. */
function priceChanged(p: ReturnType<typeof priceOf>, old: ConnectionView["models"][ModelRole]) {
  const cacheChanged =
    "cacheRead" in p &&
    (p.cacheRead !== (old?.cacheReadPrice ?? null) || p.cacheWrite !== (old?.cacheWritePrice ?? null));
  return p.input !== (old?.inputPrice ?? null) || p.output !== (old?.outputPrice ?? null) || cacheChanged;
}

/** The models that differ from the stored ones, and the prices of a changed model or a changed price. */
function changedModels(f: ProviderInput, c: ConnectionView) {
  const models: Record<string, string | null> = {};
  const prices: Record<string, { input: number | null; output: number | null }> = {};
  for (const r of MODEL_ROLES) {
    const now = f.models[r]?.trim() || null;
    const before = c.models[r]?.model ?? null;
    if (now !== before) models[r] = now;
    if (!now) continue;
    const p = priceOf(f.prices, r);
    if (now !== before || priceChanged(p, c.models[r])) prices[r] = p;
  }
  return { models, prices };
}

/** A stored provider: only what changed. */
export function updateBody(f: ProviderInput, c: ConnectionView, budget: number | null, voice: string) {
  const efforts = changedEfforts(f, c);
  const { models, prices } = changedModels(f, c);
  const reached = f.vendor === "compatible" || f.vendor === "azure" || f.vendor === "elevenlabs";
  return {
    ...(f.name.trim() && f.name.trim() !== c.name ? { name: f.name.trim() } : {}),
    ...(f.key ? { apiKey: f.key } : {}),
    ...(reached && f.endpoint.trim() && f.endpoint.trim() !== c.endpoint ? { endpoint: f.endpoint.trim() } : {}),
    ...(budget !== c.monthlyBudget ? { monthlyBudget: budget } : {}),
    ...(Object.keys(models).length ? { models } : {}),
    ...(Object.keys(prices).length ? { prices } : {}),
    ...(Object.keys(efforts).length ? { efforts } : {}),
    ...(voice && voice !== (c.models.speech?.voice ?? null) ? { voice } : {}),
  };
}
