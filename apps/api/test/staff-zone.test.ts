/**
 * A team member's own time zone (ADR 0021, addendum Z7): chosen on the account page, null for the device's, an IANA
 * name Node knows; each sets only their own, logged; /api/me hands it to the pages. And the working days of the
 * platform's knowledge protection process, counted in the platform's days.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db } from "../src/db.js";
import { workingDaysSince } from "../src/knowledge-protection.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";

const config = { ...loadConfig(), logLevel: "silent" as const };
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
const origin = config.origin;
let n = 0;

beforeAll(async () => {
  ({ db, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
});
afterAll(async () => {
  await app.close();
  await end();
});

async function member(roles: Role[]) {
  const email = `zone${++n}-${process.pid}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Zone ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  const [staff] = await db.admin<{ id: string }[]>`select id from admin.staff where email = ${email}`;
  return {
    id: staff!.id,
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    put: (url: string, payload: object) => app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
  };
}

describe("a team member's time zone", () => {
  it("is automatic at first, then the one they chose, back to automatic with null, logged", async () => {
    const m = await member(["auditor"]);
    expect((await m.get("/api/me")).json().timeZone).toBeNull();
    expect((await m.get("/api/account")).json().timeZone).toBeNull();

    const set = await m.put("/api/account/time-zone", { timeZone: "Pacific/Auckland" });
    expect(set.statusCode).toBe(200);
    expect(set.json()).toEqual({ timeZone: "Pacific/Auckland" });
    expect((await m.get("/api/me")).json().timeZone).toBe("Pacific/Auckland");
    expect((await m.get("/api/account")).json().timeZone).toBe("Pacific/Auckland");

    expect((await m.put("/api/account/time-zone", { timeZone: null })).statusCode).toBe(200);
    expect((await m.get("/api/me")).json().timeZone).toBeNull();

    const log = await db.admin<{ detail: { timeZone: string | null } }[]>`
      select detail from admin.audit where staff_id = ${m.id} and action = 'time_zone_set' order by at, id`;
    expect(log.map((l) => l.detail.timeZone)).toEqual(["Pacific/Auckland", null]);
  });

  it("takes IANA names only: no abbreviations, offsets or unknown names", async () => {
    const m = await member(["support"]);
    for (const timeZone of ["CET", "+01:00", "Etc/GMT-1", "Mars/Olympus_Mons", "", "x".repeat(65)])
      expect((await m.put("/api/account/time-zone", { timeZone })).statusCode).toBe(400);
    expect((await m.put("/api/account/time-zone", { timeZone: "Asia/Kolkata" })).statusCode).toBe(200);
    expect((await m.put("/api/account/time-zone", { timeZone: "UTC" })).statusCode).toBe(200);
  });

  it("is each member's own: setting it changes no one else's", async () => {
    const a = await member(["admin"]);
    const b = await member(["operations"]);
    await a.put("/api/account/time-zone", { timeZone: "America/New_York" });
    expect((await b.get("/api/me")).json().timeZone).toBeNull();
    expect((await a.get("/api/me")).json().timeZone).toBe("America/New_York");
  });
});

describe("working days of a knowledge protection request", () => {
  const paris = "Europe/Paris";

  it("count Monday to Friday after the day it came, in the platform's days", () => {
    // Monday 30 November 2026, 10:00 Paris; the following Monday is 5 working days on.
    const requested = new Date("2026-11-30T09:00:00Z");
    expect(workingDaysSince(requested, new Date("2026-11-30T22:00:00Z"), paris)).toBe(0);
    expect(workingDaysSince(requested, new Date("2026-12-04T12:00:00Z"), paris)).toBe(4);
    expect(workingDaysSince(requested, new Date("2026-12-06T12:00:00Z"), paris)).toBe(4);
    expect(workingDaysSince(requested, new Date("2026-12-07T08:00:00Z"), paris)).toBe(5);
  });

  it("turn the day at midnight Paris, not UTC: 23:30 UTC is already the next day", () => {
    const requested = new Date("2026-12-01T10:00:00Z");
    expect(workingDaysSince(requested, new Date("2026-12-01T22:59:00Z"), paris)).toBe(0);
    expect(workingDaysSince(requested, new Date("2026-12-01T23:30:00Z"), paris)).toBe(1);
    // A request at 23:30 UTC on a Friday came on Saturday in Paris: Monday is its first working day.
    expect(workingDaysSince(new Date("2026-12-04T23:30:00Z"), new Date("2026-12-07T12:00:00Z"), paris)).toBe(1);
  });

  it("are the same whatever the viewer's zone, and hold over the change of time", () => {
    const requested = new Date("2026-10-23T08:00:00Z"); // Friday, summer time
    expect(workingDaysSince(requested, new Date("2026-10-26T23:00:00Z"), paris)).toBe(2); // Tuesday 00:00 winter time
    expect(workingDaysSince(requested, new Date("2026-10-26T22:59:00Z"), paris)).toBe(1);
    expect(workingDaysSince(requested, new Date("2026-10-26T22:59:00Z"), "Pacific/Auckland")).toBe(2);
  });
});
