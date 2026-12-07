// Covers “readStaticMaintenance” and the writer's wiring.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../src/config.js";
import type { Sql } from "../src/db.js";
import { readStaticMaintenance } from "../src/maintenance-state.js";
import { connect } from "./db.js";
import { shellText } from "./shell-text.js";

/**
 * The state file nginx's static maintenance page reads (the portal's ADR 0355, the console's ADR 0007):
 * the public view of the window under way or the next announced one, from platform.maintenance_windows.
 */
const config = loadConfig();
let sql: Sql;
let end: () => Promise<void>;
const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const repo = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), "utf8").replace(/\r\n/g, "\n");

async function clear() {
  await sql`update platform.maintenance_windows set ended_at = now(), ended_by = 'test' where ended_at is null and cancelled_at is null and locked_at is not null`;
  await sql`update platform.maintenance_windows set cancelled_at = now(), cancelled_by = 'test' where ended_at is null and cancelled_at is null`;
}

async function plan(w: {
  starts: number;
  ends: number;
  announced?: boolean;
  locked?: number;
  testing?: number;
  note?: Record<string, unknown>;
}) {
  await sql`
    insert into platform.maintenance_windows (starts_at, planned_end_at, reason, created_by, announced_at, announced_by, locked_at, locked_by, testing_since, test_accounts, public_note)
    values (${at(w.starts)}, ${at(w.ends)}, 'a reason nobody outside may read', 'test@example.test',
      ${w.announced ? at(-1000) : null}, ${w.announced ? "test" : null},
      ${w.locked === undefined ? null : at(w.locked)}, ${w.locked === undefined ? null : "test"},
      ${w.testing === undefined ? null : at(w.testing)}, '{}'::uuid[], ${sql.json((w.note ?? {}) as never)})`;
}

beforeAll(async () => {
  ({ sql, end } = connect(config));
  await clear();
});
beforeEach(clear);
afterAll(async () => {
  await clear();
  await end();
});

describe("readStaticMaintenance", () => {
  it("says none without a window, and a window that isn't announced is none too", async () => {
    expect(await readStaticMaintenance(sql)).toMatchObject({ phase: "none", window: null });
    await plan({ starts: 600, ends: 700 });
    expect((await readStaticMaintenance(sql)).phase).toBe("none");
  });

  it("announces a window, warns in its last hour, and keeps only the public note", async () => {
    await plan({
      starts: 600,
      ends: 700,
      announced: true,
      note: { en: "Database upgrade", de: " ", xx1: "no", fr: 5 },
    });
    const far = await readStaticMaintenance(sql);
    expect(far.phase).toBe("announced");
    expect(far.window?.note).toEqual({ en: "Database upgrade" });
    expect(far.window?.lockedSince).toBeNull();
    await clear();
    await plan({ starts: 30, ends: 90, announced: true });
    expect((await readStaticMaintenance(sql)).phase).toBe("warning");
  });

  it("is locked from the lock on, testing once testing began, and says when it runs past its end", async () => {
    await plan({ starts: -120, ends: 120, announced: true, locked: -90 });
    const locked = await readStaticMaintenance(sql);
    expect(locked).toMatchObject({ phase: "locked", window: { overrun: false } });
    expect(locked.window?.lockedSince).not.toBeNull();
    await clear();
    await plan({ starts: -120, ends: 120, announced: true, locked: -90, testing: -10 });
    expect((await readStaticMaintenance(sql)).phase).toBe("testing");
    await clear();
    await plan({ starts: -300, ends: -60, announced: true, locked: -240 });
    expect(await readStaticMaintenance(sql)).toMatchObject({ phase: "locked", window: { overrun: true } });
  });

  it("holds nothing of the window but its times and the public note: no id, reason or names", async () => {
    await plan({ starts: -120, ends: 120, announced: true, locked: -90, note: { en: "Upgrade" } });
    const out = await readStaticMaintenance(sql, new Date());
    expect(Object.keys(out).sort()).toEqual(["generatedAt", "phase", "window"]);
    expect(Object.keys(out.window ?? {}).sort()).toEqual([
      "lockedSince",
      "note",
      "overrun",
      "plannedEndAt",
      "startsAt",
    ]);
    expect(JSON.stringify(out)).not.toMatch(/nobody outside|test@example|testAccounts|"id"/);
  });
});

describe("the writer's wiring", () => {
  it("is built, run by a timer apart from the API, and writes where nginx serves the page from", () => {
    expect(repo("apps/api/tsup.config.ts")).toContain('"src/maintenance-state-cli.ts"');
    expect(repo("deploy/maintenance/state.sh")).toContain(
      "maintenance-state-cli.js /var/www/academy-maintenance/academy-maintenance.json",
    );
    expect(repo("deploy/maintenance/academy-maintenance-state.service")).toContain(
      "ExecStart=/usr/local/sbin/academy-maintenance-state",
    );
    expect(repo("deploy/maintenance/academy-maintenance-state.timer")).toContain("OnUnitActiveSec=30s");
    expect(repo("deploy/maintenance/nginx.conf")).toMatch(
      /location = \/academy-maintenance\.json \{\s*root \/var\/www\/academy-maintenance;/,
    );
    const update = shellText("deploy/update.sh");
    expect(update).toContain("maintenance_state() {");
    expect(update.split("maintenance_state ||").length - 1).toBe(2);
  });
});
