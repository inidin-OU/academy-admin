// Covers the console's settings, including the case “are all in docs/configuration.md, and nothing there that the console doesn't read”.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/*
 * Every setting the console reads from its environment is in docs/configuration.md: who sets up a
 * console on a server of its own needs the whole list.
 */
const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

describe("the console's settings", () => {
  it("are all in docs/configuration.md, and nothing there that the console doesn't read", () => {
    const source = read("../src/config.ts");
    const env = source.slice(
      source.indexOf("const Env = z.object({"),
      source.indexOf("});", source.indexOf("const Env = z.object({")),
    );
    const keys = [...env.matchAll(/^ {2}([A-Z][A-Z0-9_]+):/gm)].map((m) => m[1]!);
    expect(keys.length).toBeGreaterThan(30);
    const doc = read("../../../docs/configuration.md");
    const documented = [...doc.matchAll(/^\| `([A-Z][A-Z0-9_]+)` \|/gm)].map((m) => m[1]!);
    expect(
      keys.filter((k) => !documented.includes(k)),
      "read but not documented",
    ).toEqual([]);
    expect(
      documented.filter((k) => !keys.includes(k)),
      "documented but not read",
    ).toEqual([]);
  });
});
