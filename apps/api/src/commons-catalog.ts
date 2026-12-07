/*
 * What the portal's course factory knows without its database (its ADR 0123, 0125, 0162, 0168):
 * the built-in list of trusted sites and how a source is classified by it, and the catalogue of
 * knowledge sources by API. Copied from the portal's commons/sources.ts, commons/apis.ts and its
 * contracts' commons.ts. The portal classifies its register's sources and shows its catalogue by
 * these lists: change them only together with the portal.
 *
 * The parts are in commons-catalog/: the trusted sites and the classification (sources.ts), the kinds of
 * knowledge sources by API (api-kinds.ts), and their entries by status (apis-connected.ts, apis-planned.ts,
 * apis-blocked.ts), which this module joins into one list.
 */
import { BLOCKED_APIS } from "./commons-catalog/apis-blocked.js";
import { CONNECTED_APIS } from "./commons-catalog/apis-connected.js";
import { PLANNED_APIS } from "./commons-catalog/apis-planned.js";
import type { Entry } from "./commons-catalog/api-kinds.js";

export { knowledgeApiConditions, knowledgeApiKinds } from "./commons-catalog/api-kinds.js";
export type { KnowledgeApiCondition, KnowledgeApiKind } from "./commons-catalog/api-kinds.js";
export {
  KNOWN,
  kindOf,
  onHosts,
  REFRESH_DAYS,
  sourceKinds,
  sourceLicenses,
  sourceTrusts,
  termKinds,
  topicDomains,
  trustOf,
} from "./commons-catalog/sources.js";
export type { Known, SourceKind, SourceLicense, SourceTrust, TopicDomain } from "./commons-catalog/sources.js";

/** The sources and what a review of them found. */
export const KNOWLEDGE_APIS: Entry[] = [...CONNECTED_APIS, ...PLANNED_APIS, ...BLOCKED_APIS];
