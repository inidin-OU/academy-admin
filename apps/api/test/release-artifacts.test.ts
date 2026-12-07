/**
 * Every new migration says whether the running code survives it (expand) or not (contract):
 * deploy/update.sh migrates while the version before still runs. A release holds the runtime only
 * (deploy/update.sh, RUNTIME), and nothing uploads or signs releases any more.
 */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain JavaScript in the repository's scripts folder, without type declarations
import { effectiveClass, problems, readMigrations } from "../../../scripts/release/migration-classes.mjs";
import { shellText } from "./shell-text.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const read = (p: string) => readFileSync(join(root, p), "utf8").replace(/\r\n/g, "\n");
const config = JSON.parse(read("deploy/release.json")) as {
  repo: string;
  migrations: { dir: string; classesFrom: number; schema: string };
};
type Migration = { file: string; number: number; deployClass: string | null; backupBefore: string[] };

function folder(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "academy-migrations-"));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return dir;
}

describe("migration classes", () => {
  it("every migration from classesFrom on says expand or contract", () => {
    const list = readMigrations(join(root, config.migrations.dir)) as Migration[];
    expect(list.length).toBeGreaterThan(5);
    expect(problems(list, config.migrations.classesFrom)).toEqual([]);
  });

  it("finds a missing, an unknown and a wrong class", () => {
    const dir = folder({
      "0001_old.sql": "create table a (id int);\n",
      "0002_new.sql": "-- A new table.\ncreate table b (id int);\n",
      "0003_typo.sql": "-- deploy: expnad\nalter table a add column x int;\n",
      "0004_drops.sql": "-- backup before: a\n-- deploy: expand\ndrop table a;\n",
      "0005_good.sql": "-- Adds a column.\n-- deploy: expand\nalter table b add column y int;\n",
      "0006_contract.sql": "-- deploy: contract\r\nalter table b drop column y;\r\n",
    });
    const list = readMigrations(dir) as Migration[];
    expect(list.map((m) => m.deployClass)).toEqual([null, null, "expnad", "expand", "expand", "contract"]);
    const found = problems(list, 2) as string[];
    expect(found).toHaveLength(3);
    expect(found[0]).toContain("0002_new.sql: says neither");
    expect(found[1]).toContain("0003_typo.sql");
    expect(found[2]).toContain("0004_drops.sql: deletes data");
    // Before classesFrom a migration needs no class; one that deletes data counts as contract.
    expect(problems(list.slice(0, 1), 2)).toEqual([]);
    expect(effectiveClass({ file: "x", number: 1, deployClass: null, backupBefore: ["a"] })).toBe("contract");
    expect(effectiveClass({ file: "x", number: 1, deployClass: null, backupBefore: [] })).toBe("unclassified");
  });
});

describe("deploy/release.json and the runtime of a release (deploy/update.sh)", () => {
  it("names the migrations, and every runtime path the release takes is one the build or the checkout has", () => {
    expect(config.repo).toBe("admin");
    expect(config.migrations.schema).toBe("admin");
    expect(existsSync(join(root, config.migrations.dir))).toBe(true);
    const update = shellText("deploy/update.sh");
    const runtime = /^RUNTIME=\(\r?\n([\s\S]*?)\r?\n\)$/m.exec(update)?.[1]?.split(/\s+/).filter(Boolean) ?? [];
    expect(runtime).toContain("apps/api/dist");
    expect(runtime).toContain("apps/web/.next");
    const built = new Set(["apps/api/dist", "apps/web/.next"]);
    for (const p of runtime) if (!built.has(p)) expect(existsSync(join(root, p)), p).toBe(true);
    // No source, tests, docs, CI or settings.
    for (const p of runtime) expect(p).not.toMatch(/(^|\/)(src|test|docs|\.gitea|\.git|node_modules)(\/|$)|\.env/);
  });
  it("no release workflow, upload or signature is left", () => {
    for (const p of [".gitea/workflows/release.yml", "scripts/release/pack.mjs", "scripts/release/upload.mjs"])
      expect(existsSync(join(root, p)), p).toBe(false);
  });
});

describe("the public copy's CI on GitHub (.github/workflows/ci.yml)", () => {
  const github = read(".github/workflows/ci.yml");
  const ci = read(".gitea/workflows/ci.yml");
  const image = (wf: string) => wf.match(/pgvector\/pgvector:[^\s]+/)?.[0];

  it("runs on GitHub only, in GitHub's syntax; Gitea keeps to .gitea/workflows", () => {
    expect(github).toMatch(/^\s+if: github\.server_url == 'https:\/\/github\.com'$/m);
    expect(github).not.toMatch(/uses: https:\/\//);
    expect(existsSync(join(root, ".gitea/workflows/ci.yml"))).toBe(true);
  });

  it("runs the project's checks on the same PostgreSQL image, and never deploys or uploads", () => {
    for (const step of [
      "pnpm install --frozen-lockfile",
      "pnpm audit --prod --audit-level high",
      "pnpm licences:check",
      "node scripts/release/migration-classes.mjs --check",
      "pnpm typecheck",
      "pnpm test",
      "pnpm build",
    ]) {
      expect(ci, step).toContain(step);
      expect(github, step).toContain(step);
    }
    expect(image(github)).toMatch(/-pg17@sha256:[0-9a-f]{64}$/);
    // Gitea's CI takes it from versions.json (the versions bench), so a candidate run can try another.
    expect(ci).toContain('"$(node scripts/versions-check.mjs --image postgres)"');
    expect(image(github)).toBe(JSON.parse(read("versions.json")).ci.postgres);
    expect(github).toContain("\npermissions:\n  contents: read\n");
    expect(github).not.toMatch(/secrets\.|upload\.mjs|packages: write/);
  });
});
