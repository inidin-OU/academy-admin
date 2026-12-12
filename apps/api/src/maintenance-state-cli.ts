// The command line that writes the maintenance window for nginx's static maintenance page (ADR 0007).
import "./pq-tls-start.js";
import { renameSync, writeFileSync } from "node:fs";
import { loadConfig } from "./config.js";
import { createSql } from "./db.js";
import { readStaticMaintenance } from "./maintenance-state.js";

/**
 * The maintenance window for nginx's static maintenance page (the portal's ADR 0355, the console's
 * ADR 0007), run with the console's settings by academy-maintenance-state.timer every 30 seconds, apart
 * from the API (it works while the API or the web app is down):
 *   node dist/maintenance-state-cli.js <file>
 * writes what the page reads (src/maintenance-state.ts). A failing read writes nothing: the file keeps
 * the last state.
 */
const file = process.argv[2];
if (!file) {
  process.stderr.write("usage: maintenance-state-cli.js <file>\n");
  process.exit(2);
}
const config = loadConfig();
const sql = createSql(config.databaseUrl, { max: 1 });
try {
  const body = JSON.stringify(await readStaticMaintenance(sql));
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${body}\n`, { mode: 0o644 });
  renameSync(tmp, file);
} finally {
  await sql.end();
}
