import type { FastifyInstance } from "fastify";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { operationsRoutes } from "./operations.js";
import { operatorSettingsRoutes } from "./operator-settings.js";
import { signInAppRoutes } from "./sign-in-apps.js";

/** The Settings area's routes: the portal's switches (operations.ts) and the operator's settings (operator-settings.ts) and the sign-in apps. */
export function settingsRoutes(app: FastifyInstance, db: Db, config: Config) {
  operationsRoutes(app, db, config);
  operatorSettingsRoutes(app, db, config);
  signInAppRoutes(app, db, config);
}
