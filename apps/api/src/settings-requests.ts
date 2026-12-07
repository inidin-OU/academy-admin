import type { FastifyInstance } from "fastify";
import { betaApplicationRoutes } from "./beta-applications.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { knowledgeProtectionRoutes } from "./knowledge-protection.js";

/** What organisations and people ask the operator for and the console answers: beta access, the protection mode. */
export function settingsRequestRoutes(app: FastifyInstance, db: Db, config: Config) {
  betaApplicationRoutes(app, db, config);
  knowledgeProtectionRoutes(app, db, config);
}
