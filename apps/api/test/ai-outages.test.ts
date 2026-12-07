/**
 * Logs → AI outages (migration 0041, the portal's ADR 0547): the portal's report function checks what it gets and
 * counts a chain once a minute; the console reads the period in the platform's time, filtered, for those who read
 * the AI's usage.
 */
import { randomBytes, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { outageSince } from "../src/ai-outages.js";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";

describe("the period of the AI outages, in the platform's time", () => {
  it("starts at the platform day's start, days - 1 days back, also over a change of time", () => {
    vi.stubEnv("PLATFORM_TIME_ZONE", "Europe/Paris");
    try {
      // fixed clock: 23:30 UTC is already the next day in Paris.
      const at = new Date("2026-12-02T23:30:00Z");
      expect(outageSince(1, at).toISOString()).toBe("2026-12-02T23:00:00.000Z");
      expect(outageSince(7, at).toISOString()).toBe("2026-11-26T23:00:00.000Z");
      // fixed clock: a week across the change to summer time (29.03.2026 in Paris).
      expect(outageSince(7, new Date("2026-03-30T10:00:00Z")).toISOString()).toBe("2026-03-23T23:00:00.000Z");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("the log of AI outages", () => {
  const config = { ...loadConfig(), logLevel: "silent" as const };
  let sql: Sql;
  let db: Db;
  let end: () => Promise<void>;
  let app: FastifyInstance;
  let n = 0;
  const purpose = `chat.outage_${randomBytes(4).toString("hex")}`;
  const link = (vendor: string, code: string) => ({
    modelId: randomUUID(),
    connectionId: randomUUID(),
    vendor,
    model: `${vendor}-model`,
    code,
  });
  const report = (kind: string, p: string, links: unknown, tx: Sql = sql) =>
    tx<
      { kept: boolean }[]
    >`select platform.ai_outage_report_portal(${kind}, ${p}, ${JSON.stringify(links)}::text::jsonb) as kept`.then(
      (r) => r[0]?.kept === true,
    );

  beforeAll(async () => {
    ({ db, sql, end } = connect(config));
    await migrate(db.admin);
    app = await buildApp(config, db);
  });
  afterAll(async () => {
    await sql`delete from platform.ai_outages where purpose like ${`${purpose}%`}`;
    await app.close();
    await end();
  });

  async function member(roles: Role[]) {
    const email = `outages${++n}-${randomBytes(3).toString("hex")}@example.test`;
    const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Watcher ${n}`, roles);
    const origin = config.origin;
    const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
    const login = (await post("/api/auth/login", { email, password: startPassword })).json();
    const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
    const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
    const cookie = String(done.headers["set-cookie"]).split(";")[0] ?? "";
    return (url: string) => app.inject({ method: "GET", url, headers: { cookie } });
  }

  it("counts the same chain failing the same way within a minute once, and keeps exactly what it got", async () => {
    const p = `${purpose}.count`;
    const a = link("anthropic", "http_529");
    const rows = await sql.begin(async (tx) => {
      // Within one transaction the database's clock stands still: the same minute for certain.
      for (let i = 0; i < 3; i++) await report("json", p, [a], tx as unknown as Sql);
      await report("json", p, [{ ...a, code: "network" }], tx as unknown as Sql);
      return tx<{ links: unknown; count: number; kind: string }[]>`
        select links, count, kind from platform.ai_outages where purpose = ${p} order by count desc`;
    });
    expect(rows).toEqual([
      { links: [a], count: 3, kind: "json" },
      { links: [{ ...a, code: "network" }], count: 1, kind: "json" },
    ]);
  });

  it("drops a wrong or too large report and keeps nothing of it", async () => {
    const p = `${purpose}.wrong`;
    const ok = link("openai", "http_500");
    const wrong: [string, string, unknown][] = [
      ["other", p, [ok]],
      ["chat", "Chat Default", [ok]],
      ["chat", `${p}'; drop table x`, [ok]],
      ["chat", p, ok],
      ["chat", p, []],
      ["chat", p, Array.from({ length: 11 }, () => ok)],
      ["chat", p, [{ ...ok, error: "your prompt was: a secret" }]],
      ["chat", p, [{ ...ok, code: "HTTP 500: your prompt was: a secret" }]],
      ["chat", p, [{ ...ok, modelId: "m-a" }]],
      ["chat", p, [{ ...ok, model: "x".repeat(201) }]],
      ["chat", p, [{ ...ok, vendor: 7 }]],
      ["chat", p, ["text"]],
    ];
    for (const [kind, purposeGiven, links] of wrong) expect(await report(kind, purposeGiven, links)).toBe(false);
    const [row] = await sql<
      { n: number }[]
    >`select count(*)::int as n from platform.ai_outages where purpose like ${`${p}%`}`;
    expect(row?.n).toBe(0);
  });

  it("shows the period's outages to those who read the AI's usage, filtered by task, provider and reason", async () => {
    const p = `${purpose}.read`;
    await report("chat", p, [link("anthropic", "http_529"), link("mistral", "no_credit")]);
    await report("speech", `${p}.speech`, [link("openai", "network")]);
    // Ten days ago: out of a week, in a month.
    await sql`insert into platform.ai_outages (minute, kind, purpose, chain_key, links, first_at, last_at)
      values (date_trunc('minute', now() - interval '10 days'), 'json', ${p}, md5(${p}),
              ${JSON.stringify([link("gemini", "error")])}::text::jsonb, now() - interval '10 days', now() - interval '10 days')`;
    const get = await member(["ai"]);
    const mine = (r: { entries: { purpose: string }[] }) => r.entries.filter((e) => e.purpose.startsWith(p));

    const week = (await get(`/api/logs/ai-outages?days=7&purpose=${p}`)).json();
    expect(mine(week)).toHaveLength(1);
    expect(mine(week)[0]).toMatchObject({ kind: "chat", count: 1, purpose: p });
    expect(week.purposes).toEqual(expect.arrayContaining([p, `${p}.speech`]));
    expect(week.codes).toEqual(expect.arrayContaining(["http_529", "no_credit", "network"]));

    expect(mine((await get(`/api/logs/ai-outages?days=30&purpose=${p}`)).json())).toHaveLength(2);
    const byVendor = (await get(`/api/logs/ai-outages?days=7&vendor=openai`)).json();
    expect(mine(byVendor).map((e) => e.purpose)).toEqual([`${p}.speech`]);
    const byCode = (await get(`/api/logs/ai-outages?days=7&code=no_credit`)).json();
    expect(mine(byCode).map((e) => e.purpose)).toEqual([p]);
    expect((await get(`/api/logs/ai-outages?days=7&code=${encodeURIComponent("x' or 1=1")}`)).statusCode).toBe(400);
  });

  it("stays closed to those who don't read the AI", async () => {
    const get = await member(["support"]);
    expect((await get("/api/logs/ai-outages")).statusCode).toBe(403);
  });
});
