/** The console's MCP tools, part 3 of 7, in the catalogue's order. */
import { z } from "zod";
import { knowledgeApiKinds } from "../commons-catalog.js";
import * as commons from "../commons.js";
import * as labReferences from "../lab-references.js";
import * as lab from "../lab.js";
import { EnvSpec } from "../lab-catalog.js";
import { confirm, empty, from, id, NO_SECRETS, type ToolSpec } from "../mcp-tool-kit.js";
import { withId } from "./fields.js";

export const consoleTools3: ToolSpec[] = [
  // ── Courses & content: knowledge base, lab, standard materials ─────────
  {
    name: "knowledge_base_overview",
    title: "The platform's knowledge base",
    method: "GET",
    path: "/api/commons",
    input: empty,
    description: `The course factory's source register and web search: sources, the courses resting on them, their numbered statements and those up for review (no source's text is kept, ADR 0233), and the web search accounts (order, budgets, checks). ${NO_SECRETS}`,
  },
  {
    name: "update_web_search_account",
    title: "Change a web search account",
    method: "PATCH",
    path: "/api/search/connections/{id}",
    input: from(commons.UpdateSearch, { id: id("Search account") }, ["apiKey"]),
    description: `Change a web search account's name, price per 1000 queries or monthly budget (null: none). ${NO_SECRETS}`,
  },
  {
    name: "delete_web_search_account",
    title: "Remove a web search account",
    method: "DELETE",
    path: "/api/search/connections/{id}",
    input: z.object({ id: id("Search account"), confirm }),
    dangerous: true,
    description: "Remove a web search account with its key; the next one in the order answers.",
  },
  {
    name: "order_web_search_accounts",
    title: "Order web search accounts",
    method: "PUT",
    path: "/api/search/order",
    input: from(commons.OrderSearch),
    description: "Set the order of the web search accounts (all ids): the first answers, the next steps in.",
  },
  {
    name: "check_web_search_account",
    title: "Check a web search account",
    method: "POST",
    path: "/api/search/connections/{id}/check",
    input: withId("Search account"),
    description: "Ask a web search account one query with its stored key, to see whether it still works.",
  },
  {
    name: "try_web_search",
    title: "Try the web search",
    method: "POST",
    path: "/api/search/try",
    input: z.object({ q: commons.TrySearch.shape.q.describe("What to search for") }),
    description:
      "One real query through the search accounts in their order, to see what the search finds (it counts against their budget).",
  },
  {
    name: "knowledge_apis",
    title: "Knowledge APIs",
    method: "GET",
    path: "/api/commons/apis",
    input: empty,
    description: `The knowledge APIs the course factory may ask (encyclopaedias, law and standards databases …): on or off, languages, fields, trust, rate, whether a key is stored. ${NO_SECRETS}`,
  },
  {
    name: "knowledge_providers",
    title: "Knowledge providers by API",
    method: "GET",
    path: "/api/commons/providers",
    input: empty,
    description:
      "The platform's own knowledge providers by API (paid or subscribed, REST or MCP): endpoint, whether a key is stored (never the key), the contract's rights and duties, whether switched on, and this month's queries and spend against the cap.",
  },
  {
    name: "remove_knowledge_provider",
    title: "Remove a knowledge provider",
    method: "DELETE",
    path: "/api/commons/providers/{id}",
    input: z.object({ id: id("Knowledge provider"), confirm }),
    dangerous: true,
    description:
      "Remove one of the platform's knowledge providers by API with its stored key; the course factory no longer asks it. Setting one up again needs its key, in the console's pages.",
  },
  {
    name: "test_knowledge_provider",
    title: "Try a knowledge provider",
    method: "POST",
    path: "/api/commons/providers/{id}/test",
    input: from(commons.TestProvider, { id: id("Knowledge provider") }),
    description:
      "A test search through one of the platform's knowledge providers, done by the portal (it refuses private addresses): whether it answered, why not, and the hits' titles, addresses and lengths. Counts as a call to the provider; nothing of it is kept for the course factory.",
  },
  {
    name: "save_knowledge_api",
    title: "Set up a knowledge API",
    method: "PUT",
    path: "/api/commons/apis/{kind}",
    input: from(commons.SaveApi, { kind: z.enum(knowledgeApiKinds) }, ["apiKey"]),
    description: `Switch a knowledge API on or off and set its contact, languages, fields, trust and rate; only available sources switch on, and one that needs a key needs it stored. ${NO_SECRETS}`,
  },
  {
    name: "trusted_sites",
    title: "Trusted sites",
    method: "GET",
    path: "/api/commons/trust",
    input: empty,
    description:
      "Sites the platform ranked for the knowledge base (before the built-in list): trust, licence, fields, kind and how often they are read again.",
  },
  {
    name: "save_trusted_site",
    title: "Rank a site",
    method: "POST",
    path: "/api/commons/trust",
    input: from(commons.SaveTrust),
    description:
      "Rank a site (or a suffix like .gouv.fr) for the knowledge base; its sources are classified and their claims sealed again.",
  },
  {
    name: "remove_trusted_site",
    title: "Remove a site's ranking",
    method: "DELETE",
    path: "/api/commons/trust",
    input: from(commons.TrustHost, { confirm }),
    query: ["host"],
    dangerous: true,
    description:
      "Remove the platform's ranking of a site; the built-in list applies again and its claims are sealed again.",
  },
  {
    name: "glossary_terms",
    title: "Glossary terms",
    method: "GET",
    path: "/api/commons/terms",
    input: z.object({
      domain: z.string().max(40).optional().describe("Field"),
      language: z.string().max(5).optional(),
    }),
    query: ["domain", "language"],
    description: "Terms the course factory renders in a fixed way per language, by field.",
  },
  {
    name: "save_glossary_term",
    title: "Fix a glossary term",
    method: "PUT",
    path: "/api/commons/terms/{id}",
    input: from(commons.SaveTerm, { id: id("Term") }),
    description: "Set how a term is rendered and its kind; later runs keep it as it is.",
  },
  {
    name: "delete_glossary_term",
    title: "Delete a glossary term",
    method: "DELETE",
    path: "/api/commons/terms/{id}",
    input: z.object({ id: id("Term"), confirm }),
    dangerous: true,
    description: "Delete a glossary term.",
  },
  // Play-through runs of lab projects (ADR 0192); starting one is a platform job: it runs as the project's owner.
  {
    name: "start_lab_playthrough",
    title: "Play a lab project through",
    method: "POST",
    path: "/api/lab/playthroughs",
    input: from(lab.StartPlaythrough),
    description:
      "Run a play-through of a lab project with milestones, in a copy, as the project's owner: control applies each milestone's reference solution (its checks must fail before and pass after); agent lets a language model work through the milestones within a cost cap (spends the platform's AI: name the cap and ask first).",
  },
  {
    name: "lab_reference_authors",
    title: "The lab's reference authors",
    method: "GET",
    path: "/api/lab/reference-authors",
    input: empty,
    description:
      "Platform accounts that build the lab's reference projects (the lab without Pro), with how many projects each has.",
  },
  {
    name: "add_lab_reference_author",
    title: "Add a reference author",
    method: "POST",
    path: "/api/lab/reference-authors",
    input: from(labReferences.ReferenceAuthor),
    description: "Let a platform account (by email) build reference projects in the portal's lab.",
  },
  {
    name: "remove_lab_reference_author",
    title: "Remove a reference author",
    method: "DELETE",
    path: "/api/lab/reference-authors/{id}",
    input: withId("Author's account"),
    description: "Take the designation away; their projects stay theirs.",
  },
  {
    name: "lab_reference_projects",
    title: "The lab's reference projects",
    method: "GET",
    path: "/api/lab/reference-projects",
    input: empty,
    description:
      "The reference authors' projects, with their milestones and environment: what a play-through runs on (start_lab_playthrough with its id).",
  },
  {
    name: "lab_playthroughs",
    title: "Play-throughs of lab projects",
    method: "GET",
    path: "/api/lab/playthroughs",
    input: z.object({ projectId: id("Lab project").optional() }),
    query: ["projectId"],
    description:
      "The last play-throughs (of one project, or all): status, cost, and per milestone whether it passed, in how many tries, and notes.",
  },
  {
    name: "lab_playthrough",
    title: "A play-through",
    method: "GET",
    path: "/api/lab/playthroughs/{id}",
    input: withId("Play-through"),
    description: "A play-through with its milestones, log and error.",
  },
  {
    name: "cancel_lab_playthrough",
    title: "Cancel a play-through",
    method: "POST",
    path: "/api/lab/playthroughs/{id}/cancel",
    input: withId("Play-through"),
    description: "Stop a play-through that hasn't finished; it stops at its next step.",
  },
  {
    name: "resume_lab_playthrough",
    title: "Resume a play-through",
    method: "POST",
    path: "/api/lab/playthroughs/{id}/resume",
    input: z.object({
      id: id("Play-through"),
      costCap: z.number().min(0.1).max(20).describe("The new cost cap in euros of the platform's AI"),
    }),
    description:
      "Let a play-through waiting at its cost cap go on with a higher cap (euros of the platform's AI). Ask first.",
  },
  // Lab nodes and pools (ADR 0189); making a join stays in the console's pages (ADR 0213): its command carries a one-time token.
  {
    name: "lab_nodes_ordered",
    title: "Lab nodes ordered by organisations",
    method: "GET",
    path: "/api/lab/ordered-nodes",
    input: empty,
    description:
      "Lab nodes organisations ordered as an add-on (ADR 0415): those waiting for their server (organisation, ordered when, price per term, its ticket; billing starts once a node joins the organisation's pool), and those ended in the last 60 days whose node still runs and should be drained and given back. available is false while the portal doesn't keep them.",
  },
  {
    name: "lab_nodes",
    title: "Lab nodes",
    method: "GET",
    path: "/api/lab/nodes",
    input: empty,
    description:
      "Every lab node with its pool, status, whether it reports, version, last load, memory, disk, sessions and runs, uptime, this month's availability and, for remote nodes, the address in the private network or the tunnel. Also its sandbox as it reports it: runtime, gVisor and storage (where docker keeps its images, free and total MB). Which images a node builds is chosen in the console's Lab → Images.",
  },
  {
    name: "lab_node_history",
    title: "A lab node's history",
    method: "GET",
    path: "/api/lab/nodes/{id}/history",
    input: z.object({
      id: id("Lab node"),
      range: z
        .enum(lab.HISTORY_RANGES)
        .optional()
        .describe("24h or 7d in minutes, 30d or 13m in hours; 24h when left out"),
    }),
    query: ["range"],
    description: "A lab node's load, memory, disk and sessions over time.",
  },
  {
    name: "set_lab_node_status",
    title: "Drain or bring back a lab node",
    method: "PUT",
    path: "/api/lab/nodes/{id}/status",
    input: z.object({ id: id("Lab node"), status: z.enum(lab.NODE_STATUSES), confirm }),
    dangerous: true,
    description:
      "draining: what runs finishes, nothing new comes; active: it takes work again; removed: it gets no work and its token stops working. Ask first.",
  },
  {
    name: "lab_node_joins",
    title: "Lab node joins",
    method: "GET",
    path: "/api/lab/joins",
    input: empty,
    description:
      "How new lab nodes reach the portal (internal: its door in the private network, the platform's way; wireguard: a self-hoster's tunnel; null: neither yet), the door's address, and the joins waiting for their server: name, pool and until when its token is good.",
  },
  {
    name: "withdraw_lab_node_join",
    title: "Withdraw a lab node join",
    method: "DELETE",
    path: "/api/lab/joins/{id}",
    input: withId("Join"),
    description: "Withdraws a join that no server has used yet: its token stops working.",
  },
  {
    name: "lab_own_projects_report",
    title: "Old own lab projects of organisations",
    method: "GET",
    path: "/api/lab/own-projects",
    input: empty,
    description:
      "Own lab projects of organisation accounts from before the lab kept to courses, classes and tasks (ADR 0201): how many, in which organisations, how much storage. Read it before delete_lab_own_projects.",
  },
  {
    name: "delete_lab_own_projects",
    title: "Delete the old own lab projects",
    method: "POST",
    path: "/api/lab/own-projects/delete",
    input: z.object({ confirm }),
    fixedBody: { confirm: true },
    dangerous: true,
    description:
      "Delete the old own lab projects of organisation accounts that no session uses now, with their saved states (lab_own_projects_report first). Cannot be undone: name the count and ask first.",
  },
  // Lab environments (ADR 0183): base images, building blocks, environments and templates in versions.
  {
    name: "lab_environment_catalog",
    title: "Lab environment catalogue",
    method: "GET",
    path: "/api/lab/environments/catalog",
    input: empty,
    description:
      "The base images (one per toolchain, e.g. php-8.4) and building blocks (databases, tools, extensions) lab environments are made of, with what each works with, and the resource classes with their places.",
  },
  {
    name: "resolve_lab_environment",
    title: "Preview a lab environment",
    method: "POST",
    path: "/api/lab/environments/resolve",
    input: z.object({ spec: EnvSpec }),
    description:
      "What a choice of base image, building blocks, resources, preview, actions and tests turns into, without saving it: its description (devcontainer.json), its image's recipe, its hash, memory and places.",
  },
  {
    name: "list_lab_environments",
    title: "Lab environments",
    method: "GET",
    path: "/api/lab/environments",
    input: empty,
    description:
      "The platform's lab environments and templates, each with its latest version and whether its image is built.",
  },
  {
    name: "create_lab_environment",
    title: "Create a lab environment",
    method: "POST",
    path: "/api/lab/environments",
    input: from(lab.CreateEnvironment),
    description:
      "Create a platform lab environment or template from a base image and building blocks. Its first version comes with it; its image is built once per choice, for everyone who makes the same one.",
  },
  {
    name: "lab_environment",
    title: "A lab environment",
    method: "GET",
    path: "/api/lab/environments/{id}",
    input: withId("Lab environment"),
    description: "A lab environment with its latest version: the choice, what it resolved to and its image's state.",
  },
  {
    name: "update_lab_environment",
    title: "Change a lab environment",
    method: "PATCH",
    path: "/api/lab/environments/{id}",
    input: from(lab.ChangeEnvironment, { id: id("Lab environment") }),
    description:
      "Change a lab environment's title, description or whether it is a template. Its choice changes through a new version.",
  },
  {
    name: "lab_environment_versions",
    title: "A lab environment's versions",
    method: "GET",
    path: "/api/lab/environments/{id}/versions",
    input: withId("Lab environment"),
    description:
      "All versions of a lab environment, newest first, each with its choice, what it resolved to and its image's state.",
  },
  {
    name: "add_lab_environment_version",
    title: "Change a lab environment's choice",
    method: "POST",
    path: "/api/lab/environments/{id}/versions",
    input: z.object({ id: id("Lab environment"), spec: EnvSpec }),
    description:
      "A new version of a lab environment with another choice, unless it resolves to what the latest already is. Courses that pinned an earlier version keep it.",
  },
];
