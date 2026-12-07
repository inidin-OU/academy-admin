/** The knowledge base's request bodies. Their own part: the routes and the MCP tools read the same forms. */
import { z } from "zod";
import { sourceKinds, sourceTrusts, termKinds, topicDomains } from "../commons-catalog.js";
import { searchVendors } from "../web-search.js";

// ── The requests, as the portal's contracts (commons.ts) ──

/** A route parameter that is one row's id. */
export const Id = z.object({ id: z.uuid() });
/** As the portal's TestKnowledgeProviderRequest. */
export const TestProvider = z.object({ query: z.string().trim().min(2).max(300).describe("What to search for") });
const price = z.number().min(0).max(100_000);
const apiKey = z.string().trim().min(8).max(500);
/** A new web search account with its key. */
export const CreateSearch = z.object({
  vendor: z.enum(searchVendors),
  apiKey,
  name: z.string().trim().min(1).max(80).optional(),
  pricePer1000: price.nullable().optional(),
  monthlyBudget: price.nullable().optional(),
});
/** A search account changed: only what is given changes. */
export const UpdateSearch = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  apiKey: apiKey.optional(),
  pricePer1000: price.nullable().optional(),
  monthlyBudget: price.nullable().optional(),
});
/** The search accounts in their new order. */
export const OrderSearch = z.object({ ids: z.array(z.uuid()).max(10) });
/** One query to try the search with. */
export const TrySearch = z.object({ q: z.string().trim().min(2).max(300) });

/** A knowledge source by API switched on or off, with its settings. */
export const SaveApi = z.object({
  enabled: z.boolean(),
  /** Omitted: keep the stored key; empty or null: remove it. */
  apiKey: z.string().trim().max(500).nullable().optional(),
  contact: z.string().trim().max(200).nullable().optional(),
  languages: z
    .array(z.enum(["de", "en", "fr", "es", "it", "et"]))
    .min(1)
    .max(6)
    .optional(),
  fields: z.array(z.enum(topicDomains)).min(1).max(10).nullable().optional(),
  trust: z.enum(sourceTrusts).optional(),
  perMinute: z.number().int().min(1).max(600).optional(),
});

const fieldPath = z
  .string()
  .trim()
  .max(200)
  .regex(/^[\w.-]*$/, "a dot path like data.items or 0.title");
const Mapping = z.object({
  resultsPath: fieldPath.default(""),
  titlePath: fieldPath.min(1).default("title"),
  urlPath: fieldPath.min(1).default("url"),
  textPath: fieldPath.min(1).default("text"),
});
const Rest = Mapping.extend({
  method: z.enum(["GET", "POST"]).default("GET"),
  queryParam: z.string().trim().min(1).max(60).default("q"),
  params: z.record(z.string().max(60), z.string().max(500)).default({}),
});
const Mcp = Mapping.extend({
  searchTool: z.string().trim().min(1).max(100),
  queryArg: z.string().trim().min(1).max(60).default("query"),
  fetchTool: z.string().trim().max(100).optional(),
  urlArg: z.string().trim().min(1).max(60).default("url"),
});
/** One of the platform's knowledge providers, with its protocol's settings. */
export const SaveProvider = z
  .object({
    name: z.string().trim().min(2).max(120),
    protocol: z.enum(["rest", "mcp"]),
    endpoint: z
      .url()
      .max(2000)
      .regex(/^https:\/\//, "https only"),
    authHeader: z
      .string()
      .trim()
      .max(60)
      .regex(/^[A-Za-z0-9-]+$/)
      .nullable()
      .optional(),
    /** The key with its prefix ("Bearer …"); left out: keep it; null or empty: remove it. Never shown again. */
    secret: z.string().max(4000).nullable().optional(),
    rest: Rest.optional(),
    mcp: Mcp.optional(),
    rights: z.string().trim().min(3).max(1000),
    duties: z.array(z.string().trim().min(1).max(500)).max(10).default([]),
    cautions: z.string().trim().max(1000).nullable().optional(),
    termsUrl: z.url().max(2000).nullable().optional(),
    contract: z.string().trim().max(4000).nullable().optional(),
    trust: z.enum(sourceTrusts).default("expert"),
    languages: z
      .array(z.string().regex(/^[a-z]{2}$/))
      .max(10)
      .default([]),
    enabled: z.boolean().default(false),
    costPerCall: z.number().min(0).max(100).default(0),
    monthlyEur: z.number().min(0).max(100_000).nullable().optional(),
  })
  .refine((b) => (b.protocol === "rest" ? !!b.rest : !!b.mcp), {
    message: "the protocol's settings are missing",
    path: ["protocol"],
  });

/** A site ranked by the platform. */
export const SaveTrust = z.object({
  host: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^\.?[a-z0-9-]+(\.[a-z0-9-]+)+$/, "a host like example.org or a suffix like .gouv.fr"),
  trust: z.enum(sourceTrusts),
  license: z
    .enum(["public_domain", "official_work", "cc0", "cc_by", "cc_by_sa", "open_docs", "copyrighted"])
    .nullable()
    .optional(),
  group: z.string().trim().min(1).max(200).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
  fields: z.array(z.enum(topicDomains)).max(10).nullable().optional(),
  kind: z.enum(sourceKinds).nullable().optional(),
  refreshDays: z.number().int().min(1).max(365).nullable().optional(),
});
/** The trusted site to remove. */
export const TrustHost = z.object({ host: z.string().trim().toLowerCase().min(3).max(200) });
/** A glossary term set by the team. */
export const SaveTerm = z.object({ rendering: z.string().trim().min(1).max(200), kind: z.enum(termKinds) });
/** The glossary's filter by field and language. */
export const TermsQuery = z.object({ domain: z.string().max(40).optional(), language: z.string().max(5).optional() });
