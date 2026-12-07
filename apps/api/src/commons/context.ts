/**
 * What the knowledge base's routes (commons/*-routes.ts) share: the database, the audit log, the route
 * options by right, the console's key for sealing, and checking a search key with one query.
 */
import { Auth, AuthError } from "../auth.js";
import { providerFailure } from "../ai-providers.js";
import type { Config } from "../config.js";
import type { Db } from "../db.js";
import { guard } from "../guard.js";
import { searchOnce, searchView, type SearchVendor } from "../web-search.js";

/** Builds the shared context once, for all of the knowledge base's routes. */
export function openCommons(db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const read = { preHandler: guard("commons", "read") };
  const write = { preHandler: guard("commons", "write") };
  const key = () => {
    if (!config.consoleKey)
      throw new AuthError(409, "no_console_key", "the console can't seal the key (CONSOLE_KMS_KEY)");
    return config.consoleKey;
  };

  /** A provider's failure while a key is checked, as the portal answers it. */
  const failure = providerFailure;
  /** One query with the key: a refused key or the provider's error. */
  async function check(vendor: SearchVendor, plain: string) {
    try {
      await searchOnce(config.search, vendor, plain, "European Union", 1);
    } catch (err) {
      throw failure(err);
    }
  }
  const search = async () => ({ search: await searchView(sql) });
  return { sql, auth, read, write, config, key, failure, check, search };
}

/** The knowledge base's shared context (openCommons). */
export type CommonsContext = ReturnType<typeof openCommons>;
