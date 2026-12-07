/**
 * The days an organisation has to decide a notice (the portal's ADR 0332) used to be written by the
 * portal at every start. The console's migration 0020 seeds them now, and only where the key is
 * missing: what the portal wrote before, or what the team changed, stays.
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSql, type Sql } from "../src/db.js";

const FILE = fileURLToPath(new URL("../migrations/0020_notice_deadline_seed.sql", import.meta.url));
let sql: Sql;
let text: string;

beforeAll(async () => {
  sql = createSql(process.env.TEST_SUPERUSER_URL!);
  text = await readFile(FILE, "utf8");
});
afterAll(async () => {
  await sql.end();
});

/** Runs the migration's SQL on the database as it is, inside a transaction that is rolled back. */
async function inTransaction<T>(fn: (run: () => Promise<unknown>, tx: Sql) => Promise<T>): Promise<T> {
  let result!: T;
  await sql
    .begin(async (tx) => {
      result = await fn(() => tx.unsafe(text), tx as unknown as Sql);
      throw new Error("rollback");
    })
    .catch((err: unknown) => {
      if (!(err instanceof Error) || err.message !== "rollback") throw err;
    });
  return result;
}

describe("migration 0020 (the notice deadline's start value)", () => {
  it("is an expand migration that seeds without ever overwriting", () => {
    expect(text.split("\n")[0]).toMatch(/^-- deploy: expand/);
    expect(text).toMatch(/on conflict \(key\) do nothing/);
    expect(text).not.toMatch(/\b(delete|drop|truncate)\b/i);
    expect(text).not.toMatch(/do update/i);
  });

  it("seeds 7 where the key is missing", async () => {
    const value = await inTransaction(async (run, tx) => {
      await tx`delete from platform_settings where key = 'contentNoticeOrganisationDays'`;
      await run();
      const [row] = await tx<
        { value: unknown }[]
      >`select value from platform_settings where key = 'contentNoticeOrganisationDays'`;
      return row?.value;
    });
    expect(value).toBe(7);
  });

  it("leaves a value that is there alone, also run again", async () => {
    const value = await inTransaction(async (run, tx) => {
      await tx`delete from platform_settings where key = 'contentNoticeOrganisationDays'`;
      await tx`insert into platform_settings (key, value) values ('contentNoticeOrganisationDays', '12'::jsonb)`;
      await run();
      await run();
      const [row] = await tx<
        { value: unknown }[]
      >`select value from platform_settings where key = 'contentNoticeOrganisationDays'`;
      return row?.value;
    });
    expect(value).toBe(12);
  });
});
