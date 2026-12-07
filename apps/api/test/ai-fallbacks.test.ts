// Covers the platform's AI fallbacks, including the case “count from midnight in the platform's time, the given number of days back”.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fallbackSince, platformFallbacks } from "../src/ai-fallbacks.js";
import { loadConfig } from "../src/config.js";
import type { Sql } from "../src/db.js";
import { startOfLocalDay } from "../src/time/calendar.js";
import { zoneOf } from "../src/time/zones.js";
import { connect } from "./db.js";

/**
 * The platform's AI fallbacks (the portal's ADR 0546): per provider, model and reason, over days counted
 * from midnight in the platform's time, only the platform's own providers.
 */
let sql: Sql;
let end: () => Promise<void>;
let answering = "";
let givenUp = "";
/** Neither the platform's: an organisation's own provider. */
const own = randomUUID();

// fixed clock: a moment of the tests' choosing, years ahead, so no other test's usage rows fall into its days
const AT = new Date("2031-05-14T10:00:00Z");
const since = startOfLocalDay(zoneOf("operation"), "2031-05-14");
const hours = (n: number) => new Date(since.getTime() + n * 3_600_000);

const entry = (connectionId: string, model: string, code: string) => ({
  modelId: randomUUID(),
  connectionId,
  vendor: "openai",
  model,
  code,
});

beforeAll(async () => {
  ({ sql, end } = connect(loadConfig()));
  const made = await sql<{ id: string }[]>`
    insert into platform.ai_connections (tenant_id, name, vendor) values
      (null, 'Fallbacks answering', 'anthropic'), (null, 'Fallbacks given up', 'openai') returning id`;
  [answering, givenUp] = made.map((r) => r.id) as [string, string];
  const row = (at: Date, connectionId: string, fellBack: object[] | null) => sql`
    insert into ai_usage (tenant_id, feature, provider, model, connection_id, created_at, fell_back)
    values (null, 'companion', 'platform:anthropic', 'answering-model', ${connectionId}, ${at},
            ${fellBack ? sql.json(fellBack as never) : null})`;
  // In the day: two calls fell back, one didn't.
  await row(hours(1), answering, [entry(givenUp, "fb-slow", "call_timeout:pause")]);
  await row(hours(2), answering, [
    entry(givenUp, "fb-slow", "call_timeout:pause"),
    entry(givenUp, "fb-busy", "http_529"),
  ]);
  await row(hours(3), answering, null);
  // Not counted: a moment before the platform's midnight, the moment asked about itself, an organisation's own chain.
  await row(new Date(since.getTime() - 1), answering, [entry(givenUp, "fb-slow", "call_timeout:pause")]);
  await row(AT, answering, [entry(givenUp, "fb-slow", "call_timeout:pause")]);
  await row(hours(1), own, [entry(own, "their-model", "http_500")]);
});

afterAll(async () => {
  await sql`delete from ai_usage where connection_id = any(${[answering, own]}::uuid[])`;
  await sql`delete from platform.ai_connections where id = any(${[answering, givenUp]}::uuid[])`;
  await end();
});

describe("the platform's AI fallbacks", () => {
  it("count from midnight in the platform's time, the given number of days back", () => {
    expect(fallbackSince(1, AT)).toEqual(since);
    expect(fallbackSince(7, AT)).toEqual(startOfLocalDay(zoneOf("operation"), "2031-05-08"));
  });

  it("per provider, model and reason, with the period's calls and how many fell back", async () => {
    const view = await platformFallbacks(sql, 1, AT);
    expect(view).toMatchObject({ days: 1, since: since.toISOString(), sinceDay: "2031-05-14", calls: 3, fellBack: 2 });
    expect(view.rows).toEqual([
      {
        connectionId: givenUp,
        vendor: "openai",
        model: "fb-slow",
        code: "call_timeout:pause",
        count: 2,
        lastAt: hours(2).toISOString(),
      },
      {
        connectionId: givenUp,
        vendor: "openai",
        model: "fb-busy",
        code: "http_529",
        count: 1,
        lastAt: hours(2).toISOString(),
      },
    ]);
  });

  it("leave an organisation's own chain out, also its models", async () => {
    const view = await platformFallbacks(sql, 90, AT);
    expect(view.rows.map((r) => r.connectionId)).not.toContain(own);
    expect(view.rows.map((r) => r.model)).not.toContain("their-model");
  });
});
