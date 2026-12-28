// The check against swallowed errors (scripts/swallow-check.mjs, ADR 0049): which catches
// it finds, which marks and handlers let a place through, and that the repository passes it.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain script without types
import { places } from "../../../scripts/swallow-check.mjs";

/** The repository's root, where the script is. */
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

describe("the swallow check", () => {
  it("finds catches that drop their error and empty catch blocks", () => {
    const text = [
      "await a().catch(() => {});",
      "await b().catch(() => null);",
      "await c().catch((_err) => []);",
      "await d().catch(async () => ({}));",
      "try { e(); } catch {}",
      "try { f(); } catch (err) {}",
    ].join("\n");
    expect(places(text)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("lets handlers, kept errors, comments and marked places through", () => {
    const text = [
      'await a().catch(warnIgnored("x.y", "why"));',
      "await b().catch((err) => log.warn({ err }, 'b'));",
      "try { c(); } catch {",
      "  // nothing to say: the default stays",
      "}",
      "// swallow-ok: the body of an error answer",
      "await d().catch(() => null);",
      "await e().catch(() => null); /* swallow-ok: in JSX */",
    ].join("\n");
    expect(places(text)).toEqual([]);
  });

  it("passes on this repository", () => {
    expect(() => execFileSync("node", ["scripts/swallow-check.mjs"], { cwd: repoRoot, stdio: "pipe" })).not.toThrow();
  });
});
