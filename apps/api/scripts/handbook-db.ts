/**
 * The database for the handbook's pictures (apps/web/scripts/handbook-screenshots.mjs): made like the
 * tests' (test/global-setup.ts: the portal's core schema, the console's roles and migrations), then
 * filled with the made-up data of scripts/handbook-seed/*.sql, in name order, as the database's owner.
 *
 *   TEST_DATABASE_URL=postgres://academy:academy@localhost:5432/console_handbook npx tsx scripts/handbook-db.ts
 *
 * It drops and makes that database anew. Then run the API with
 * DATABASE_URL=postgres://academy_admin_test:academy-admin-test@localhost:5432/console_handbook and
 * CORE_DATABASE_URL=postgres://academy_admin_core_test:academy-admin-core-test@localhost:5432/console_handbook.
 */
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import setup from "../test/global-setup.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/console_handbook\w*$/.test(url))
  throw new Error("TEST_DATABASE_URL must name a database console_handbook…: this script drops it first");
// The console's two roles, as the tests name them, on this database.
const name = new URL(url).pathname.slice(1);
process.env.DATABASE_URL = `postgres://academy_admin_test:academy-admin-test@localhost:5432/${name}`;
process.env.CORE_DATABASE_URL = `postgres://academy_admin_core_test:academy-admin-core-test@localhost:5432/${name}`;
await setup();

const dir = fileURLToPath(new URL("./handbook-seed/", import.meta.url));
const db = postgres(url, { max: 1, onnotice: () => {} });
try {
  for (const file of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = await readFile(`${dir}${file}`, "utf8");
    try {
      await db.begin(async (tx) => {
        await tx.unsafe("set local search_path = public, platform, admin");
        await tx.unsafe(sql);
      });
      console.log(`seeded ${file}`);
    } catch (e) {
      // One area's mistake leaves the others' data: its pictures show an empty page, which the run reports.
      console.error(`!! ${file}: ${(e as Error).message}`);
      process.exitCode = 1;
    }
  }
} finally {
  await db.end();
}
