#!/usr/bin/env node
// No silently swallowed errors (central logging: the console's ADR 0049, the website's
// docs/error-events.md, the portal's ADR 0667). The same text in the console and the website; the portal has its own.
// A `.catch` whose handler drops the error and only gives back a literal (`.catch(() => {})`, `() => null`,
// `() => undefined`, `() => false`, `() => []`, `() => ({})`, …) and an empty `catch {}` leave no trace when something
// fails. Server code uses the handlers of its ignored.ts (warnIgnored / debugIgnored / unreadBody: a line with a
// stable code and the reason) or handles the failure: says it at error (reportFailure / failedWith), passes it on.
//
//   node scripts/swallow-check.mjs      check (part of `pnpm lint`, so CI runs it)
//
// A place that is right as it is says why, on its line or the one above:
//   // swallow-ok: <why nothing needs to be said>      (or /* swallow-ok: … */ inside JSX or a string of code)
// e.g. browser code, whose unhandled errors the page reports itself, reading an error answer's body. An empty catch
// block may instead hold a comment that says why. Checked are the apps' sources (apps/*/src), not tests, and not the
// exact copies of portal files (copies.json): those are checked where their original lives.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** A handler that ignores its error (no parameter, or one named `_…`) and gives back a literal or nothing. */
const LITERAL = String.raw`(?:\{\s*\}|undefined|null|true|false|void 0|-?\d+|""|''|\x60\x60|\[\s*\]|\(\s*\{\s*\}\s*\))`;
const HANDLER = String.raw`(?:async\s*)?\(\s*(?:_\w*\s*(?::\s*[\w.]+)?)?\s*\)\s*=>\s*${LITERAL}\s*,?\s*\)`;
const SILENT_CATCH = new RegExp(String.raw`\.catch\(\s*${HANDLER}`, "g");
/** An empty catch block: nothing but whitespace between its braces. */
const EMPTY_BLOCK = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/g;
const MARK = /(?:\/\/|\/\*) swallow-ok: \S/;

/** The lines (1-based) of one file's text that swallow an error unmarked. */
export function places(text) {
  const lines = text.split("\n");
  const found = [];
  for (const re of [SILENT_CATCH, EMPTY_BLOCK])
    for (const m of text.matchAll(re)) {
      const line = text.slice(0, m.index).split("\n").length - 1;
      if ([0, 1].some((back) => MARK.test(lines[line - back] ?? ""))) continue;
      found.push(line + 1);
    }
  return found.sort((a, b) => a - b);
}

/** Source files of the apps, not tests or fixtures. */
const inScope = (f) => /^apps\/[^/]+\/src\/.+\.(?:ts|tsx|mts|mjs|js)$/.test(f) && !/\.(?:test|fixture)\.tsx?$/.test(f);

/** The files this repository keeps as exact copies of the portal's. */
function copies() {
  const path = join(root, "copies.json");
  if (!existsSync(path)) return new Set();
  return new Set(JSON.parse(readFileSync(path, "utf8")).copies.map((c) => c.file));
}

/** Unmarked places per file: [[file, [line, …]], …]. */
function measure() {
  const copied = copies();
  const files = execFileSync("git", ["ls-files", "apps"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 26 })
    .split("\n")
    .filter((f) => inScope(f) && !copied.has(f));
  const found = [];
  for (const f of files) {
    const path = join(root, f);
    if (!existsSync(path)) continue;
    const at = places(readFileSync(path, "utf8"));
    if (at.length) found.push([f, at]);
  }
  return found;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const found = measure();
  if (found.length) {
    console.error("Swallowed errors (central logging): a .catch that drops its error, or an empty catch. Use");
    console.error("warnIgnored/debugIgnored of ignored.ts with a reason, or handle the failure; a place that is right");
    console.error("as it is gets `// swallow-ok: <why>` on its line or the one above.");
    for (const [f, at] of found) console.error(`  ${f}: line ${at.join(", ")}`);
    process.exit(1);
  }
  console.log("swallow check passed");
}
