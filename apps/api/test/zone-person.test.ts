// Covers a person's day in the console, including the case “is the platform's day while the portal's database has no zone for people”.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import type { Sql } from "../src/db.js";
import { accountDaySql, proInForceSql, readPersonZones } from "../src/time/person.js";
import { connect } from "./db.js";

// A person's own deadline (the portal's ADR 0535, stage 2), as the console reads it: Pro given by hand until a day
// holds until that day's end in the person's zone. Every instant is written out in UTC. On 30 November 2027 at 11:00Z
// Auckland (+13:00) begins 1 December, New York (−05:00) is at 06:00 on 30 November.

const config = loadConfig();
let sql: Sql;
let end: () => Promise<void>;
const added: string[] = [];
const ids: Record<"newYork" | "auckland" | "device", string> = {} as never;

const hasColumn = async (column: string) =>
  (
    await sql<{ n: number }[]>`
    select count(*)::int as n from information_schema.columns where table_name = 'accounts' and column_name = ${column}`
  )[0]!.n > 0;

beforeAll(async () => {
  ({ sql, end } = connect(config));
  for (const key of ["newYork", "auckland", "device"] as const) {
    const [a] = await sql<{ id: string }[]>`
      insert into accounts (email, name) values (${`z4b-${key.toLowerCase()}-${randomUUID()}@people.test`}, ${`Zone ${key}`}) returning id`;
    ids[key] = a!.id;
    await sql`insert into platform_plans (account_id, until) values (${a!.id}, '2027-11-30')`;
  }
});
afterAll(async () => {
  await sql`delete from accounts where id in ${sql(Object.values(ids))}`;
  for (const column of added) await sql`alter table accounts drop column if exists ${sql(column)}`;
  await end();
});

const dayOf = async (id: string, at: Date) =>
  (await sql<{ day: string }[]>`select ${accountDaySql(sql, sql`${id}::uuid`, at)}::text as day`)[0]!.day;
const inForce = async (id: string, at: Date) =>
  (
    await sql<
      { ok: boolean }[]
    >`select ${proInForceSql(sql, "pp", at)} as ok from platform_plans pp where pp.account_id = ${id}`
  )[0]!.ok;

describe("a person's day in the console", () => {
  it("is the platform's day while the portal's database has no zone for people", async () => {
    if (await hasColumn("time_zone")) return; // A newer core schema keeps the zone: the cases below cover it.
    expect(await readPersonZones(sql)).toBe(false);
    expect(await dayOf(ids.auckland, new Date("2027-11-30T11:00:00Z"))).toBe("2027-11-30");
  });

  it("is their own day: Pro given by hand ends at 24:00 of its last day in their zone", async () => {
    // The portal's migration 0536, as a newer portal lays it over the core schema.
    for (const column of ["time_zone", "detected_time_zone"])
      if (!(await hasColumn(column))) {
        await sql`alter table accounts add column ${sql(column)} text`;
        added.push(column);
      }
    expect(await readPersonZones(sql)).toBe(true);
    await sql`update accounts set time_zone = 'America/New_York' where id = ${ids.newYork}`;
    await sql`update accounts set time_zone = 'Pacific/Auckland' where id = ${ids.auckland}`;
    // No zone chosen: the device's counts.
    await sql`update accounts set detected_time_zone = 'Pacific/Auckland' where id = ${ids.device}`;
    const at = new Date("2027-11-30T11:00:00Z");
    expect([await dayOf(ids.newYork, at), await dayOf(ids.auckland, at), await dayOf(ids.device, at)]).toEqual([
      "2027-11-30",
      "2027-12-01",
      "2027-12-01",
    ]);
    expect([await inForce(ids.newYork, at), await inForce(ids.auckland, at), await inForce(ids.device, at)]).toEqual([
      true,
      false,
      false,
    ]);
    expect(await inForce(ids.auckland, new Date("2027-11-30T10:59:00Z"))).toBe(true);
    // New York's 30 November ends at 05:00Z on 1 December.
    expect(await inForce(ids.newYork, new Date("2027-12-01T04:59:00Z"))).toBe(true);
    expect(await inForce(ids.newYork, new Date("2027-12-01T05:00:00Z"))).toBe(false);
  });
});
