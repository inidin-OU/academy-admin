// Covers an organisation's day in the console, including the case “is the platform's day while the portal's database has no zone for organisations”.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import type { Sql } from "../src/db.js";
import { planInForceSql, tenantDaySql, tenantDayStartSql } from "../src/time/customer.js";
import { connect } from "./db.js";

// An organisation's own day (the portal's ADR 0535, stage 2), as the console reads it: its AI budget and its files read
// today, and a plan given until a day, which holds until that day's end in the organisation's zone. Every instant is
// written out in UTC. On 31 October 2027 at 11:00Z Auckland (+13:00) begins 1 November, New York (−04:00) is at 07:00
// on 31 October, Paris (+01:00 since 01:00Z that day) at 12:00.

const config = loadConfig();
let sql: Sql;
let end: () => Promise<void>;
let added = false;
const ids: Record<"newYork" | "auckland" | "paris", string> = {} as never;
let n = 0;

beforeAll(async () => {
  ({ sql, end } = connect(config));
  for (const key of ["newYork", "auckland", "paris"] as const) {
    const [t] = await sql<{ id: string }[]>`
      insert into tenants (slug, name) values (${`z4a-${key}-${++n}-${Date.now()}`}, ${`Zone org ${key}`}) returning id`;
    ids[key] = t!.id;
  }
});
afterAll(async () => {
  await sql`delete from tenants where id in ${sql(Object.values(ids))}`;
  if (added) await sql`alter table tenants drop column if exists time_zone`;
  await end();
});

const at = new Date("2027-10-31T11:00:00Z");
const dayOf = async (id: string) =>
  (await sql<{ day: string }[]>`select ${tenantDaySql(sql, sql`${id}::uuid`, at)}::text as day`)[0]!.day;

describe("an organisation's day in the console", () => {
  it("is the platform's day while the portal's database has no zone for organisations", async () => {
    const [has] = await sql<{ n: number }[]>`
      select count(*)::int as n from information_schema.columns where table_name = 'tenants' and column_name = 'time_zone'`;
    if (has!.n) return; // A newer core schema keeps the zone: the cases below cover it.
    expect(await dayOf(ids.auckland)).toBe("2027-10-31");
  });

  it("is its own day with its own zone: its start, and a plan given until a day", async () => {
    const [has] = await sql<{ n: number }[]>`
      select count(*)::int as n from information_schema.columns where table_name = 'tenants' and column_name = 'time_zone'`;
    if (!has!.n) {
      // The portal's migration 0536, as a newer portal lays it over the core schema.
      await sql`alter table tenants add column time_zone text not null default 'Europe/Paris'`;
      added = true;
    }
    await sql`update tenants set time_zone = 'America/New_York' where id = ${ids.newYork}`;
    await sql`update tenants set time_zone = 'Pacific/Auckland' where id = ${ids.auckland}`;
    expect([await dayOf(ids.newYork), await dayOf(ids.auckland), await dayOf(ids.paris)]).toEqual([
      "2027-10-31",
      "2027-11-01",
      "2027-10-31",
    ]);
    const [start] = await sql<{ newYork: Date; auckland: Date }[]>`select
      ${tenantDayStartSql(sql, sql`${ids.newYork}::uuid`, at)} as new_york,
      ${tenantDayStartSql(sql, sql`${ids.auckland}::uuid`, at)} as auckland`;
    expect([start!.newYork.toISOString(), start!.auckland.toISOString()]).toEqual([
      "2027-10-31T04:00:00.000Z",
      "2027-10-31T11:00:00.000Z",
    ]);

    // A plan given until 31 October: over in Auckland at 11:00Z, still in force in New York and Paris.
    await sql`insert into pricing_plans (key, position, monthly_cents, learners) values ('business', 3, 69900, 250) on conflict do nothing`;
    for (const id of Object.values(ids))
      await sql`insert into organisation_plans (tenant_id, plan, until) values (${id}, 'business', '2027-10-31')`;
    const inForce = await sql<{ tenantId: string }[]>`
      select p.tenant_id from organisation_plans p where p.tenant_id in ${sql(Object.values(ids))} and ${planInForceSql(sql, "p", at)}`;
    expect(inForce.map((r) => r.tenantId).sort()).toEqual([ids.newYork, ids.paris].sort());
  });
});
