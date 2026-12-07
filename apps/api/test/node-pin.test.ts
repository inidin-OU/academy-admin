/**
 * Node on the server (ADR 0025, the portal's ADR 0565): install.sh lays out the tested version once, from an
 * archive with the SHA-256 pinned in deploy/node-release.env; an update deploys only code and never touches Node.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { shellText } from "./shell-text.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const read = (file: string) => readFileSync(`${root}${file}`, "utf8").replace(/\r\n/g, "\n");
const value = (text: string, key: string) => new RegExp(`^${key}=(.*)$`, "m").exec(text)?.[1];

describe("Node on the server", () => {
  const pin = read("deploy/node-release.env");
  const tested = JSON.parse(read("versions.json")).node;

  it("is pinned to the tested version with the SHA-256 of both archives, and the docs say so", () => {
    expect(value(pin, "NODE_VERSION")).toBe(tested);
    expect(value(pin, "NODE_SHA256_X64")).toMatch(/^[0-9a-f]{64}$/);
    expect(value(pin, "NODE_SHA256_ARM64")).toMatch(/^[0-9a-f]{64}$/);
    for (const file of ["README.md", "docs/install.md"])
      expect(read(file), file).toContain(`Tested with Node ${tested}`);
  });

  it("is what install.sh checks, with no checksums fetched beside the archive", () => {
    const text = shellText("install.sh");
    expect(text).not.toMatch(/latest-v\d+\.x/);
    expect(text).not.toMatch(/curl[^\n]*SHASUMS256\.txt/);
    expect(text).toMatch(/\. "\$here\/deploy\/node-release\.env"/);
  });

  it("is never installed by an update", () => {
    const text = shellText("deploy/update.sh");
    expect(text).not.toMatch(/nodejs\.org\/dist/);
    expect(text).not.toMatch(/node-release\.env/);
    expect(text).not.toMatch(/^node_refresh\(\)/m);
  });
});
