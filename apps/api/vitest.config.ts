import { defineConfig } from "vitest/config";
import { platformTimeZone, setProcessZone } from "./src/time/platform-zone.js";

// The tests need PostgreSQL with the portal's core schema (db/core-schema.sql, test/global-setup.ts).
// TEST_DATABASE_URL is a superuser's: the setup makes the console's two roles from deploy/database-role.sql
// and database-role-split.sql with it, and the app connects as those roles, with exactly the rights
// the console has on a server (test/db.ts).
const superuser = new URL(
  process.env.TEST_DATABASE_URL ?? "postgres://academy:academy@localhost:5432/academy_admin_test",
);
const consoleRole = new URL(superuser.href);
// Roles of their own per test database: checkouts that test side by side on one server never share
// a role's settings.
const database = superuser.pathname.slice(1);
consoleRole.username = `${database}_admin`;
consoleRole.password = "academy-admin-test";
const coreRole = new URL(superuser.href);
coreRole.username = `${database}_core`;
coreRole.password = "academy-admin-core-test";
// The global setup runs in this process, not with test.env: it makes these roles.
process.env.TEST_SUPERUSER_URL = superuser.href;
process.env.DATABASE_URL = consoleRole.href;
process.env.CORE_DATABASE_URL = coreRole.href;
// The global set-up runs here: Node in the platform zone there too (test/zone-setup.ts, the portal's ADR 0535).
setProcessZone(process.env.TEST_TZ?.trim() || platformTimeZone());

export default defineConfig({
  test: {
    globalSetup: ["./test/global-setup.ts"],
    // Before anything reads a time: Node in the platform zone (or TEST_TZ, the zone shaker).
    setupFiles: ["./test/zone-setup.ts"],
    env: {
      NODE_ENV: "test",
      // Synthetic operator for calendar/DST cases; installations default to UTC.
      COMPANY_TIME_ZONE: "Europe/Helsinki",
      TEST_SUPERUSER_URL: superuser.href,
      DATABASE_URL: consoleRole.href,
      CORE_DATABASE_URL: coreRole.href,
      // The sign-in's limit per address (app.ts) is tried with its own app in auth.test.ts.
      AUTH_PER_MINUTE: "100000",
      ADMIN_ORIGIN: "https://admin.academy.test",
      ADMIN_DATA_KEY: Buffer.alloc(32, 7).toString("base64"),
    },
    fileParallelism: false,
    // The console's CI shares the runner host with up to four portal runs: a case takes two to three
    // times as long there. CI gets 45 s, like the portal; on a developer's machine 15 s stay, so a
    // real hang still shows.
    testTimeout: process.env.CI || process.env.GITEA_ACTIONS || process.env.GITHUB_ACTIONS ? 45_000 : 15_000,
  },
});
