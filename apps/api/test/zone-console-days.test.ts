// Exercises the platform's days and months with in-process HTTP requests.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { accountFigures } from "../src/accounts.js";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { createSql, migrate, type Db, type Sql } from "../src/db.js";
import { parseCatalog } from "../src/litellm.js";
import { offersFor } from "../src/model-catalog.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";
import { atInstant } from "./time.js";

// The console's last calendar boundaries in their zone (ADR 0021, addendum Z7). Every instant is written in UTC; the
// platform's zone is Paris here. 23:30Z on 2 December 2026 is already 3 December in Paris, still 2 December in UTC.

const config = { ...loadConfig(), logLevel: "silent" as const };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
const origin = config.origin;
const sessions: Sql[] = [];
let n = 0;

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
  await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
  await sql`insert into pricing_plans (key, position, monthly_cents, learners) values ('business', 3, 69900, 250) on conflict do nothing`;
});
afterAll(async () => {
  await Promise.all(sessions.map((s) => s.end()));
  await app.close();
  await end();
});

async function member(roles: Role[]) {
  const email = `days${++n}-${process.pid}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Days ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    post: (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
    put: (url: string, payload: object) => app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
  };
}

describe("the platform's days and months", () => {
  it("counts new platform accounts by the platform's month, whatever zone the session counts in", async () => {
    // Far ahead, so that no other account of the test database falls into these months.
    const tag = `z7-${process.pid}-${Date.now()}`;
    for (const [i, at] of ["2030-12-31T22:59:00Z", "2030-12-31T23:00:00Z", "2031-01-10T12:00:00Z"].entries())
      await sql`insert into accounts (email, name, email_verified_at, created_at)
        values (${`${tag}-${i}@example.test`}, 'Z7', now(), ${at})`;
    try {
      for (const zone of ["Europe/Paris", "Pacific/Auckland", "UTC"]) {
        const s = createSql(process.env.TEST_SUPERUSER_URL!, { max: 1, timeZone: zone });
        sessions.push(s);
        // 23:00Z on 31 December 2030 is midnight on 1 January in Paris: January holds two, December one.
        const f = await accountFigures(s, new Date("2031-01-15T12:00:00Z"));
        expect({ zone, now: f.newThisMonth, last: f.newLastMonth }).toEqual({ zone, now: 2, last: 1 });
      }
    } finally {
      await sql`delete from accounts where email like ${`${tag}-%`}`;
    }
  });

  it("names the AI usage's first day from midnight in Paris", async () => {
    const ai = await member(["ai"]);
    const usage = await atInstant("2026-12-02T23:30:00Z", async () => (await ai.get("/api/ai/usage?days=7")).json());
    // Paris's 3 December and the six days before it, from midnight on 27 November there (23:00Z the evening before).
    expect(usage).toMatchObject({
      days: 7,
      sinceDay: "2026-11-27",
      since: "2026-11-26T23:00:00.000Z",
      timeZone: "Europe/Paris",
    });
    const summer = await atInstant("2026-10-26T12:00:00Z", async () => (await ai.get("/api/ai/usage?days=2")).json());
    // Over the change of time: 25 October began at 22:00Z on the 24th (summer time).
    expect(summer).toMatchObject({ sinceDay: "2026-10-25", since: "2026-10-24T22:00:00.000Z" });
  });

  it("ends a model of the catalogue on the platform's day", async () => {
    const entries = parseCatalog(
      {
        "gpt-old": {
          litellm_provider: "openai",
          mode: "chat",
          input_cost_per_token: 1e-6,
          output_cost_per_token: 2e-6,
          deprecation_date: "2026-12-03",
        },
      },
      1.25,
    );
    const listed = (at: string) => atInstant(at, () => JSON.stringify(offersFor(entries)).includes("gpt-old"));
    // Still 2 December in Paris at 22:59Z; from 23:00Z it is the model's last day there, and it is gone.
    expect(await listed("2026-12-02T22:59:00Z")).toBe(true);
    expect(await listed("2026-12-02T23:30:00Z")).toBe(false);
  });
});

describe("a day the team picks may not lie before today", () => {
  it("is the organisation's today for a plan given by hand (the platform's zone while it names none)", async () => {
    const admin = await member(["admin"]);
    const [t] = await sql<{ id: string }[]>`
      insert into tenants (slug, name) values (${`z7-${process.pid}-${++n}`}, 'Z7 Org') returning id`;
    const put = (until: string) =>
      atInstant("2026-12-02T23:30:00Z", () =>
        admin.put(`/api/organisations/${t!.id}/plan`, { plan: "business", extraPacks: 0, until }),
      );
    // Already 3 December in Paris: the UTC day is the past there.
    expect((await put("2026-12-02")).json().error).toBe("premium_past");
    expect((await put("2026-12-03")).statusCode).toBe(200);
  });

  it("is the platform's today for a beta code's plan", async () => {
    const ops = await member(["operations"]);
    const make = (planUntil: string) =>
      atInstant("2026-12-02T23:30:00Z", () => ops.post("/api/beta-codes", { count: 1, plan: "business", planUntil }));
    expect((await make("2026-12-02")).statusCode).toBe(400);
    expect((await make("2026-12-03")).statusCode).toBe(201);
  });
});
