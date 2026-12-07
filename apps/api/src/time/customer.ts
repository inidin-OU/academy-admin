import type postgres from "postgres";
import type { Sql } from "../db.js";
import { now } from "./clock.js";
import { platformTimeZone } from "./platform-zone.js";

type Q = Sql;
/** A piece of SQL to put into a statement. */
export type Fragment = postgres.PendingQuery<postgres.Row[]>;

/**
 * Stage 2 of the portal's ADR 0535 for an organisation, as the console reads it (the portal's time/customer.ts): what an
 * organisation uses, has run for it or has as a deadline counts in its own zone, `tenants.time_zone`. Many
 * organisations stand in one statement here, so each row names its zone in SQL; the platform's zone stands in while the
 * portal's database has no column for it yet.
 */

/** SQL: the zone of the organisation whose id `id` gives (a column such as `p.tenant_id`, or a value). */
export const tenantZoneSql = (sql: Q, id: Fragment): Fragment =>
  sql`coalesce((select to_jsonb(z) ->> 'time_zone' from tenants z where z.id = ${id}), ${platformTimeZone()})`;

/** SQL: that organisation's calendar day of `at` (now by default), as a date. */
export const tenantDaySql = (sql: Q, id: Fragment, at: Date = now()): Fragment =>
  sql`(${at}::timestamptz at time zone ${tenantZoneSql(sql, id)})::date`;

/** SQL: the start of that organisation's day holding `at` (now by default), an instant. */
export const tenantDayStartSql = (sql: Q, id: Fragment, at: Date = now()): Fragment =>
  sql`date_trunc('day', ${at}::timestamptz, ${tenantZoneSql(sql, id)})`;

/**
 * SQL: a plan given to an organisation until a day is in force until that day's end in the organisation's zone
 * (ADR 0535, R21), as the portal's effectivePlan counts it. `plan` names the row of organisation_plans.
 */
export const planInForceSql = (sql: Q, plan: string, at: Date = now()): Fragment =>
  sql`(${sql(plan)}.until is null or ${sql(plan)}.until >= ${tenantDaySql(sql, sql`${sql(plan)}.tenant_id`, at)})`;
