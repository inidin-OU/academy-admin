// Exercises the website assistant's spend with in-process HTTP requests.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { dayRange, readSpend, siteDay, sourceUses } from "../src/site-assistant-spend.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";

/**
 * AI → Website assistant → Overview: what the site's assistant spent per day and model (the site's
 * site.assistant_costs, copied in test/site-assistant-schema.sql), read as the site's reader role.
 */
let config: ReturnType<typeof loadConfig>;
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
let n = 0;

beforeAll(async () => {
  config = { ...loadConfig(), logLevel: "silent" as const };
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
});
afterAll(async () => {
  await clear();
  await app.close();
  await end();
});
beforeEach(clear);

async function clear() {
  await sql`delete from site.assistant_costs`;
  await sql`delete from site.assistant_conversations`;
}

async function member(roles: Role[]) {
  const email = `sas${++n}-${Date.now()}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
  const origin = config.origin;
  const post0 = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post0("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post0("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post0("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return { get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }) };
}

const cost = (
  day: string,
  model: string,
  cents: number,
  more: { answers?: number; seconds?: number; chars?: number } = {},
) =>
  sql`insert into site.assistant_costs (day, connection, model, answers, input_tokens, output_tokens, cost_cents, audio_seconds, characters)
    values (${day}::date, 'openai', ${model}, ${more.answers ?? 0}, 100, 50, ${cents}, ${more.seconds ?? 0}, ${more.chars ?? 0})`;

describe("the website assistant's spend", () => {
  it("counts the days back from today, oldest first", () => {
    expect(dayRange("2026-03-02", 3)).toEqual(["2026-02-28", "2026-03-01", "2026-03-02"]);
    expect(dayRange("2027-03-29", 3)).toEqual(["2027-03-27", "2027-03-28", "2027-03-29"]);
    // The site's day is the platform's day, Paris (the portal's ADR 0535, stage 1): it starts at 23:00Z in winter
    // and at 22:00Z in summer, never at midnight UTC.
    expect(siteDay(new Date("2026-11-26T22:59:59Z"))).toBe("2026-11-26");
    expect(siteDay(new Date("2026-11-26T23:00:00Z"))).toBe("2026-11-27");
    expect(siteDay(new Date("2027-03-28T21:59:59Z"))).toBe("2027-03-28");
    expect(siteDay(new Date("2027-03-28T22:00:00Z"))).toBe("2027-03-29");
  });

  it("is read by the AI area's readers, every day of the range, the days without use as 0", async () => {
    const auditor = await member(["auditor"]);
    const before = siteDay(new Date());
    const res = await auditor.get("/api/site-assistant/spend?days=7");
    expect(res.statusCode).toBe(200);
    const view = res.json();
    expect(view).toMatchObject({ available: true, models: [], todayModels: [] });
    // The day before or after the call, should it cross the platform's midnight (ADR 0018).
    expect([before, siteDay(new Date())]).toContain(view.today);
    expect(view.days).toHaveLength(7);
    expect(view.days.at(-1)).toEqual({
      day: view.today,
      cents: 0,
      answers: 0,
      audioSeconds: 0,
      characters: 0,
      conversations: 0,
    });
    // The budget starts anew at the platform's next midnight: 22 to 25 hours after midnight UTC of the day.
    const resets = Date.parse(view.resetsAt) - Date.parse(`${view.today}T00:00:00Z`);
    expect(resets).toBeGreaterThanOrEqual(22 * 3_600_000);
    expect(resets).toBeLessThanOrEqual(23 * 3_600_000);
    expect((await auditor.get("/api/site-assistant/spend")).json().days).toHaveLength(30);
    expect((await auditor.get("/api/site-assistant/spend?days=3")).statusCode).toBe(400);
    expect((await auditor.get("/api/site-assistant/spend?days=366")).statusCode).toBe(400);
  });

  it("sums per day and per model, today apart, with the conversations of each day", async () => {
    const now = new Date("2026-11-26T12:00:00Z");
    await cost("2026-11-26", "gpt-6.2-astra", 12.5, { answers: 3 });
    await cost("2026-11-26", "gpt-realtime-2.1-mini", 0.75, { chars: 400 });
    await cost("2026-11-24", "gpt-6.2-astra", 101.25, { answers: 20 });
    await cost("2026-11-24", "gpt-transcribe", 0.5, { seconds: 90 });
    await cost("2026-11-19", "gpt-6.2-astra", 999); // outside the 7 days
    await sql`insert into site.assistant_conversations (day, duration_seconds) values ('2026-11-24', 60), ('2026-11-24', 120), ('2026-11-26', 30)`;

    const view = await readSpend(db.admin, 7, now);
    if (!view.available) throw new Error("not available");
    expect(view.today).toBe("2026-11-26");
    expect(view.days.map((d) => d.day)).toEqual([
      "2026-11-20",
      "2026-11-21",
      "2026-11-22",
      "2026-11-23",
      "2026-11-24",
      "2026-11-25",
      "2026-11-26",
    ]);
    expect(view.days[4]).toEqual({
      day: "2026-11-24",
      cents: 101.75,
      answers: 20,
      audioSeconds: 90,
      characters: 0,
      conversations: 2,
    });
    expect(view.days[6]).toMatchObject({ cents: 13.25, answers: 3, characters: 400, conversations: 1 });
    expect(view.models.map((m) => [m.model, m.cents, m.answers])).toEqual([
      ["gpt-6.2-astra", 113.75, 23],
      ["gpt-realtime-2.1-mini", 0.75, 0],
      ["gpt-transcribe", 0.5, 0],
    ]);
    expect(view.models[0]).toMatchObject({ connection: "openai", inputTokens: 200, outputTokens: 100 });
    expect(view.todayModels.map((m) => [m.model, m.cents])).toEqual([
      ["gpt-6.2-astra", 12.5],
      ["gpt-realtime-2.1-mini", 0.75],
    ]);
  });

  it("starts the budget anew at the platform's midnight, a day of 23 or 25 hours over a change of time", async () => {
    // 28 March 2027 in Paris: from 23:00Z the evening before to 22:00Z (23 hours).
    const spring = await readSpend(db.admin, 7, new Date("2027-03-27T23:30:00Z"));
    if (!spring.available) throw new Error("not available");
    expect([spring.today, spring.resetsAt]).toEqual(["2027-03-28", "2027-03-28T22:00:00.000Z"]);
    // 31 October 2027: from 22:00Z the evening before to 23:00Z (25 hours).
    const autumn = await readSpend(db.admin, 7, new Date("2027-10-30T22:30:00Z"));
    if (!autumn.available) throw new Error("not available");
    expect([autumn.today, autumn.resetsAt]).toEqual(["2027-10-31", "2027-10-31T23:00:00.000Z"]);
    await cost("2027-10-31", "gpt-6.2-astra", 7, { answers: 1 });
    const late = await readSpend(db.admin, 7, new Date("2027-10-31T22:59:00Z"));
    if (!late.available) throw new Error("not available");
    expect(late.days.at(-1)).toMatchObject({ day: "2027-10-31", cents: 7 });
  });

  it("counts the sources' uses over the last days, the platform's days", async () => {
    await sql`delete from site.assistant_source_uses`;
    await sql`insert into site.assistant_source_uses (day, source, uses) values ('2027-10-02', 'page:a', 1), ('2027-10-03', 'page:a', 2), ('2027-11-01', 'page:b', 4)`;
    try {
      // 00:30 on 1 November in Paris: the 30 days are 3 October to 1 November (in UTC still 31 October).
      const uses = await sourceUses(db.admin, 30, new Date("2027-10-31T23:30:00Z"));
      expect(Object.fromEntries(uses ?? [])).toEqual({ "page:a": 2, "page:b": 4 });
    } finally {
      await sql`delete from site.assistant_source_uses`;
    }
  });

  it("reads the site's tables only under the site's reader role", async () => {
    await expect(db.admin`select 1 from site.assistant_costs limit 1`).rejects.toMatchObject({ code: "42501" });
  });
});
