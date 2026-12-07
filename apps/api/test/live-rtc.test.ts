// Exercises “the RTC targets (ADR 0010, part 2)” with in-process HTTP requests.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { importRtcInto, importRtcTargets, RTC_IMPORT, RTC_VARIABLES, rtcTargetsOf } from "../src/live-rtc.js";
import { liveAttention } from "../src/live-watch.js";
import { parseImportedVariables } from "../src/settings-import.js";
import { openSecret, sealSecret } from "../src/org-audit.js";
import { connect } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

/**
 * The RTC targets on the Live page (the console's ADR 0010, part 2): LiveKit, TURN and ICE set here, their secrets
 * sealed with the console's key and never shown, the portal's probe shown, the setting that hands them to the console
 * set with the first change, and a target in use that fails its probe on the attention page.
 */
const consoleKey = Buffer.alloc(32, 9);
const config = { ...loadConfig(), logLevel: "silent" as const, consoleKey };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
let keyless: FastifyInstance;
const origin = config.origin;
let n = 0;

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
  keyless = await buildApp({ ...config, consoleKey: null }, db);
  await sql`delete from platform.rtc_targets`;
  await sql`delete from platform_settings where key = 'rtcTargets'`;
});
afterAll(async () => {
  await sql`delete from platform.rtc_targets`;
  await sql`delete from platform_settings where key = 'rtcTargets'`;
  await app.close();
  await keyless.close();
  await end();
});

async function member(roles: Role[], on = () => app) {
  const email = `rtc${++n}-${Date.now()}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `RTC ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    get: (url: string) => on().inject({ method: "GET", url, headers: { cookie } }),
    post: (url: string, payload: object) => on().inject({ method: "POST", url, payload, headers: { cookie, origin } }),
    put: (url: string, payload: object) => on().inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
    del: (url: string) => on().inject({ method: "DELETE", url, headers: { cookie, origin } }),
  };
}

const LIVEKIT = {
  kind: "livekit",
  name: "rtc-par-1",
  state: "active",
  region: "eu-par",
  url: "wss://rtc.example.test",
  apiUrl: "http://10.0.0.5:7880",
  apiKey: "APIkey1",
  secret: "s".repeat(40),
  deployment: "standalone",
};

describe("the RTC targets (ADR 0010, part 2)", () => {
  it("are the portal's settings until the first change here; the secret is sealed and never shown", async () => {
    const ops = await member(["operations"]);
    const before = (await ops.get("/api/live/rtc-targets")).json();
    expect(before).toMatchObject({ configured: false, canSeal: true, targets: [] });

    const made = await ops.post("/api/live/rtc-targets", LIVEKIT);
    expect(made.statusCode).toBe(201);
    const target = made.json().target;
    expect(target).toMatchObject({
      kind: "livekit",
      name: "rtc-par-1",
      urls: ["wss://rtc.example.test"],
      hasSecret: true,
      probe: null,
    });
    expect(JSON.stringify(made.json())).not.toContain("s".repeat(40));
    const [row] = await sql<{ secret: Buffer }[]>`select secret from platform.rtc_targets where id = ${target.id}`;
    expect(openSecret(consoleKey, row!.secret)).toBe("s".repeat(40));
    expect((await ops.get("/api/live/rtc-targets")).json().configured).toBe(true);

    // TURN with its secret, ICE without one; a TURN server without a secret, a STUN address and a path are refused.
    expect(
      (
        await ops.post("/api/live/rtc-targets", {
          kind: "turn",
          name: "turn-1",
          state: "active",
          urls: ["turns:turn.example.test:5349"],
          secret: "t".repeat(32),
        })
      ).statusCode,
    ).toBe(201);
    expect(
      (
        await ops.post("/api/live/rtc-targets", {
          kind: "ice",
          name: "ice-1",
          state: "active",
          urls: ["turn:ice.example.test:3478?transport=udp"],
          username: "u",
        })
      ).statusCode,
    ).toBe(201);
    for (const bad of [
      { kind: "turn", name: "turn-2", state: "active", urls: ["turns:turn2.example.test:5349"] },
      { kind: "ice", name: "ice-2", state: "active", urls: ["stun:stun.example.test:3478"] },
      { ...LIVEKIT, name: "rtc-path", url: "wss://rtc.example.test/path" },
      { ...LIVEKIT, name: "rtc-par-1" },
    ])
      expect((await ops.post("/api/live/rtc-targets", bad)).statusCode, JSON.stringify(bad)).toBeGreaterThanOrEqual(
        400,
      );
    const log = await db.admin<
      { detail: Record<string, unknown> }[]
    >`select detail from admin.audit where action like 'rtc_target%' order by id`;
    expect(JSON.stringify(log)).not.toMatch(/sssss|ttttt/);
  });

  it("keeps the saved secret when a change leaves it out, and a kind stays as it was made", async () => {
    const ops = await member(["operations"]);
    const [t] = (await ops.get("/api/live/rtc-targets")).json().targets as { id: string; name: string }[];
    // No secret: JSON leaves the undefined out.
    const rest = { ...LIVEKIT, secret: undefined };
    const changed = await ops.put(`/api/live/rtc-targets/${t!.id}`, {
      ...rest,
      deployment: "cluster",
      note: "behind the balancer",
    });
    expect(changed.statusCode).toBe(200);
    expect(changed.json().target).toMatchObject({
      deployment: "cluster",
      hasSecret: true,
      note: "behind the balancer",
    });
    const [row] = await sql<{ secret: Buffer }[]>`select secret from platform.rtc_targets where id = ${t!.id}`;
    expect(openSecret(consoleKey, row!.secret)).toBe("s".repeat(40));
    expect(
      (
        await ops.put(`/api/live/rtc-targets/${t!.id}`, {
          kind: "turn",
          name: "rtc-par-1",
          state: "active",
          urls: ["turn:x.example.test:3478"],
        })
      ).statusCode,
    ).toBe(400);
  });

  it("is drained, switched off and removed only when off; readers only read; without the key nothing is saved", async () => {
    const ops = await member(["operations"]);
    const auditor = await member(["auditor"]);
    const [t] = (await ops.get("/api/live/rtc-targets")).json().targets as { id: string }[];
    expect((await auditor.get("/api/live/rtc-targets")).statusCode).toBe(200);
    expect((await auditor.put(`/api/live/rtc-targets/${t!.id}/state`, { state: "off" })).statusCode).toBe(403);
    expect((await ops.del(`/api/live/rtc-targets/${t!.id}`)).statusCode).toBe(409);
    expect((await ops.put(`/api/live/rtc-targets/${t!.id}/state`, { state: "draining" })).json().target.state).toBe(
      "draining",
    );
    expect((await ops.put(`/api/live/rtc-targets/${t!.id}/state`, { state: "off" })).json().target.state).toBe("off");
    expect((await ops.del(`/api/live/rtc-targets/${t!.id}`)).statusCode).toBe(200);
    const plain = await member(["operations"], () => keyless);
    expect((await plain.get("/api/live/rtc-targets")).json().canSeal).toBe(false);
    expect((await plain.post("/api/live/rtc-targets", { ...LIVEKIT, name: "rtc-nokey" })).statusCode).toBe(409);
  });

  it("shows the portal's probe, and a target in use that fails or isn't probed comes to the attention page", async () => {
    const ops = await member(["operations"]);
    await sql`update platform.rtc_targets set probed_at = now(), probe_ok = true, probe_ms = 12 where name = 'turn-1'`;
    await sql`update platform.rtc_targets set probed_at = now(), probe_ok = false, probe_error = 'connect ECONNREFUSED' where name = 'ice-1'`;
    const { targets } = (await ops.get("/api/live/rtc-targets")).json() as {
      targets: { name: string; probe: { ok: boolean; watched: boolean; error: string | null } | null }[];
    };
    expect(targets.map((x) => [x.name, x.probe?.ok, x.probe?.watched])).toEqual([
      ["turn-1", true, true],
      ["ice-1", false, true],
    ]);
    const items = await liveAttention(db.core);
    expect(items.filter((i) => i.kind.startsWith("rtc_"))).toEqual([
      expect.objectContaining({ kind: "rtc_target_failed", title: "ice-1", detail: "connect ECONNREFUSED" }),
    ]);
    await sql`update platform.rtc_targets set probed_at = now() - interval '10 minutes' where name = 'turn-1'`;
    expect((await liveAttention(db.core)).map((i) => i.kind).sort()).toContain("rtc_target_unwatched");
    const attention = await ops.get("/api/attention");
    expect(attention.statusCode).toBe(200);
    expect(JSON.stringify(attention.json())).toContain("rtc_target_failed");
  });
});

describe("the portal's media and TURN servers, imported once from its settings", () => {
  const PORTAL_ENV = [
    "LIVEKIT_URL=wss://rtc.portal.test/",
    "LIVEKIT_API_URL=http://127.0.0.1:7880",
    "LIVEKIT_API_KEY=APIportal",
    `LIVEKIT_API_SECRET=${"p".repeat(40)}`,
    "TURN_URLS=turns:turn.portal.test:5349, turn:turn.portal.test:3478?transport=udp",
    `TURN_SECRET=${"q".repeat(32)}`,
    'ICE_SERVERS=[{"urls":"stun:stun.portal.test"},{"urls":["turn:ice.portal.test:3478"],"username":"u","credential":"c"}]',
    "OTHER=ignored",
  ].join(String.fromCharCode(10));
  const seal = (plain: string) => sealSecret(consoleKey, plain);

  it("reads the variables as the portal does: STUN left out, the URL without its slash", () => {
    const env = parseImportedVariables(PORTAL_ENV, RTC_VARIABLES);
    expect(env.OTHER).toBeUndefined();
    expect(rtcTargetsOf(env).map((t) => [t.kind, t.name])).toEqual([
      ["livekit", "env-livekit"],
      ["turn", "env-turn"],
      ["ice", "env-ice-2"],
    ]);
    expect(rtcTargetsOf(env)[0]).toMatchObject({ url: "wss://rtc.portal.test", apiUrl: "http://127.0.0.1:7880" });
  });

  it("makes the targets and hands them to the console, once; a target saved here before wins", async () => {
    await sql`delete from platform.rtc_targets`;
    await sql`delete from platform_settings where key = 'rtcTargets'`;
    const env = parseImportedVariables(PORTAL_ENV, RTC_VARIABLES);
    const first = { imported: [] as string[], kept: [] as string[], failed: [] as { name: string; error: string }[] };
    await importRtcInto(first, db.core, env, seal);
    expect(first).toEqual({ imported: [RTC_IMPORT], kept: [], failed: [] });
    const rows = await sql<{ name: string; secret: Buffer | null; urls: string[] }[]>`
      select name, secret, urls from platform.rtc_targets order by name`;
    expect(rows.map((r) => r.name)).toEqual(["env-ice-2", "env-livekit", "env-turn"]);
    expect(openSecret(consoleKey, rows.find((r) => r.name === "env-livekit")!.secret!)).toBe("p".repeat(40));
    expect(openSecret(consoleKey, rows.find((r) => r.name === "env-turn")!.secret!)).toBe("q".repeat(32));
    const [set] = await sql<{ n: number }[]>`select count(*)::int as n from platform_settings where key = 'rtcTargets'`;
    expect(set!.n).toBe(1);
    // Again: the console has them, nothing is made or changed (also after a target was removed here).
    await sql`delete from platform.rtc_targets where name = 'env-turn'`;
    expect(await importRtcTargets(db.core, env, seal)).toBe(false);
    const again = { imported: [] as string[], kept: [] as string[], failed: [] as { name: string; error: string }[] };
    await importRtcInto(again, db.core, env, seal);
    expect(again.kept).toEqual([RTC_IMPORT]);
    expect(await sql`select name from platform.rtc_targets where name = 'env-turn'`).toEqual([]);
  });

  it("imports nothing without the console's key, and marks nothing", async () => {
    await sql`delete from platform.rtc_targets`;
    await sql`delete from platform_settings where key = 'rtcTargets'`;
    const result = { imported: [] as string[], kept: [] as string[], failed: [] as { name: string; error: string }[] };
    await importRtcInto(result, db.core, parseImportedVariables(PORTAL_ENV, RTC_VARIABLES), undefined);
    expect(result.failed.map((f) => f.error)).toEqual([expect.stringMatching(/CONSOLE_KMS_KEY/)]);
    expect(await sql`select name from platform.rtc_targets`).toEqual([]);
    expect(await sql`select key from platform_settings where key = 'rtcTargets'`).toEqual([]);
  });
});
