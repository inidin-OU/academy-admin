#!/usr/bin/env node
// The TLS guard (ADR 0030, post-quantum stage 1): every TLS option the code builds goes
// through the repository's pq-tls helper (ownPeerTls, thirdPartyTls, postgresTls, serverTls), which sets
// TLS 1.3 and the post-quantum groups. Part of `pnpm lint`. It fails on
//
//   1. a TLS version or group set by hand (minVersion, maxVersion, ecdhCurve, secureProtocol, or the
//      process's DEFAULT_MIN_VERSION / DEFAULT_ECDH_CURVE) outside the helper;
//   2. TLS options built by hand (rejectUnauthorized without a helper call on its line or the ten
//      before), which a library hands to tls.connect as they are;
//   3. a file that opens TLS itself (tls.connect, https.request, an https Agent, a TLS or HTTPS server,
//      createSecureContext) without calling the helper.
//
// Tests are left out: they may build a server with a classic curve on purpose.
//   node scripts/tls-check.mjs            check
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const ROOTS = ["apps", "deploy", "scripts", "docker", "packages"];
const SKIP_DIRS = new Set(["node_modules", ".next", "dist", "build", "coverage", "test", "tests", "__tests__", ".git"]);
const CODE = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/;

/** The helper's own files: they are where the settings belong. */
export const isHelper = (path) => /(^|\/)pq-tls(\.d)?\.(ts|mts|mjs)$/.test(path);
/** A test or a fixture: left out. */
export const isTest = (path) =>
  /\.(test|spec)\.[cm]?[jt]sx?$|fixture|\.d\.m?ts$/.test(path) || path === "scripts/tls-check.mjs";

const BY_HAND =
  /\b(minVersion|maxVersion|ecdhCurve|secureProtocol)\s*:|\bDEFAULT_(MIN_VERSION|MAX_VERSION|ECDH_CURVE)\b/;
const BUILT = /\brejectUnauthorized\s*:/;
const OPENS =
  /\b(tls\.connect|tlsConnect|https\.request|httpsRequest|https\.get|new\s+https\.Agent|createSecureContext|tls\.createServer|https\.createServer)\s*\(/;
const HELPER = /\b(ownPeerTls|thirdPartyTls|postgresTls|serverTls)\s*\(/;

/** Problems in one file's text: "<line>: <why>". */
export function problems(text) {
  const out = [];
  // Comments don't count: a line comment or a line inside a block comment says what the code does.
  const code = text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " ")).replace(/(^|[^:])\/\/.*$/gm, "$1");
  const lines = code.split("\n");
  lines.forEach((line, i) => {
    if (BY_HAND.test(line)) out.push(`${i + 1}: a TLS version or group set by hand: use the pq-tls helper`);
    if (BUILT.test(line) && !HELPER.test(lines.slice(Math.max(0, i - 10), i + 1).join("\n")))
      out.push(`${i + 1}: TLS options built by hand: build them with the pq-tls helper`);
  });
  const opens = lines.findIndex((l) => OPENS.test(l));
  if (opens >= 0 && !HELPER.test(code))
    out.push(
      `${opens + 1}: opens TLS itself without the pq-tls helper (ownPeerTls, thirdPartyTls, postgresTls, serverTls)`,
    );
  return out;
}

function* files(dir) {
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (!SKIP_DIRS.has(name)) yield* files(path);
    } else if (CODE.test(name)) yield path;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const found = [];
  for (const top of ROOTS)
    for (const path of files(join(root, top))) {
      const rel = relative(root, path).replace(/\\/g, "/");
      if (isHelper(rel) || isTest(rel)) continue;
      for (const p of problems(readFileSync(path, "utf8"))) found.push(`${rel}:${p}`);
    }
  if (found.length) {
    console.error(`TLS check (ADR 0030): ${found.length} place(s) without the pq-tls helper\n${found.join("\n")}`);
    process.exit(1);
  }
  console.log("TLS check: every TLS option goes through the pq-tls helper");
}
