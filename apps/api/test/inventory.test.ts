// Exercises “npmPackages” with temporary directories.
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { nodeComponent, npmPackages } from "../src/inventory.js";

const root = mkdtempSync(join(tmpdir(), "inventory-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A store entry of pnpm: the package itself as a folder, its dependencies as links beside it. */
const entry = (dir: string, name: string, version: string) => {
  const pkg = join(root, "node_modules", ".pnpm", dir, "node_modules", name);
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ name, version }));
  return pkg;
};

describe("npmPackages", () => {
  it("lists each package of the store once, not the links to its dependencies", () => {
    const b = entry("b@2.0.0", "b", "2.0.0");
    entry("a@1.0.0", "a", "1.0.0");
    symlinkSync(b, join(root, "node_modules", ".pnpm", "a@1.0.0", "node_modules", "b"), "junction");
    entry("@scope+c@3.1.0_react@19.0.0", "@scope/c", "3.1.0");
    // A broken entry (no package.json) is left out.
    mkdirSync(join(root, "node_modules", ".pnpm", "d@1.0.0", "node_modules", "d"), { recursive: true });
    expect(npmPackages(root)).toEqual([
      { kind: "package", ecosystem: "npm", name: "@scope/c", version: "3.1.0" },
      { kind: "package", ecosystem: "npm", name: "a", version: "1.0.0" },
      { kind: "package", ecosystem: "npm", name: "b", version: "2.0.0" },
    ]);
  });

  it("finds nothing where there is no store", () => {
    expect(npmPackages(join(root, "nowhere"))).toEqual([]);
  });

  it("names the Node that runs it as a component", () => {
    expect(nodeComponent()).toEqual({
      kind: "component",
      ecosystem: "node",
      name: "node",
      version: process.versions.node,
    });
  });
});
