/*
 * Platform → Courses → knowledge base (the portal's ADR 0123, 0125, 0163, 0168, 0232): the console's routes
 * for the course factory's knowledge sources, providers, trusted sites, glossary and web search accounts.
 *
 * The parts are in commons/: the shared context, the request bodies (requests.ts), and one routes file per
 * topic (search, sources by API, providers, trusted sites, glossary), registered here in their order.
 */
import type { FastifyInstance } from "fastify";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { registerApis } from "./commons/apis-routes.js";
import { openCommons } from "./commons/context.js";
import { registerProviders } from "./commons/providers-routes.js";
import { registerSearch, registerSearchAccount } from "./commons/search-routes.js";
import { registerTerms } from "./commons/terms-routes.js";
import { registerTrust } from "./commons/trust-routes.js";

export {
  OrderSearch,
  SaveApi,
  SaveTerm,
  SaveTrust,
  TermsQuery,
  TestProvider,
  TrustHost,
  TrySearch,
  UpdateSearch,
} from "./commons/requests.js";

/**
 * The course factory's knowledge base in the platform's courses area (the portal's ADR 0123, 0125,
 * 0163, 0168, 0232): the knowledge sources by API, the platform's knowledge providers, the trusted
 * sites, the glossary, and the web search accounts with their keys. Keys are sealed with the console's own key
 * (portal ADR 0442) and never shown again (only their start and end, or that one is stored). How long the portal keeps what it read: the sources by API and the trusted sites up to a minute on each of its
 * nodes; the search accounts and the providers it reads again for every search.
 */
export function commonsRoutes(app: FastifyInstance, db: Db, config: Config) {
  const ctx = openCommons(db, config);
  registerSearch(app, ctx);
  registerSearchAccount(app, ctx);
  registerApis(app, ctx);
  registerProviders(app, ctx);
  registerTrust(app, ctx);
  registerTerms(app, ctx);
}
