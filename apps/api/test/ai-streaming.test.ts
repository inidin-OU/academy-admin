// Exercises the time limits of streamed AI answers (portal ADR 0544) with in-process HTTP requests.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { STREAMING_DEFAULTS, STREAMING_KEY, streamingOf } from "../src/ai-streaming.js";
import { connect } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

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
  await sql`delete from platform_settings where key = ${STREAMING_KEY}`;
  await app.close();
  await end();
});

async function member(roles: Role[]) {
  const email = `streaming${++n}-${Date.now()}@example.test`;
  const origin = config.origin;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    put: (url: string, payload: object) => app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
  };
}

describe("the time limits of streamed AI answers (portal ADR 0544)", () => {
  it("shows the defaults, stores a change as the portal reads it, keeps what is left out, and logs it", async () => {
    await sql`delete from platform_settings where key = ${STREAMING_KEY}`;
    const ai = await member(["ai"]);
    const auditor = await member(["auditor"]);
    expect((await auditor.get("/api/ai/streaming")).json()).toEqual({
      streaming: STREAMING_DEFAULTS,
      defaults: STREAMING_DEFAULTS,
    });
    expect((await auditor.put("/api/ai/streaming", { ownServer: { pauseS: 90 } })).statusCode).toBe(403);

    const saved = await ai.put("/api/ai/streaming", { ownServer: { firstOutputS: 300, pauseS: 45 } });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().streaming).toEqual({
      cloud: STREAMING_DEFAULTS.cloud,
      ownServer: { firstOutputS: 300, pauseS: 45 },
    });
    // What the portal reads: the whole setting under its key.
    const [row] = await sql<{ value: unknown }[]>`select value from platform_settings where key = ${STREAMING_KEY}`;
    expect(row!.value).toEqual({ cloud: STREAMING_DEFAULTS.cloud, ownServer: { firstOutputS: 300, pauseS: 45 } });

    const again = await ai.put("/api/ai/streaming", { cloud: { pauseS: 240 } });
    expect(again.json().streaming).toEqual({
      cloud: { firstOutputS: 120, pauseS: 240 },
      ownServer: { firstOutputS: 300, pauseS: 45 },
    });
    const [logged] = await db.admin<{ detail: { after: unknown } }[]>`
      select detail from admin.audit where action = 'ai.streaming_limits' order by id desc limit 1`;
    expect(logged!.detail.after).toEqual(again.json().streaming);
  }, 60_000);

  it("takes whole seconds from 10 to 900 only", async () => {
    const ai = await member(["ai"]);
    for (const bad of [
      { cloud: { pauseS: 5 } },
      { cloud: { pauseS: 901 } },
      { ownServer: { firstOutputS: 12.5 } },
      { other: {} },
    ]) {
      const res = await ai.put("/api/ai/streaming", bad);
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe("validation_failed");
    }
  }, 60_000);

  it("reads a stored value the way the portal does: out of range or missing is the default", () => {
    expect(streamingOf(undefined)).toEqual(STREAMING_DEFAULTS);
    expect(streamingOf({ cloud: { firstOutputS: 5, pauseS: 200 }, ownServer: { pauseS: "60" } })).toEqual({
      cloud: { firstOutputS: 120, pauseS: 200 },
      ownServer: STREAMING_DEFAULTS.ownServer,
    });
  });
});
