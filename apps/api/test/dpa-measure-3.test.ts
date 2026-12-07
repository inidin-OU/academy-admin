/**
 * Annex 2 no. 3 of the data processing agreement said more than is done for the production system (a
 * standby region tested in every build, a copy of the database before every change of its structure).
 * The console's migration 0029 says what is done, only where the text is still the portal's 0418 one,
 * and gives the agreement a new revision with what it changes, so organisations are told 30 days ahead.
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSql, type Sql } from "../src/db.js";

const FILE = fileURLToPath(new URL("../migrations/0029_dpa_measure_3_as_done.sql", import.meta.url));
const OLD =
  "Backups of the production system by a backup service of a sub-processor, hosted in the EU (Annex 3): daily backups kept for 30 days, weekly for 3 months and monthly for up to 12 months; no backup is kept longer than 12 months. In addition, a copy of the database is taken before every change of its structure, and the switch to a standby region is tested automatically in every build.";
let sql: Sql;
let text: string;

beforeAll(async () => {
  sql = createSql(process.env.TEST_SUPERUSER_URL!);
  text = await readFile(FILE, "utf8");
});
afterAll(async () => {
  await sql.end();
});

type Row = { measures: Record<string, string> | null; revision: string | null; changes: Record<string, string> | null };

/** Sets the operator's row, runs the migration (twice where asked) and rolls everything back. */
async function after(
  start: { measures: Record<string, string> | null; revision: string | null },
  runs = 1,
): Promise<Row> {
  let result!: Row;
  await sql
    .begin(async (tx) => {
      await tx`insert into platform_operator (id) values (true) on conflict (id) do nothing`;
      await tx`update platform_operator set dpa_measures = ${start.measures ? tx.json(start.measures) : null},
        dpa_revision = ${start.revision}, dpa_revision_changes = null where id`;
      for (let i = 0; i < runs; i++) await tx.unsafe(text);
      const [row] = await tx<Row[]>`
        select dpa_measures as measures, dpa_revision as revision, dpa_revision_changes as changes from platform_operator where id`;
      result = row!;
      throw new Error("rollback");
    })
    .catch((err: unknown) => {
      if (!(err instanceof Error) || err.message !== "rollback") throw err;
    });
  return result;
}

describe("migration 0029 (Annex 2 no. 3 says what is done)", () => {
  it("is an expand migration that deletes and drops nothing", () => {
    expect(text.split("\n")[0]).toMatch(/^-- deploy: expand/);
    expect(text).not.toMatch(/\b(delete|drop|truncate)\b/i);
  });

  it("replaces the old text, keeps the backup periods, and adds a revision with what changes", async () => {
    const row = await after({ measures: { "3": OLD, "1": "Encryption." }, revision: "1" }, 2);
    const now = row.measures!["3"]!;
    expect(now).not.toMatch(/standby|every change of its structure/);
    expect(now).toContain("daily backups kept for 30 days, weekly for 3 months and monthly for up to 12 months");
    expect(now).toContain("Every month the newest backup is restored into a separate database");
    expect(now).toContain("Before an update that deletes data, the tables concerned are copied first.");
    expect(row.measures!["1"]).toBe("Encryption.");
    // Run twice: one new revision, not two.
    expect(row.revision).toBe("2");
    expect(Object.keys(row.changes!)).toEqual(["2"]);
    expect(row.changes!["2"]).toContain("standby region tested in every build");
  });

  it("starts the revisions at 1, and suffixes one the console named", async () => {
    expect((await after({ measures: { "3": OLD }, revision: null })).revision).toBe("1");
    expect((await after({ measures: { "3": OLD }, revision: "2026-spring" })).revision).toBe("2026-spring-r3");
  });

  it("leaves a text the console changed, or none, alone, without a new revision", async () => {
    for (const measures of [{ "3": "Our own wording." }, null]) {
      const row = await after({ measures, revision: "4" });
      expect(row.measures).toEqual(measures);
      expect(row.revision).toBe("4");
      expect(row.changes).toBeNull();
    }
  });
});
