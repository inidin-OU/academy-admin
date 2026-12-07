// Covers “Node's zone” and “PLATFORM_TIME_ZONE”.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createSql, sessionTimeZone, type Db } from "../src/db.js";
import { loadConfig } from "../src/config.js";
import {
  canonicalZone,
  isIanaZone,
  nodeTimeZone,
  platformTimeZone,
  setProcessZone,
} from "../src/time/platform-zone.js";
import { checkClock, clockProblem, readClock } from "../src/time/start-check.js";
import { connect } from "./db.js";

// The console sets its clock itself, as the portal does (the portal's ADR 0535): Node's zone and both database
// connections' sessions come from PLATFORM_TIME_ZONE, never from the machine.

function wallClock(at: Date, zone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(at);
}
function localClock(at: Date): string {
  // fixed clock: a fixed instant, read in Node's own zone on purpose (that is what this test checks)
  return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
}
const SUMMER_NOON_UTC = new Date("2026-07-01T12:00:00Z");

describe("Node's zone", () => {
  const before = nodeTimeZone();
  afterEach(() => {
    setProcessZone(before);
  });

  it("is the platform zone in tests (or TEST_TZ), whatever the machine says", () => {
    const want = process.env.TEST_TZ?.trim() || platformTimeZone();
    expect(canonicalZone(nodeTimeZone())).toBe(canonicalZone(want));
    expect(localClock(SUMMER_NOON_UTC)).toBe(wallClock(SUMMER_NOON_UTC, want));
  });

  it("follows a zone set at runtime, also on Windows", () => {
    setProcessZone("Asia/Kolkata");
    expect(localClock(SUMMER_NOON_UTC)).toBe("17:30");
    setProcessZone("Europe/Paris");
    expect(localClock(SUMMER_NOON_UTC)).toBe("14:00");
  });
});

describe("PLATFORM_TIME_ZONE", () => {
  it("is Europe/Paris unless the installation chose another IANA zone", () => {
    expect(platformTimeZone({})).toBe("Europe/Paris");
    expect(platformTimeZone({ PLATFORM_TIME_ZONE: "America/New_York" })).toBe("America/New_York");
    for (const zone of ["CET", "EST", "Etc/GMT-1", "+01:00", "Europe/Atlantis"])
      expect(isIanaZone(zone), zone).toBe(false);
    expect(() => platformTimeZone({ PLATFORM_TIME_ZONE: "CET" })).toThrow(/PLATFORM_TIME_ZONE=CET/);
    expect(() => loadConfig({ ...process.env, PLATFORM_TIME_ZONE: "EST" })).toThrow();
  });
});

describe("the database sessions", () => {
  let db: Db;
  let end: () => Promise<void>;
  beforeAll(() => {
    ({ db, end } = connect(loadConfig()));
  });
  afterAll(async () => {
    await end();
  });

  it("count in the platform zone on both connections, set when they connect", async () => {
    expect(sessionTimeZone({ NODE_ENV: "production", TEST_DB_TIME_ZONE: "Pacific/Auckland" })).toBe("Europe/Paris");
    expect(sessionTimeZone({ NODE_ENV: "test", TEST_DB_TIME_ZONE: "Pacific/Auckland" })).toBe("Pacific/Auckland");
    const clock = await readClock(db, platformTimeZone());
    expect(canonicalZone(clock.database)).toBe(canonicalZone(sessionTimeZone()));
    expect(canonicalZone(clock.core)).toBe(canonicalZone(sessionTimeZone()));
  });

  it("let the console start on a server whose settings are unchanged: no PLATFORM_TIME_ZONE, no TZ", async () => {
    // Nothing on the servers changes (the portal's ADR 0535): Europe/Paris by default, set by the console for
    // Node and both sessions, whatever the database server counts in; the check compares what it set itself.
    const unchanged = { NODE_ENV: "production" } as NodeJS.ProcessEnv;
    expect(sessionTimeZone(unchanged)).toBe("Europe/Paris");
    const before = nodeTimeZone();
    const admin = createSql(process.env.DATABASE_URL!, { max: 1, timeZone: sessionTimeZone(unchanged) });
    const core = createSql(process.env.CORE_DATABASE_URL!, { max: 1, timeZone: sessionTimeZone(unchanged) });
    try {
      setProcessZone(platformTimeZone(unchanged));
      const clock = await checkClock({ admin, core }, platformTimeZone(unchanged));
      expect(clockProblem(clock)).toBeNull();
    } finally {
      setProcessZone(before);
      await admin.end();
      await core.end();
    }
  });

  it("refuse to start the console when a session counts in another zone, and say which", async () => {
    const tokyo = createSql(process.env.CORE_DATABASE_URL!, { max: 1, timeZone: "Asia/Tokyo" });
    try {
      await expect(checkClock({ admin: db.admin, core: tokyo }, "Europe/Paris")).rejects.toThrow(
        /core connection.*Asia\/Tokyo/,
      );
    } finally {
      await tokyo.end();
    }
    expect(
      clockProblem({ platform: "Europe/Paris", database: "Europe/Paris", core: "Europe/Paris", node: "Europe/Paris" }),
    ).toBeNull();
    expect(
      clockProblem({ platform: "Europe/Kyiv", database: "Europe/Kiev", core: "Europe/Kyiv", node: "Europe/Kyiv" }),
    ).toBeNull();
    expect(
      clockProblem({ platform: "Europe/Paris", database: "Etc/UTC", core: "Europe/Paris", node: "Europe/Paris" }),
    ).toContain("database session counts in Etc/UTC");
  });
});
