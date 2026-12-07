import type { Sql } from "../db.js";
import { now } from "./clock.js";
import type { Fragment } from "./customer.js";
import { platformTimeZone } from "./platform-zone.js";

/**
 * Stage 2 of the portal's ADR 0535 for a person, as the console reads it (the portal's time/person.ts): a person's own
 * deadlines count in their effective zone: chosen, else their device's, else their organisation's, else the platform's.
 */

/**
 * Whether the console's connection to the portal's tables sees the people's zones (the portal's migration 0536 and
 * the console's rights on them, deploy/database-role.sql). The role may not read a whole account row (its sign-in
 * secrets stay closed), so the columns are named, and only once they are there: read when the app is built, after the
 * rights were granted. Without them, the platform's zone stands in.
 */
let zonesVisible = false;
export async function readPersonZones(core: Sql): Promise<boolean> {
  const [r] = await core<{ n: number }[]>`
    select count(*)::int as n from information_schema.columns
    where table_schema = 'public' and table_name = 'accounts' and column_name in ('time_zone', 'detected_time_zone')`;
  zonesVisible = r!.n === 2;
  return zonesVisible;
}

/** SQL: the effective zone of the account whose id `id` gives (a column such as `pp.account_id`, or a value). */
export const accountZoneSql = (sql: Sql, id: Fragment): Fragment =>
  zonesVisible
    ? sql`coalesce((select coalesce(za.time_zone, za.detected_time_zone, to_jsonb(zt) ->> 'time_zone')
        from accounts za left join tenants zt on zt.id = za.tenant_id where za.id = ${id}), ${platformTimeZone()})`
    : sql`${platformTimeZone()}::text`;

/** SQL: that person's calendar day of `at` (now by default), as a date. */
export const accountDaySql = (sql: Sql, id: Fragment, at: Date = now()): Fragment =>
  sql`(${at}::timestamptz at time zone ${accountZoneSql(sql, id)})::date`;

/**
 * SQL: Pro given by hand until a day is in force until that day's end in the person's zone (ADR 0535, R10/R21), as
 * the portal's premiumUntil counts it. `plan` names the row of platform_plans.
 */
export const proInForceSql = (sql: Sql, plan: string, at: Date = now()): Fragment =>
  sql`(${sql(plan)}.until is null or ${sql(plan)}.until >= ${accountDaySql(sql, sql`${sql(plan)}.account_id`, at)})`;
