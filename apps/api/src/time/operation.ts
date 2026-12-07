import { localDay, periodOf, type Day, type Period, type PeriodKind } from "./calendar.js";
import { now } from "./clock.js";
import type { Sql } from "../db.js";
import { inPeriodSql } from "./sql.js";
import { zoneOf } from "./zones.js";

/**
 * The same as the portal's apps/api/src/time/operation.ts (its ADR 0535, stage 1): the boundaries of the platform's
 * own processes and figures (its costs, caps, proxies, fleet, lab and the website assistant's day). They count in
 * the platform zone, PLATFORM_TIME_ZONE, never in a customer's.
 */

/** The platform's own period of `kind` that holds `at` (now by default), as a half-open range [start, next). */
export function operationPeriod(kind: PeriodKind, at: Date = now()): Period {
  return periodOf(kind, zoneOf("operation"), at);
}

/** The platform's calendar day of `at` (now by default), "YYYY-MM-DD". */
export function operationDay(at: Date = now()): Day {
  return localDay(zoneOf("operation"), at);
}

/** An instant column within the platform's current period of `kind`, as SQL: `col >= start and col < next`. */
export const inOperationPeriod = (sql: Sql, column: string, kind: PeriodKind, at: Date = now()) =>
  inPeriodSql(sql, column, operationPeriod(kind, at));
