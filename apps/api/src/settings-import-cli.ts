// The command line that takes the operator's settings from the portal's settings file once.
import "./pq-tls-start.js";
import { loadConfig } from "./config.js";
import { createDb, endDb } from "./db.js";
import { sealSecret } from "./org-audit.js";
import { importRtcInto, RTC_VARIABLES } from "./live-rtc.js";
import { importPortalSettings, parseImportedVariables } from "./settings-import.js";

/**
 * The operator's settings from the portal's settings file into platform_settings, once:
 * deploy/update.sh portal-settings (install.sh --portal-settings) pipes the portal's
 * settings file in on stdin; only the imported variables' lines are read and nothing of them is
 * printed. A value saved in the console is never overwritten.
 *
 *   node --env-file=<the console's settings> dist/settings-import-cli.js < <the portal's settings>
 */
const chunks: Buffer[] = [];
for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
const config = loadConfig();
const db = createDb(config, { max: 1 });
try {
  const text = Buffer.concat(chunks).toString("utf8");
  const result = await importPortalSettings(db.core, parseImportedVariables(text), config.consoleKey ?? null);
  // The media and TURN servers into the RTC targets (ADR 0010), once, their secrets sealed with the console's key.
  const key = config.consoleKey;
  const seal = key ? (plain: string) => sealSecret(key, plain) : undefined;
  await importRtcInto(result, db.core, parseImportedVariables(text, RTC_VARIABLES), seal);
  for (const name of result.imported) console.log(`imported from the portal's settings: ${name}`);
  for (const name of result.kept) console.log(`already set in the console, left as it is: ${name}`);
  for (const { name, error } of result.failed) console.error(`!! not imported: ${name} (${error})`);
  for (const note of result.notes) console.log(`!! ${note}`);
  if (result.failed.length) process.exitCode = 1;
} catch (err) {
  console.error(
    `!! the portal's operator settings could not be imported: ${err instanceof Error ? err.message : String(err)}`,
  );
  process.exitCode = 1;
} finally {
  await endDb(db);
}
