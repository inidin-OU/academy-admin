// The command line that migrates the console's schemas, grants its core role and checks the sealed values.
import "./pq-tls-start.js";
import { loadConfig } from "./config.js";
import { checkSealed, describeCheck } from "./console-keys.js";
import { coreRoleOf, createDb, endDb, migrate, platformGrants, portalState } from "./db.js";

const config = loadConfig();
if (config.singleRole)
  console.warn(
    "!! CORE_DATABASE_URL is missing: the portal's tables are read with the console's own role until the next deploy sets it",
  );
const db = createDb(config, { max: 1 });
try {
  const portal = await portalState(db.core, config.coreSchemaMin);
  if (portal === "old") {
    console.error(`the portal's core schema lacks ${config.coreSchemaMin}: update the portal first`);
    process.exitCode = 1;
  } else {
    if (portal === "missing")
      console.log("no portal in this database yet: the console is installed alone (the portal comes after it)");
    const applied = await migrate(db.admin, (m) => console.log(m));
    await platformGrants(db.admin, coreRoleOf(config));
    console.log(applied.length ? `applied ${applied.length} migration(s)` : "the console's schemas are up to date");
    // A dry run (it writes nothing): do the sealed values open with the console's key?
    if (config.consoleKey)
      await checkSealed(db.core, config.consoleKey).then(
        (r) => console.log(describeCheck(r)),
        (err: unknown) =>
          console.warn(`sealed columns: not checked (${err instanceof Error ? err.message : String(err)})`),
      );
  }
} finally {
  await endDb(db);
}
