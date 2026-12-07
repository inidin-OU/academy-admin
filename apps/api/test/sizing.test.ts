/**
 * The limits of every service on a machine, worked out from its memory, its CPUs and its roles (the portal's
 * ADR 0428; now the console's, ADR 0007): deploy/sizing.sh, which the console's installer runs.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const bash =
  process.platform === "win32" && existsSync("C:/Program Files/Git/bin/bash.exe")
    ? "C:/Program Files/Git/bin/bash.exe"
    : "bash";

function sizing(args: string[]): { env: Record<string, string>; stderr: string; status: number | null } {
  const r = spawnSync(bash, [`${root}deploy/sizing.sh`, ...args], { encoding: "utf8" });
  const env: Record<string, string> = {};
  for (const line of r.stdout.split("\n")) {
    const [, key, value] = /^([A-Z0-9_]+)=(.*)$/.exec(line) ?? [];
    if (key && value !== undefined) env[key] = value.replace(/^"|"$/g, "");
  }
  return { env, stderr: r.stderr, status: r.status };
}

const mb = (v: string | undefined) => {
  const [, n, unit] = /^(\d+)(M|G|MB|GB|mb)$/.exec(v ?? "") ?? [];
  if (!n || !unit) throw new Error(`not a size: ${v}`);
  return Number(n) * (unit.startsWith("G") ? 1024 : 1);
};

/** The memory every service may take: the sum of MemoryMax as provision applies it, and the lab's runs. */
const caps = (env: Record<string, string>) =>
  Object.entries(env)
    .filter(([k]) => k.endsWith("_MEMORY_MAX") || k === "LAB_RUN_MEMORY")
    .reduce((sum, [k, v]) => sum + mb(v) * (k === "LAB_RUN_MEMORY" ? Number(env.LAB_PARALLEL_RUNS) : 1), 0);

describe("deploy/sizing.sh", () => {
  it("keeps every service of an all-in-one machine within 85 % of its memory", () => {
    const { env, status } = sizing(["--roles", "all", "--modules", "live docling", "--mem-mb", "16000", "--cpus", "8"]);
    expect(status).toBe(0);
    expect(env.ACADEMY_ROLES).toBe("portal,admin,db,lab");
    expect(env.TOO_SMALL).toBe("");
    expect(Number(env.BUDGET_MB)).toBe(13600);
    expect(caps(env)).toBeLessThanOrEqual(13600);
    // Every key provision reads is there.
    for (const k of [
      "API_MEMORY_HIGH",
      "API_NODE_HEAP",
      "WEB_MEMORY_MAX",
      "CONSOLE_MEMORY_MAX",
      "CONNECTORS_MEMORY_MAX",
      "RELAY_MEMORY_MAX",
      "C2PA_MEMORY_MAX",
      "GIT_AREA_MEMORY_MAX",
      "OPENBAO_MEMORY_MAX",
      "CLAMD_MEMORY_MAX",
      "DOCLING_MEMORY_MAX",
      "LIVEKIT_MEMORY_MAX",
      "PG_SHARED_BUFFERS",
      "PG_MAX_CONNECTIONS",
      "REDIS_MAXMEMORY",
      "LAB_AGENT_MEMORY_MAX",
      "LAB_PARALLEL_RUNS",
      "SWAP_SIZE",
    ]) {
      expect(env[k], k).toBeTruthy();
    }
    expect(mb(env.API_MEMORY_HIGH)).toBeLessThan(mb(env.API_MEMORY_MAX));
    expect(Number(env.API_NODE_HEAP)).toBeLessThan(mb(env.API_MEMORY_MAX));
  });

  it("gives a database machine alone most of its memory, in PostgreSQL's own units", () => {
    const { env } = sizing(["--roles", "db", "--mem-mb", "32000", "--cpus", "8"]);
    expect(Object.keys(env).some((k) => k.startsWith("API_"))).toBe(false);
    expect(env.PG_SHARED_BUFFERS).toMatch(/^\d+(MB|GB)$/);
    expect(env.PG_WORK_MEM).toMatch(/^\d+MB$/);
    expect(env.REDIS_MAXMEMORY).toMatch(/^\d+mb$/);
    // shared_buffers a quarter of what PostgreSQL gets, which is most of the budget.
    expect(mb(env.PG_MEMORY_MAX)).toBeGreaterThan(20000);
    expect(mb(env.PG_SHARED_BUFFERS)).toBeGreaterThan(mb(env.PG_MEMORY_MAX) / 5);
    expect(env.SWAP_SIZE).toBe("1G");
  });

  it("sizes a lab machine's parallel runs by its memory and CPUs", () => {
    expect(Number(sizing(["--roles", "lab", "--mem-mb", "64000", "--cpus", "16"]).env.LAB_PARALLEL_RUNS)).toBe(32);
    expect(
      Number(sizing(["--roles", "lab", "--mem-mb", "8000", "--cpus", "4"]).env.LAB_PARALLEL_RUNS),
    ).toBeLessThanOrEqual(8);
  });

  it("says a machine is too small instead of handing out numbers that don't fit", () => {
    const { env, stderr, status } = sizing([
      "--roles",
      "all",
      "--modules",
      "docling",
      "--mem-mb",
      "3800",
      "--cpus",
      "2",
    ]);
    expect(status).toBe(0);
    expect(env.TOO_SMALL).toMatch(/floors need \d+ MB, the budget is \d+ MB/);
    expect(stderr).toMatch(/small for its roles/);
  });

  it("refuses an unknown role", () => {
    expect(sizing(["--roles", "portal,cache", "--mem-mb", "8000"]).status).not.toBe(0);
  });

  it("sizes portal, admin and web (the marketing site) apart", () => {
    const portal = sizing(["--roles", "portal", "--mem-mb", "8000", "--cpus", "4"]).env;
    expect(portal.API_MEMORY_MAX).toBeTruthy();
    expect(portal.CONSOLE_MEMORY_MAX).toBeUndefined();
    expect(Object.keys(portal).some((k) => k.startsWith("SITE_"))).toBe(false);
    const both = sizing(["--roles", "portal,admin", "--mem-mb", "8000", "--cpus", "4"]).env;
    expect(both.CONSOLE_MEMORY_MAX).toBeTruthy();
    // The console takes its share from the portal's machine, never more than the budget.
    expect(caps(both)).toBeLessThanOrEqual(Number(both.BUDGET_MB));
    // The website on the portal's machine.
    const three = sizing(["--roles", "portal,admin,web", "--mem-mb", "8000", "--cpus", "4"]).env;
    expect(three.SITE_MEMORY_MAX).toBeTruthy();
    expect(three.SITE_NODE_HEAP).toBeTruthy();
    expect(caps(three)).toBeLessThanOrEqual(Number(three.BUDGET_MB));
  });
});
