// Covers the console's settings and the image build's context.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

const KEY = Buffer.alloc(32, 7).toString("base64");

describe("the console's settings", () => {
  it("uses the known development key only for a console on this machine, by the portal's rule (docs/development-keys.md)", () => {
    const local = { DATABASE_URL: "postgres://a:b@localhost:5432/academy", ADMIN_ORIGIN: "http://localhost:3002" };
    expect(loadConfig(local).dataKey).toEqual(Buffer.alloc(32, 1));
    expect(
      loadConfig({ ...local, NODE_ENV: "development", CORE_DATABASE_URL: "postgres://c:d@127.0.0.1/academy" }).dataKey,
    ).toEqual(Buffer.alloc(32, 1));
    // HTTPS on this machine is still this machine, as in the portal.
    expect(loadConfig({ ...local, ADMIN_ORIGIN: "https://localhost:3443" }).dataKey).toEqual(Buffer.alloc(32, 1));
    // Without NODE_ENV or in development, anywhere else: a server, which doesn't start without NODE_ENV=production.
    for (const env of [
      { ...local, DATABASE_URL: "postgres://a:b@db.example.test:5432/academy" },
      { ...local, CORE_DATABASE_URL: "postgres://c:d@db.example.test/academy" },
      // A name that only starts like a loopback address is a host elsewhere.
      { ...local, CORE_DATABASE_URL: "postgres://c:d@127.db.example.test/academy" },
      { ...local, ADMIN_ORIGIN: "https://admin.example.test" },
      { ...local, NODE_ENV: "development", ADMIN_ORIGIN: "https://admin.example.test" },
      // Also with a key of its own: the portal refuses such a server too.
      { ...local, NODE_ENV: "development", ADMIN_ORIGIN: "https://admin.example.test", ADMIN_DATA_KEY: KEY },
    ])
      expect(() => loadConfig(env), JSON.stringify(env)).toThrow(
        /is for one machine only.*a server needs NODE_ENV=production/,
      );
    // Production asks for its own key, also on this machine.
    expect(() => loadConfig({ ...local, NODE_ENV: "production" })).toThrow(/ADMIN_DATA_KEY is required in production/);
    expect(
      loadConfig({ ...local, NODE_ENV: "production", ADMIN_ORIGIN: "https://admin.example.test", ADMIN_DATA_KEY: KEY })
        .dataKey,
    ).toEqual(Buffer.alloc(32, 7));
  });

  it("syncs the AI list prices by itself only in production, elsewhere only when told", () => {
    const local = { DATABASE_URL: "postgres://a:b@localhost:5432/academy", ADMIN_ORIGIN: "http://localhost:3002" };
    const prod = { ...local, NODE_ENV: "production", ADMIN_ORIGIN: "https://admin.example.test", ADMIN_DATA_KEY: KEY };
    expect(loadConfig(local).priceSyncAuto).toBe(false);
    expect(loadConfig({ ...local, PRICE_SYNC_AUTO: "true" }).priceSyncAuto).toBe(true);
    expect(loadConfig(prod).priceSyncAuto).toBe(true);
    expect(loadConfig({ ...prod, PRICE_SYNC_AUTO: "false" }).priceSyncAuto).toBe(false);
  });
});

describe("the image build's context", () => {
  it("leaves out local settings files anywhere in the checkout", () => {
    const ignored = readFileSync(fileURLToPath(new URL("../../../.dockerignore", import.meta.url)), "utf8")
      .split("\n")
      .map((l) => l.trim());
    // apps/api/.env, apps/web/.env.local and the like, besides the installation's own files.
    for (const pattern of [
      ".env",
      ".env.*",
      "**/.env",
      "**/.env.*",
      "*.env",
      "**/*.env",
      "docker/admin.env",
      "install.env",
    ])
      expect(ignored, pattern).toContain(pattern);
    expect(ignored.some((l) => l.startsWith("!") && /env/.test(l))).toBe(false);
  });
});
