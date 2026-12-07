/**
 * The AI area's requests, as the portal's contracts (ai-connections.ts, operator.ts, premium.ts): one place for
 * the forms every AI route file reads.
 */
import { z } from "zod";
import {
  MAX_ROUTE_MODELS,
  aiChatRoles,
  aiEfforts,
  aiModelKinds,
  aiModelRoles,
  aiPurposes,
  aiVendors,
  llmVendors,
  type AiModelRole,
} from "../ai-catalog.js";
import { PRICE_SOURCES } from "../price-sync.js";

/** A stored provider's or model's id in the path. */
export const IdParams = z.object({ id: z.uuid() });
const Vendor = z.enum(aiVendors);
const name = z.string().trim().min(1).max(80);
const apiKey = z.string().trim().min(8).max(500);
const price = z.number().min(0).max(100_000);
const modelName = z.string().trim().min(1).max(200);
const voiceName = z.string().trim().min(1).max(200);
const RoleModels = z.partialRecord(z.enum(aiModelRoles), modelName.nullable());
/** Per role; text models may add their cache prices (portal ADR 0418): left out, the stored ones stay. */
const RolePrices = z.partialRecord(
  z.enum(aiModelRoles),
  z.object({
    input: price.nullable(),
    output: price.nullable(),
    cacheRead: price.nullable().optional(),
    cacheWrite: price.nullable().optional(),
  }),
);
/** One role's prices as a request gives them. */
export type RolePrice = z.infer<typeof RolePrices>[AiModelRole];
const Effort = z.enum(aiEfforts);
/** How hard each language model thinks (portal ADR 0416); null: the platform default. */
const RoleEfforts = z.partialRecord(z.enum(aiChatRoles), Effort.nullable());
/** A new provider in one step: vendor, key, address, budget, and a model per role. */
export const CreateConnection = z.object({
  name: name.optional(),
  vendor: Vendor,
  apiKey: apiKey.optional(),
  endpoint: z.url().max(500).optional(),
  monthlyBudget: price.nullable().optional(),
  models: RoleModels,
  prices: RolePrices.optional(),
  efforts: RoleEfforts.optional(),
  voice: voiceName.optional(),
});
/** A stored provider's changes: what is left out stays, a model set to null goes. */
export const UpdateConnection = z.object({
  name: name.optional(),
  apiKey: apiKey.optional(),
  endpoint: z.url().max(500).nullable().optional(),
  monthlyBudget: price.nullable().optional(),
  models: RoleModels.optional(),
  prices: RolePrices.optional(),
  efforts: RoleEfforts.optional(),
  voice: voiceName.optional(),
});
/** Which models a key may use: for a new provider by vendor and key, or a stored one by its id. */
export const ListProviderModels = z.object({
  kind: z.enum(aiModelKinds).default("chat"),
  vendor: Vendor.optional(),
  apiKey: apiKey.optional(),
  endpoint: z.url().max(500).optional(),
  connectionId: z.uuid().optional(),
});
/** Which voices a speech output model may read with, for a new or a stored provider. */
export const ListVoices = ListProviderModels.omit({ kind: true });
/** The providers of every task in order, the tasks' own efforts and the platform's switch. */
export const SaveRouting = z.object({
  enabled: z.boolean().optional(),
  routes: z.partialRecord(z.enum(aiPurposes), z.array(z.uuid()).max(MAX_ROUTE_MODELS)),
  /** Text tasks' own effort, all of them (one left out or null takes its models' own); left out: unchanged. */
  efforts: z.partialRecord(z.enum(aiPurposes), Effort.nullable()).optional(),
});
const LlmVendor = z.enum(llmVendors);
/** Which language models the platform's key may use for the companion. */
export const ListPlatformModels = z.object({
  apiKey: apiKey.optional(),
  endpoint: z.url().max(500).optional(),
  vendor: LlmVendor.optional(),
});
/** The platform's AI switch and, with a vendor, the language model that serves "Standard" first. */
export const SavePlatformAi = z.object({
  enabled: z.boolean(),
  vendor: LlmVendor.optional(),
  apiKey: apiKey.optional(),
  model: z.string().trim().min(1).max(100).optional(),
  endpoint: z.url().max(500).optional(),
});
/** The price sync's settings (the portal's ADR 0421): automatic changes on or off, how far the two lists may differ. */
export const SavePriceSync = z.object({
  autoApply: z.boolean().optional(),
  tolerance: z.number().min(0.01).max(0.5).optional(),
});
/** Which list price a person takes for a model: the agreed one, or one list's. */
export const ApplyListPrice = z.object({ source: z.enum(["confident", ...PRICE_SOURCES]).default("confident") });
/** The platform's DeepL key. */
export const SaveDeepl = z.object({ apiKey: z.string().trim().min(10).max(200) });
