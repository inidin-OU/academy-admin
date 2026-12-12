// The command line that takes the portal's mail settings into the console's mail_settings once (ADR 0002).
import "./pq-tls-start.js";
import { loadConfig } from "./config.js";
import { createDb, endDb } from "./db.js";
import { importPortalMail, parsePortalEnv } from "./mail.js";

/**
 * The portal's mail settings from its settings file into the console's mail_settings, once, while
 * nothing is saved there (the console's ADR 0002): deploy/update.sh portal-settings and
 * install.sh --db-setup pipe the portal's settings file in on stdin (only its mail lines are read):
 *
 *   node --env-file=<the console's settings> dist/mail-import-cli.js < <the portal's settings>
 *
 * Its secrets are sealed with the mail key (MAIL_SETTINGS_KEY) at once; nothing of them is printed.
 */
const chunks: Buffer[] = [];
for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
const config = loadConfig();
const db = createDb(config, { max: 1 });
try {
  const result = await importPortalMail(
    db.core,
    config.mailKey,
    parsePortalEnv(Buffer.concat(chunks).toString("utf8")),
  );
  console.log(
    {
      imported:
        "the portal's mail settings are in the console now (Mail); the portal reads its SMTP_URL and M365_* no more",
      kept: "the console has mail settings already: nothing imported",
      nothing: "the portal's settings name no way to send mail: nothing imported",
      no_table: "the console's migrations haven't run yet: nothing imported",
    }[result],
  );
} catch (err) {
  console.error(
    `!! the portal's mail settings could not be imported: ${err instanceof Error ? err.message : String(err)}`,
  );
  process.exitCode = 1;
} finally {
  await endDb(db);
}
