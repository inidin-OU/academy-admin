/**
 * Server → Post-quantum (ADR 0035): for every connection our components make or accept, whether it uses the
 * post-quantum key exchange X25519MLKEM768. One read-only route for the watching team; the data is read in
 * pq-overview-store.ts, the rows' rules are in pq-overview-rows.ts, the jobs in pq-overview-check.ts.
 */
import type { FastifyInstance } from "fastify";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import { pqOverview } from "./pq-overview-store.js";

/** Registers GET /api/server/post-quantum: the overview for everyone who watches the servers. */
export function pqOverviewRoutes(app: FastifyInstance, db: Db, config: Config) {
  app.get("/api/server/post-quantum", { preHandler: guard("postQuantum") }, async () => pqOverview(db, config));
}
