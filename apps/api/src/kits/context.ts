/**
 * What the kit routes (kits/*-routes.ts) share: the core database, the audit log, the route options by
 * right (one object each, shared by every route of that right), the scope check and the address prefix.
 */
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { Auth } from "../auth.js";
import type { Config } from "../config.js";
import type { Db } from "../db.js";
import { guard, review, reviewRead } from "../guard.js";
import { KitKey } from "../kits-catalog.js";
import * as store from "../kits-store.js";

/** A route's id in the address. */
export const IdParams = z.object({ id: z.uuid() });
/** A route's id and a block's, module's or project's key in the address. */
export const KeyParams = z.object({ id: z.uuid(), key: KitKey });

/** Builds the shared context once. */
export function openKits(db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const read = { preHandler: reviewRead() };
  const write = { preHandler: guard("kits", "write") };
  const decide = { preHandler: review() };
  const log = (req: FastifyRequest, action: string, details: Record<string, unknown>) =>
    auth.audit(req.staff!.id, action, details, req.ip);
  const own = store.inScope.bind(null, sql);
  const topic = async (id: string) => ({ topic: await store.topicView(sql, id) });
  const p = "/api/kits";
  return { sql, config, read, write, decide, log, own, topic, p };
}

/** What every kit routes part gets. */
export type KitsContext = ReturnType<typeof openKits>;
