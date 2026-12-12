// The command line for the console's key: check, rekey and back of the sealed values (the portal's ADR 0442).
import "./pq-tls-start.js";
import { readFileSync } from "node:fs";
import { loadConfig } from "./config.js";
import { checkSealed, describeCheck, describeRekey, rekeyConsoleSecrets } from "./console-keys.js";
import { createDb, endDb } from "./db.js";

/*
 * node dist/console-keys-cli.js check | rekey | back [--master-key-file <file>] (the portal's ADR 0442, ADR 0464)
 *
 *   check   writes nothing: counts per sealed column what opens with the console's key, what is sealed with
 *           another key and what carries its prefix but doesn't open. Exit 1 when a value doesn't open.
 *   rekey   moves the values sealed with the portal's master key to the console's key (an old server's data,
 *           moved here); `back` moves them back, for a rollback to a release that doesn't know the console's key.
 *           The console never holds the master key: the file (base64, 32 bytes) is read for this run only.
 *
 * No key is removed or changed by any of them.
 */
const [command, flag, file] = process.argv.slice(2);
if (!["check", "rekey", "back"].includes(command ?? "")) {
  console.error("usage: console-keys-cli.js check | rekey|back --master-key-file <file>");
  process.exit(2);
}
const config = loadConfig();
if (!config.consoleKey) {
  console.error("!! CONSOLE_KMS_KEY is not set: the console has no key to check or move values to");
  process.exit(2);
}
const db = createDb(config, { max: 1 });
let code = 0;
try {
  if (command === "check") {
    const report = await checkSealed(db.core, config.consoleKey);
    console.log(describeCheck(report));
    if (report.missing.length) console.log(`not there (yet): ${report.missing.join(", ")}`);
    if (Object.values(report.columns).some((c) => c.broken)) code = 1;
  } else {
    if (flag !== "--master-key-file" || !file) {
      console.error(`${command} needs the portal's master key for this run: --master-key-file <file>`);
      process.exit(2);
    }
    const masterKey = Buffer.from(readFileSync(file, "utf8").trim(), "base64");
    if (masterKey.length !== 32) throw new Error(`${file} is not base64 of 32 bytes`);
    console.log(
      describeRekey(
        command as "rekey" | "back",
        await rekeyConsoleSecrets(db.core, { masterKey, consoleKey: config.consoleKey }, command as "rekey" | "back"),
      ),
    );
  }
} catch (err) {
  console.error(`!! ${err instanceof Error ? err.message : String(err)}`);
  code = 1;
} finally {
  await endDb(db);
}
process.exit(code);
