// The command line that reports what this console's release installed on this server (ADR 0012).
import "./pq-tls-start.js";
import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.js";
import { createSql } from "./db.js";
import { nodeComponent, npmPackages } from "./inventory.js";

/**
 * What this console's release has installed on this server (ADR 0012), run by deploy/update.sh after a
 * successful update, from the release:
 *   node dist/inventory-cli.js
 * The release's production npm packages and the Node that runs it replace this server's row of the console
 * in platform.server_inventory. A failure fails nothing but this report.
 */
const release = fileURLToPath(new URL("../../../", import.meta.url));
let commit: string | null = null;
try {
  commit = readFileSync(`${release}.commit`, "utf8").trim() || null;
} catch {
  // A release without its .commit (a run from a checkout): the row has no commit.
}
const items = [nodeComponent(), ...npmPackages(release)];
const config = loadConfig();
const sql = createSql(config.databaseUrl, { max: 1, caFile: config.databaseCaFile });
try {
  const [row] = await sql<{ n: number }[]>`
    select platform.inventory_report('admin', ${hostname()}, ${commit}, ${JSON.stringify(items)}::text::jsonb) as n`;
  process.stdout.write(`installed here: ${row?.n ?? 0} packages and components of the console\n`);
} finally {
  await sql.end();
}
