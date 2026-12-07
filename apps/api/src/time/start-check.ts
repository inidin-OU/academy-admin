import type { Db, Sql } from "../db.js";
import { canonicalZone, nodeTimeZone } from "./platform-zone.js";

/**
 * The clocks the console runs on (the portal's ADR 0535): the setting, both database connections' sessions
 * (`admin` and `core`) and Node's. The server status shows them.
 */
export interface Clock {
  platform: string;
  database: string;
  core: string;
  node: string;
}

async function sessionZone(sql: Sql): Promise<string> {
  const rows = await sql<{ zone: string }[]>`select current_setting('TimeZone') as zone`;
  return rows[0]?.zone ?? "";
}

/** Reads both sessions' zones and Node's next to the platform zone. */
export async function readClock(db: Db, platform: string): Promise<Clock> {
  const [database, core] = await Promise.all([sessionZone(db.admin), sessionZone(db.core)]);
  return { platform, database, core, node: nodeTimeZone() };
}

/**
 * Why the console must not start on this clock, or null. It sets every zone itself (the sessions when they
 * connect, Node's at the start), so a difference means something set them over (a TZ another way, a time zone
 * on a database role or in a connection URL): a guard against an accident, with what to look at.
 */
export function clockProblem(clock: Clock): string | null {
  const want = canonicalZone(clock.platform);
  const wrong = [
    canonicalZone(clock.database) !== want ? `the console's database session counts in ${clock.database}` : null,
    canonicalZone(clock.core) !== want ? `the core connection's session counts in ${clock.core}` : null,
    canonicalZone(clock.node) !== want ? `Node counts in ${clock.node}` : null,
  ].filter(Boolean);
  if (!wrong.length) return null;
  return (
    `the platform zone is ${clock.platform} (PLATFORM_TIME_ZONE), but ${wrong.join(" and ")}. The console sets ` +
    "them itself; look for a TZ or a time zone set on a database role or in a connection URL (the portal's ADR 0535)"
  );
}

/** Stops the start (throws) when the clocks differ; returns them otherwise. */
export async function checkClock(db: Db, platform: string): Promise<Clock> {
  const clock = await readClock(db, platform);
  const problem = clockProblem(clock);
  if (problem) throw new Error(problem);
  return clock;
}
