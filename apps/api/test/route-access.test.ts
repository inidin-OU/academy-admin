// Covers “who may call each route” and the functions.
import { readFileSync, writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp, routeAccess } from "../src/app.js";
import { ROLES } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import type { Db } from "../src/db.js";
import { allows, FUNCTIONS, FUNCTION_NAMES, held, may } from "../src/permissions.js";
import { connect } from "./db.js";

/*
 * Who may call each route (permissions.ts, the owner's plan of 29.11.2026): route-access.json lists
 * every guarded route with the roles it lets in. A change of rights shows there in the same PR:
 * UPDATE_ROUTE_ACCESS=1 writes the file anew from the code, to be looked at in the diff.
 */
const FILE = new URL("./route-access.json", import.meta.url);
const config = { ...loadConfig(), logLevel: "silent" as const };
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;

beforeAll(async () => {
  ({ db, end } = connect(config));
  app = await buildApp(config, db);
  await app.ready();
});
afterAll(async () => {
  await app.close();
  await end();
});

describe("who may call each route", () => {
  it("is what route-access.json says, route by route", () => {
    const routes = routeAccess.get(app)!;
    const now = Object.fromEntries(
      [...routes.entries()]
        .filter(([key]) => !key.startsWith("HEAD "))
        .map(([key, a]) => [key, ROLES.filter((r) => allows([r], a))] as const)
        .sort(([a], [b]) => a.localeCompare(b)),
    );
    if (process.env.UPDATE_ROUTE_ACCESS === "1") writeFileSync(FILE, `${JSON.stringify(now, null, 1)}\n`);
    const kept = JSON.parse(readFileSync(FILE, "utf8")) as Record<string, string[]>;
    // Each list in the roles' order, so the comparison is about who, not about the order written.
    const sorted = (m: Record<string, readonly string[]>) =>
      Object.fromEntries(Object.entries(m).map(([k, v]) => [k, ROLES.filter((r) => v.includes(r))]));
    expect(sorted(now)).toEqual(sorted(kept));
  });

  it("asks only for functions that exist, and every function is asked for by some route", () => {
    const asked = new Set([...routeAccess.get(app)!.values()].map((a) => a.fn));
    for (const fn of asked) expect(FUNCTION_NAMES).toContain(fn);
    expect(FUNCTION_NAMES.filter((fn) => !asked.has(fn))).toEqual([]);
  });
});

describe("the functions", () => {
  it("let whoever changes a function read it too, and nobody without a role", () => {
    for (const fn of FUNCTION_NAMES) {
      for (const r of FUNCTIONS[fn].write) expect(may([r], fn), `${r} reads ${fn}`).toBe(true);
      expect(may([], fn)).toBe(false);
      expect(may(null, fn, "write")).toBe(false);
    }
  });

  it("are handed to the web app as reads and changes", () => {
    const admin = held(["admin"]);
    expect(admin).toContain("organisations");
    expect(admin).toContain("organisations:write");
    expect(held(["auditor"]).some((p) => p.endsWith(":write"))).toBe(false);
  });
});
