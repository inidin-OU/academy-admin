// Covers the platform's day and month (pure) and “in every zone the database session counts in”.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { providerRows } from "../src/commons-providers.js";
import { loadConfig } from "../src/config.js";
import { createSql, migrate, type Db, type Sql } from "../src/db.js";
import { inOperationPeriod, operationDay, operationPeriod } from "../src/time/operation.js";
import { connect } from "./db.js";
import { atInstant } from "./time.js";

// The console's operating figures count the platform's day and month (the portal's ADR 0535, stage 1), Paris here.
// Every instant is written out in UTC: on 28 March 2027 Paris goes to summer time (its day starts at 23:00Z the
// evening before and ends at 22:00Z), on 31 October 2027 back (25 hours; November starts at 23:00Z on 31 October).
// The database session counts in Paris, Auckland or UTC: none of it may change the figures.

const iso = (d: Date) => d.toISOString();
const ZONES = ["Europe/Paris", "Pacific/Auckland", "UTC"] as const;

describe("the platform's day and month (pure)", () => {
  it.each([
    ["2027-03-27T22:59:59Z", "2027-03-27"],
    ["2027-03-27T23:00:00Z", "2027-03-28"],
    ["2027-03-28T22:00:00Z", "2027-03-29"],
    ["2027-10-31T22:59:59Z", "2027-10-31"],
    ["2027-10-31T23:00:00Z", "2027-11-01"],
  ])("the platform's day of %s is %s", (at, day) => {
    expect(operationDay(new Date(at))).toBe(day);
  });

  it("cuts the month at midnight in Paris, also when the clock is fixed", async () => {
    const november = operationPeriod("month", new Date("2027-10-31T23:00:00Z"));
    expect([november.key, iso(november.start), iso(november.next)]).toEqual([
      "2027-11-01",
      "2027-10-31T23:00:00.000Z",
      "2027-11-30T23:00:00.000Z",
    ]);
    expect(await atInstant("2027-10-31T22:59:59Z", () => operationPeriod("month").key)).toBe("2027-10-01");
  });
});

describe("in every zone the database session counts in", () => {
  let db: Db;
  let sql: Sql;
  let end: () => Promise<void>;
  const sessions: Sql[] = [];
  const inZone = (zone: string) => {
    const s = createSql(process.env.TEST_SUPERUSER_URL!, { max: 1, timeZone: zone });
    sessions.push(s);
    return s;
  };

  beforeAll(async () => {
    const config = { ...loadConfig(), logLevel: "silent" as const };
    ({ db, sql, end } = connect(config));
    await migrate(db.admin);
  });
  afterAll(async () => {
    await Promise.all(sessions.map((s) => s.end()));
    await end();
  });

  it("counts a platform knowledge provider's calls and costs in the platform's month", async () => {
    const [p] = await sql<{ id: string }[]>`
      insert into platform.knowledge_providers (name, protocol, endpoint, rights)
      values (${`Z3 ${randomUUID().slice(0, 8)}`}, 'rest', 'https://provider.example.test', 'licensed') returning id`;
    // October and November 2027 in Paris.
    for (const [at, eur] of [
      ["2027-10-31T22:59:00Z", 1],
      ["2027-10-31T23:00:00Z", 2],
      ["2027-11-15T12:00:00Z", 4],
    ] as const)
      await sql`insert into platform.knowledge_provider_calls (provider_id, at, cost_eur) values (${p!.id}, ${at}, ${eur})`;
    try {
      for (const zone of ZONES) {
        const [row] = await atInstant("2027-11-20T12:00:00Z", () => providerRows(inZone(zone), p!.id));
        expect({ zone, calls: row?.calls, spent: Number(row?.spentEur) }).toEqual({ zone, calls: 2, spent: 6 });
      }
    } finally {
      await sql`delete from platform.knowledge_providers where id = ${p!.id}`;
    }
  });

  it("counts a day of the proxies' requests (as of the platform AI's cost) from midnight to midnight in Paris", async () => {
    const host = `z3-${randomUUID().slice(0, 8)}.example.test`;
    for (const at of ["2027-03-27T22:59:00Z", "2027-03-27T23:00:00Z", "2027-03-28T21:59:00Z", "2027-03-28T22:00:00Z"])
      await sql`insert into platform.platform_proxy_uses (at, host, url, reason, outcome)
        values (${at}, ${host}, ${`https://${host}/`}, 'z3', 'ok')`;
    try {
      for (const zone of ZONES) {
        const z = inZone(zone);
        const [day] = await atInstant(
          "2027-03-28T12:00:00Z",
          () =>
            z<{ n: number }[]>`select count(*)::int as n from platform.platform_proxy_uses
            where host = ${host} and ${inOperationPeriod(z, "at", "day")}`,
        );
        // 28 March in Paris holds the two from 23:00Z the evening before up to 22:00Z, not the UTC day's three.
        expect({ zone, day: day?.n }).toEqual({ zone, day: 2 });
      }
    } finally {
      await sql`delete from platform.platform_proxy_uses where host = ${host}`;
    }
  });
});
