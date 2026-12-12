// The update's check of the console's database settings against the TLS policy (portal ADR 0615).
/**
 * `node dist/db-tls-cli.js <settings file>`: deploy/update.sh runs it after the build, before anything changes.
 * Sets a database URL beside the server's CA to sslmode=verify-full; names any other that the new API would
 * refuse at start (db-tls-policy.ts), with exit code 1.
 */
import "./pq-tls-start.js";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fixDatabaseTls } from "./db-tls-policy.js";

const file = process.argv[2];
if (!file) {
  console.error("usage: db-tls-cli.js <the console's settings file>");
  process.exit(2);
}
const before = readFileSync(file, "utf8");
const result = fixDatabaseTls(before, existsSync);
if (result.problem) {
  console.error(`!! ${result.problem}`);
  process.exit(1);
}
if (result.text !== before) writeFileSync(file, result.text);
for (const line of result.changed) console.log(line);
