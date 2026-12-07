// Open console, portal-reader and test-owner connections for the administration API suites.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createDb, createSql, endDb, type Db, type Sql } from "../src/db.js";

/**
 * The console's two connections as on a server (DATABASE_URL: academy_admin, CORE_DATABASE_URL:
 * academy_admin_core; vitest.config.ts), for the app; and the tests' own connection as the database's
 * superuser, which owns the core schema here as the portal's role does on a server: for seeding and
 * checking rows in both schemas, and for the stand-in of the portal's worker.
 */
export function connect(config: { databaseUrl: string; coreDatabaseUrl: string }): {
  db: Db;
  sql: Sql;
  end: () => Promise<void>;
} {
  const db = createDb(config);
  const sql = createSql(process.env.TEST_SUPERUSER_URL!);
  return {
    db,
    sql,
    end: async () => {
      await endDb(db);
      await sql.end();
    },
  };
}

/**
 * deploy/database-role.sql once more, as a deploy runs it: after a test lays tables of a newer portal
 * over the core schema, the core role gets what the console's code uses of them (and nothing else),
 * as it would on a server where the portal was deployed first.
 */
export async function regrant(sql: Sql): Promise<void> {
  const superuser = new URL(process.env.TEST_SUPERUSER_URL!);
  const role = new URL(process.env.DATABASE_URL!);
  const core = new URL(process.env.CORE_DATABASE_URL!);
  const text = (await readFile(fileURLToPath(new URL("../../../deploy/database-role.sql", import.meta.url)), "utf8"))
    .replaceAll("{{role}}", decodeURIComponent(role.username))
    .replaceAll("{{password}}", decodeURIComponent(role.password))
    .replaceAll("{{core_role}}", decodeURIComponent(core.username))
    .replaceAll("{{core_password}}", decodeURIComponent(core.password))
    .replaceAll("{{database}}", superuser.pathname.slice(1))
    .replaceAll("{{owner}}", decodeURIComponent(superuser.username));
  await sql.unsafe(text);
}
