/** The console's MCP tools, part 5 of 7, in the catalogue's order. */
import { z } from "zod";
import * as ai from "../ai.js";
import * as aiStreaming from "../ai-streaming.js";
import * as kits from "../kits.js";
import { AI_LOG_TOOLS } from "../mcp-tools-ai-logs.js";
import { MAIL_LOG_TOOLS } from "../mcp-tools-mail-log.js";
import { OPS_EVENT_TOOLS } from "../mcp-tools-ops-events.js";
import * as material from "../material.js";
import * as retention from "../retention.js";
import { confirm, empty, from, id, NO_SECRETS, type ToolSpec } from "../mcp-tool-kit.js";
import { aiCost, withId, ACCESS, ACCESS_HEADERS, WHY } from "./fields.js";

/** The fifth part of the console's MCP tools: course kits and their sources, standard materials, the platform's AI, the logs and the accounting archive. */
export const consoleTools5: ToolSpec[] = [
  {
    name: "kit_source_register",
    title: "The shared source register",
    method: "GET",
    path: "/api/kits/sources",
    input: from(kits.RegisterQuery, {
      status: z.enum(kits.REGISTER_STATUSES).optional().describe("Only sources in this state"),
    }),
    query: ["status"],
    description:
      "The course factory's shared source register (the console's view; per topic: kit_sources), newest first, at most 500: address, licence and use, state, who let it in and why, the statements resting on it, and the count per state.",
  },
  {
    name: "approve_kit_source",
    title: "Let a source in",
    method: "POST",
    path: "/api/kits/sources",
    input: from(kits.ApproveKitSourceRequest, {}, ["confirm"]).extend({ confirm }),
    fixedBody: { confirm: true },
    dangerous: true,
    description:
      "Let a source into the register on a person's word: no check, the person confirms the platform may use it and answers for it (basis: why). Only on the person's own request; ask first.",
  },
  {
    name: "give_kit_source",
    title: "Give a topic a source to build from",
    method: "POST",
    path: "/api/kits/{id}/given",
    input: from(kits.AddKitGivenSourceRequest, { id: id("Topic kit") }, ["confirm"]).extend({ confirm }),
    fixedBody: { confirm: true },
    dangerous: true,
    description:
      "Give a topic kit a source its course is built from (e.g. the platform's own help pages): a page, or a section with the pages below it. Let in on the person's word, no check; the person answers for it. Only on the person's own request; ask first. Set sourcesOnly on the topic to build from these sources only.",
  },
  {
    name: "remove_kit_given_source",
    title: "Take a given source off a topic",
    method: "DELETE",
    path: "/api/kits/{id}/given/{sourceId}",
    input: z.object({ id: id("Topic kit"), sourceId: id("Source") }),
    description:
      "Take a source a person gave off a topic kit, with the pages found below it; they stay in the register.",
  },
  {
    name: "scout_kit_sources",
    title: "Have the source agent scout a topic",
    method: "POST",
    path: "/api/kits/{id}/scout",
    input: from(kits.StartKitScoutRequest, { id: id("Topic kit"), aiCost }),
    description:
      "Have the source agent scout a topic kit now: it asks what the course needs sources for, searches, and lets into the register only what its licence or its site's terms clearly allow, with rights and duties. Costs AI and web searches up to the cap (euro).",
  },
  {
    name: "course_from_kit",
    title: "Make a draft course from a topic kit",
    method: "POST",
    path: "/api/kits/{id}/course",
    input: withId("Topic kit"),
    description:
      "Make a draft course in the platform's academy from a topic kit's approved blocks, in the order of its modules: a lesson per block, its exercises with model solutions, a quiz per module. Blocks without an approved version are left out and named. A person checks and publishes the course.",
  },
  {
    name: "kit_translations",
    title: "A topic kit's other languages",
    method: "GET",
    path: "/api/kits/{id}/translations",
    input: withId("Topic kit"),
    description:
      "Where each other language of a topic kit stands: blocks translated from the newest original and approved, drafts waiting for a person, out of date, missing; the topic's own texts; what translating the rest would cost about (DeepL plus the sense check), and whether the platform has a DeepL key.",
  },
  {
    name: "translate_kit",
    title: "Translate a topic kit into a language",
    method: "POST",
    path: "/api/kits/{id}/translations",
    input: from(kits.StartKitTranslationRequest, { id: id("Topic kit"), aiCost }),
    description:
      "Have DeepL translate a topic kit's approved blocks and its own texts into a language, only what is missing or out of date; a model checks the sense, clean blocks are approved, the rest wait for a person. A course that teaches a language gets its explanations written anew by a model for speakers of the other language, the language taught kept as it is (not into the language it teaches). Costs DeepL characters and AI up to the cap (euro); look at kit_translations for the estimate first.",
  },
  {
    name: "withdraw_kit_source",
    title: "Take a source out of use",
    method: "POST",
    path: "/api/kits/sources/{id}/withdraw",
    input: withId("Source"),
    description: "Take a source of the register out of use; the statements resting on it go to a person.",
  },
  {
    name: "retry_kit_job",
    title: "Start a factory job's step again",
    method: "POST",
    path: "/api/kits/jobs/{id}/retry",
    input: from(kits.RetryKitJobRequest, { id: id("Factory job"), aiCost }),
    description:
      "Run the step of a job that failed, hangs, waits for its next attempt or was cancelled again now; a design can also go back to an earlier step it reached (stage). Spends the platform's AI budget: ask first.",
  },
  {
    name: "cancel_kit_job",
    title: "Cancel a factory job",
    method: "POST",
    path: "/api/kits/jobs/{id}/cancel",
    input: withId("Factory job"),
    description:
      "Cancel a queued, running or waiting job; what it wrote stays as a draft. A person's course order is cancelled with cancel_kit_order.",
  },
  {
    name: "cancel_kit_order",
    title: "Cancel a person's course order",
    method: "POST",
    path: "/api/kits/jobs/{id}/cancel",
    input: z.object({ id: id("Order's factory job"), confirm }),
    fixedBody: { confirm: true },
    dangerous: true,
    description:
      "Cancel a person's course order in the course factory (a factory job of the kind order): the portal does it, so the order hears of it, with a refund where it was paid and the person's notice. Cannot be undone: name the person's order and ask first.",
  },
  // The standard material list (ADR 0199) organisations take things from.
  {
    name: "platform_standard_materials",
    title: "The standard material list",
    method: "GET",
    path: "/api/material-standard",
    input: empty,
    description:
      "The platform's standard list of materials: each thing with its category, names and units per language, optional price, shop link and picture, and whether it is archived.",
  },
  {
    name: "add_standard_material",
    title: "Add to the standard material list",
    method: "POST",
    path: "/api/material-standard",
    input: from(material.Entry),
    description:
      "Add a thing to the standard material list: category, names and units per language (at least one name), optional price in cents, shop link and picture.",
  },
  {
    name: "update_standard_material",
    title: "Change a standard material",
    method: "PUT",
    path: "/api/material-standard/{id}",
    input: from(material.Entry, { id: id("Standard material") }),
    description:
      "Change a thing of the standard material list (send all fields). Catalogs that took it keep their copy.",
  },
  {
    name: "archive_standard_material",
    title: "Archive a standard material",
    method: "PATCH",
    path: "/api/material-standard/{id}",
    input: z.object({ id: id("Standard material"), archived: z.boolean() }),
    description: "Stop offering a thing of the standard list to organisations, or offer it again.",
  },
  {
    name: "upload_standard_material_picture",
    title: "Upload a picture for the standard material list",
    method: "POST",
    path: "/api/material-standard/pictures",
    input: from(material.Upload),
    description:
      "Store a picture (JPEG, PNG or WebP, at most 5 MB, Base64) for the standard material list; with entryId it is set on that thing. Answers the picture to put in a thing's picture field.",
  },
  {
    name: "standard_material_from_link",
    title: "Read a shop's page for the standard list",
    method: "POST",
    path: "/api/material-standard/from-link",
    input: from(material.FromLink),
    description:
      "Read a shop's page once (up to about 20 seconds): its title, its price where the page states one, and its picture, copied to the platform for the standard list. Many big shops refuse such reads; then the fields are null.",
  },
  {
    name: "generate_standard_material_pictures",
    title: "Make pictures for the standard list with AI",
    method: "POST",
    path: "/api/material-standard/pictures/generate",
    input: from(material.Pictures, { confirm: aiCost }),
    fixedBody: { confirm: true },
    dangerous: true,
    description:
      "Queue pictures of standard materials to be made with the platform's OpenAI provider, all in one product-photo style and marked as made with AI: the chosen ids, or missing: true for every thing without a picture. Each costs about 0.05 USD of the platform's OpenAI budget: name the count and cost and ask first. They are made one at a time; platform_standard_materials shows which wait and why one failed.",
  },

  // ── AI: providers, the companion's AI, DeepL ───────────────────────────
  {
    name: "platform_ai_setup",
    title: "The platform's AI",
    method: "GET",
    path: "/api/ai",
    input: empty,
    description: `The platform's AI providers with their models per role, effort, budgets, prices and checks, which providers serve each task in which order, and the text tasks' own efforts. ${NO_SECRETS}`,
  },
  {
    name: "platform_ai_speech_languages",
    title: "Languages the assistants speak on the platform's AI",
    method: "GET",
    path: "/api/ai/speech-languages",
    input: empty,
    description:
      "Per portal language whether one of the platform's providers reading the companion's answers reads it aloud, and which. In a language none reads, the assistants speak English with the platform's learners.",
  },
  {
    name: "platform_ai_usage",
    title: "The platform's AI use per provider and model",
    method: "GET",
    path: "/api/ai/usage",
    input: z.object({ days: z.number().int().min(1).max(90).optional().describe("How many days back (default 30)") }),
    query: ["days"],
    description:
      "What each of the platform's AI providers (one key) served over the last days, per model and task: calls, tokens, seconds of audio, characters read aloud, cost and when last used.",
  },
  ...AI_LOG_TOOLS,
  ...OPS_EVENT_TOOLS,
  ...MAIL_LOG_TOOLS,
  {
    name: "update_platform_ai_connection",
    title: "Change a platform AI provider",
    method: "PATCH",
    path: "/api/ai/connections/{id}",
    input: from(ai.UpdateConnection, { id: id("AI provider") }, ["apiKey", "endpoint"]),
    description:
      "Change a platform AI provider's name, monthly budget, prices, voice, model per role (null removes one) or a language model's effort (low … max; null: the platform default, medium; higher costs more); new models are checked with the vendor first. A new key is entered in the console's pages.",
  },
  {
    name: "delete_platform_ai_connection",
    title: "Remove a platform AI provider",
    method: "DELETE",
    path: "/api/ai/connections/{id}",
    input: z.object({ id: id("AI provider"), confirm }),
    dangerous: true,
    description:
      "Remove a platform AI provider with its key; tasks it served fall to the next provider in their order.",
  },
  {
    name: "check_platform_ai_connection",
    title: "Check a platform AI provider",
    method: "POST",
    path: "/api/ai/connections/{id}/check",
    input: withId("AI provider"),
    description:
      "Ask every model of a platform AI provider again with a tiny request (after an outage, or to see whether the key still works).",
  },
  {
    name: "list_platform_ai_models",
    title: "Models a platform AI provider offers",
    method: "POST",
    path: "/api/ai/models/list",
    input: from(ai.ListProviderModels, {}, ["apiKey"]),
    description:
      "The models of a kind (chat, embeddings, speech …) a connected platform provider's stored key may use (connectionId), or an own server's (vendor compatible with endpoint), newest first.",
  },
  {
    name: "list_platform_ai_voices",
    title: "Voices a platform AI provider offers",
    method: "POST",
    path: "/api/ai/voices/list",
    input: from(ai.ListVoices, {}, ["apiKey"]),
    description: "The voices a connected platform provider's speech output may read with (connectionId), to pick one.",
  },
  {
    name: "platform_ai_prices",
    title: "List prices of the platform's AI models",
    method: "GET",
    path: "/api/ai/prices",
    input: empty,
    description:
      "The price sync of the platform's AI models (portal ADR 0421): the last run, the euro rate, its settings, and per model what OpenRouter and LiteLLM list, the price both agree on and the status (matches, applied, pending, manual, below_list, single, differs, not_found). Keys of the models map are model ids from platform_ai_setup.",
  },
  {
    name: "sync_platform_ai_prices",
    title: "Sync the AI models' list prices now",
    method: "POST",
    path: "/api/ai/prices/sync",
    input: z.object({ confirm }),
    dangerous: true,
    description:
      "Read both price lists now. Where they agree and the model's price is empty or was set by the sync, the new price is set (never a drop of more than half, never a price a person entered). Prices steer the course factory's model choice and cost caps: say so and ask first.",
  },
  {
    name: "apply_platform_ai_list_price",
    title: "Apply a list price to a platform AI model",
    method: "POST",
    path: "/api/ai/prices/{id}/apply",
    input: z.object({ id: id("AI model"), source: ai.ApplyListPrice.shape.source, confirm }),
    dangerous: true,
    description:
      "Set a platform model's price to its list price: the agreed one (source confident) or one list's (openrouter, litellm). It replaces a price a person entered: show both and ask first.",
  },
  {
    name: "save_platform_ai_price_sync",
    title: "Settings of the AI price sync",
    method: "PUT",
    path: "/api/ai/prices/settings",
    input: from(ai.SavePriceSync, { confirm }),
    dangerous: true,
    description:
      "Switch automatic setting of agreed list prices on or off (autoApply), and how far the two lists may differ (tolerance, 0.05 = 5 %). Ask first.",
  },
  {
    name: "platform_ai_streaming",
    title: "Time limits of streamed AI answers",
    method: "GET",
    path: "/api/ai/streaming",
    input: empty,
    description:
      "How long a streamed AI answer (the companion, knowledge answers) may stay silent, in seconds, per kind of server (portal ADR 0544): cloud (the vendors' services) and ownServer (own OpenAI-compatible servers), each with firstOutputS (until the model's first sign of output) and pauseS (the longest pause after it), and the defaults.",
  },
  {
    name: "save_platform_ai_streaming",
    title: "Change the time limits of streamed AI answers",
    method: "PUT",
    path: "/api/ai/streaming",
    input: from(aiStreaming.SaveStreaming, { confirm }),
    dangerous: true,
    description:
      "Set firstOutputS and pauseS (whole seconds, 10 to 900) for cloud or ownServer; what is left out stays. A model silent longer is given up: before any text the task's next model answers, after it the person must ask again. Too short cuts off slow but good answers. Ask first.",
  },
  {
    name: "save_platform_ai_routing",
    title: "Order platform AI providers per task",
    method: "PUT",
    path: "/api/ai/routing",
    input: from(ai.SaveRouting, { confirm }),
    dangerous: true,
    description:
      "Set which platform providers serve each task, in order (send all tasks: one left out has none of its own), and optionally the text tasks' own efforts (send all; one left out or null takes its models' effort). It changes the AI every learner on the platform uses: show the change and ask first.",
  },
  {
    name: "companion_ai",
    title: "The companion's AI",
    method: "GET",
    path: "/api/ai/platform",
    input: empty,
    description: `The platform's language model for the AI learning companion: on or off, vendor, model, own server's address, key hint. ${NO_SECRETS}`,
  },
  {
    name: "save_companion_ai",
    title: "Set the companion's AI",
    method: "PUT",
    path: "/api/ai/platform",
    input: from(ai.SavePlatformAi, { confirm }, ["apiKey"]),
    dangerous: true,
    description:
      "Switch the companion's AI on or off and, with a vendor, set its model, checked with one tiny request first. Works with the stored key of the same vendor and server; a new key is entered in the console's pages. Every learner's companion follows: ask first.",
  },
  {
    name: "remove_companion_ai",
    title: "Remove the companion's AI",
    method: "DELETE",
    path: "/api/ai/platform",
    input: z.object({ confirm }),
    dangerous: true,
    description:
      "Remove the companion's model and key: the companion is off for everyone until a new one is set in the console's pages.",
  },
  {
    name: "list_companion_ai_models",
    title: "Models for the companion",
    method: "POST",
    path: "/api/ai/platform/models",
    input: from(ai.ListPlatformModels, {}, ["apiKey"]),
    description:
      "The models the stored key (same vendor, same server) may use as the companion's language model, newest first.",
  },
  {
    name: "platform_deepl",
    title: "The platform's DeepL",
    method: "GET",
    path: "/api/deepl",
    input: empty,
    description: `Whether the platform's DeepL key (for Pro learners' translations) is set, with its hint. ${NO_SECRETS}`,
  },
  {
    name: "remove_platform_deepl",
    title: "Remove the platform's DeepL key",
    method: "DELETE",
    path: "/api/deepl",
    input: z.object({ confirm }),
    dangerous: true,
    description:
      "Remove the platform's DeepL key: Pro learners' translations stop until a new key is entered in the console's pages.",
  },

  // ── Finance: payments, plans, Pro, prices ──────────────────────────────
  {
    name: "accounting_archive_summary",
    title: "The accounting archive, counted",
    method: "GET",
    path: "/api/finance/archive/summary",
    input: empty,
    description:
      "The accounting archive's records (invoices, orders and payments of erased accounts and organisations) counted by table and financial year, and when each year's records are deleted. Accounting role only.",
  },
  {
    name: "accounting_archive",
    title: "The accounting archive's records",
    method: "GET",
    path: "/api/finance/archive",
    input: from(retention.ArchiveQuery, ACCESS),
    query: ["source", "year"],
    headers: ACCESS_HEADERS,
    description: `The accounting archive's records, at most 200, newest first, optionally of one table or financial year: the record as it was, the organisation's seller details, why it was archived. They name buyers. Accounting role only.${WHY}`,
  },
];
