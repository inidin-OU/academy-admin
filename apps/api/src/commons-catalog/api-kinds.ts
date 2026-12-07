/**
 * The knowledge sources by API (the portal's commons/apis.ts): their kinds, the conditions a review found and
 * the shape of one entry. Its own part so the entry lists (apis-*.ts) share it without importing each other.
 */
import type { SourceTrust, TopicDomain } from "./sources.js";

/** What a source's terms ask of its use. */
export const knowledgeApiConditions = [
  "attribution",
  "share_alike",
  "mark_changes",
  "not_binding",
  "license_per_item",
  "summaries_only",
  "key",
  "night_window",
  "announce",
  "written_permission",
  "commercial_licence",
  "non_commercial",
  "no_endorsement",
  "preview",
  "ai_generated",
] as const;
/** One of knowledgeApiConditions. */
export type KnowledgeApiCondition = (typeof knowledgeApiConditions)[number];

/** Every knowledge source by API the catalogue knows, in its order. */
export const knowledgeApiKinds = [
  "wikipedia",
  "eurlex",
  "gesetze",
  "openalex",
  "cisa_kev",
  "europepmc",
  "google_devknowledge",
  "microsoft_learn",
  "wikidata",
  "crossref",
  "ris_at",
  "legifrance",
  "riigi_teataja",
  "neuris",
  "nvd",
  "cve",
  "mitre_attack",
  "bsi_grundschutz",
  "arxiv",
  "pubmed",
  "zenodo",
  "openaire",
  "doaj",
  "europeana",
  "openverse",
  "eurostat",
  "gleif",
  "stackexchange",
  "core",
  "semantic_scholar",
  "who_gho",
  "enisa_euvd",
  "context7",
  "deepwiki",
] as const;
/** One of knowledgeApiKinds. */
export type KnowledgeApiKind = (typeof knowledgeApiKinds)[number];

/** One knowledge source by API and what a review of it found. */
export interface Entry {
  kind: KnowledgeApiKind;
  name: string;
  /** available: connected in the portal; planned: next; blocked: not without what its conditions say. */
  status: "available" | "planned" | "blocked";
  fields: TopicDomain[] | null;
  languages: string[];
  trust: SourceTrust;
  perMinute: number;
  needsKey: "no" | "optional" | "required";
  needsContact: boolean;
  conditions: KnowledgeApiCondition[];
  url: string;
}

/** No field given: every field. */
export const ALL: TopicDomain[] | null = null;
/** The fields a law portal answers for. */
export const LAW_API: TopicDomain[] = ["law", "tax", "business", "security", "health"];
