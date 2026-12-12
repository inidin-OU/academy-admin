// The maintenance backup and restore of the platform (deploy/maintenance.sh, the console's ADR 0005):
// every schema of the database goes into its own dump with the role that owns it, a restore puts them
// back, and a schema nobody listed fails the test. Run in bash against real databases made from the
// test database (the portal's core schema, the console's `admin` and `platform`); the portal's role is
// a role of its own that owns `public` only, as on a server, and the file-key CLI of the portal is a
// stand-in that XORs.
// The set-up (script, stand-ins, databases, helpers) is in maintenance-backup-setup.ts; this file holds the cases.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import {
  BACKED,
  bash,
  bin,
  calls,
  connect,
  consoleUrl,
  counts,
  dir,
  EXCLUDED,
  makeDatabase,
  portalPassword,
  portalRole,
  portalUrl,
  posix,
  run,
  SCHEMAS_OF_THE_DATABASE,
  setUpServer,
  STAND_INS,
  suffix,
  superUrl,
  superuser,
  uncovered,
  unixPath,
  useMaintenanceBackupApp,
} from "./maintenance-backup-setup.js";

useMaintenanceBackupApp();
/** The locked maintenance window the backup and restore run in (set by the first describe's beforeAll). */
let window = "";

describe("every schema is in the backup, or named as left out", () => {
  it("covers each schema of the database", async () => {
    const db = connect(process.env.TEST_SUPERUSER_URL!);
    try {
      const schemas = (await db.unsafe(SCHEMAS_OF_THE_DATABASE)).map((r) => r.nspname as string);
      expect(schemas).toEqual(expect.arrayContaining(["public", "admin", "platform"]));
      expect(uncovered(schemas, BACKED, EXCLUDED)).toEqual([]);
    } finally {
      await db.end();
    }
  });

  it("notices a schema that was left out", () => {
    expect(uncovered(["public", "platform", "admin", "site", "forgotten"], BACKED, EXCLUDED)).toEqual(["forgotten"]);
    expect(uncovered(["public", "admin", "platform", "tickets"], "public admin", "")).toEqual(["platform", "tickets"]);
  });

  it("leaves out the website's schema on purpose, and nothing else", () => {
    expect(BACKED.split(" ").sort()).toEqual(["admin", "platform", "public"]);
    expect(EXCLUDED).toBe("site");
  });
});

describe("a backup of a database with data in every schema, put back", () => {
  const src = `mbk_src_${suffix}`;
  const ghost = `mbk_ghost_${suffix}`;
  let root = "";
  let backupId = "";
  let backupDir = "";
  let before: Record<string, number> = {};

  beforeAll(async () => {
    await makeDatabase(src);
    root = setUpServer("server", src);
    const admin = connect(consoleUrl(src));
    const portal = connect(portalUrl(src));
    try {
      // The operator's side: settings, a probe table, a link to the console's team, a locked window.
      await admin.unsafe(`
        insert into admin.staff (email, name, roles) values ('mbk@example.test', 'Backup test', '{admin}');
        insert into admin.audit (action, detail) values ('test_a', '{}'), ('test_b', '{}'), ('test_c', '{}');
        insert into platform.platform_settings (key, value) values ('mbk-a', '{"n":1}'), ('mbk-b', '{"n":2}');
        create table platform.mbk_probe (id int primary key, note text);
        insert into platform.mbk_probe select g, 'row ' || g from generate_series(1, 5) g;
        create table platform.mbk_link (staff_id uuid references admin.staff (id), n int);
        insert into platform.mbk_link select id, 1 from admin.staff where email = 'mbk@example.test';
        grant select on platform.mbk_probe to academy_platform_reader;
        insert into platform.maintenance_windows (starts_at, planned_end_at, reason, created_by, locked_at, locked_by)
          values (now() - interval '1 hour', now() + interval '1 hour', 'backup test', 'test@example.test', now() - interval '30 minutes', 'test')`);
      // The portal's side: its own table and a view over a table of the console's, as its ops_ views are.
      await portal.unsafe(`
        create table public.mbk_probe (id int primary key, note text);
        insert into public.mbk_probe select g, 'row ' || g from generate_series(1, 7) g;
        create view public.ops_mbk_probe as select count(*)::int as n from platform.mbk_probe`);
      const rows = await admin`select id from platform.maintenance_windows where reason = 'backup test'`;
      window = rows[0]!.id as string;
    } finally {
      await admin.end();
      await portal.end();
    }
  }, 120_000);

  it("is taken with each schema's own role, which can't read the other's", async () => {
    const db = connect(portalUrl(src));
    try {
      // The reason for the design: no one role reads all three.
      const own = await db.unsafe("select count(*)::int as n from public.mbk_probe");
      expect(own[0]!.n).toBe(7);
      await expect(db.unsafe("select count(*) from platform.mbk_probe")).resolves.toBeDefined(); // the reader role's grant
      await expect(db.unsafe("select count(*) from admin.staff")).rejects.toMatchObject({ code: "42501" });
    } finally {
      await db.end();
    }
    const admin = connect(consoleUrl(src));
    try {
      await expect(admin.unsafe("select count(*) from public.mbk_probe")).rejects.toMatchObject({ code: "42501" });
    } finally {
      await admin.end();
    }
  });

  it("refuses a window that isn't locked", async () => {
    const r = run(root, ["backup", "00000000-0000-4000-8000-000000000000"]);
    expect(r.code).not.toBe(0);
    expect(r.out).toMatch(/isn't locked/);
    expect(existsSync(join(dir, "backups")) ? readdirSync(join(dir, "backups")) : []).toEqual([]);
    // The script starts bash and psql like its neighbours: their time, not the default 15 s under load.
  }, 60_000);

  it("keeps public, platform and admin in dumps of their own, sealed, with their checksums", async () => {
    const r = run(root, ["backup", window]);
    expect(r.out).toMatch(/Backup [0-9a-f-]+ done/);
    expect(r.code).toBe(0);
    const [stamp] = readdirSync(join(dir, "backups"));
    backupDir = join(dir, "backups", stamp!);
    for (const f of ["database.dump", "platform.dump", "admin.dump"]) {
      expect(existsSync(join(backupDir, f))).toBe(true);
      expect(readFileSync(join(backupDir, f)).subarray(0, 4).toString()).toBe("AEF1");
      expect(existsSync(join(backupDir, `${f}.plain`))).toBe(false);
    }
    const env = readFileSync(join(backupDir, "backup.env"), "utf8");
    expect(env).toMatch(/^schemas=public platform admin$/m);
    for (const s of ["public", "platform", "admin"])
      expect(env).toMatch(new RegExp(`^checksum_${s}=[0-9a-f]{64}$`, "m"));
    const admin = connect(consoleUrl(src));
    try {
      const rows =
        await admin`select id, status, location, checksum, size_bytes from platform.maintenance_backups where window_id = ${window}`;
      expect(rows).toHaveLength(1);
      expect(rows[0]!.status).toBe("done");
      expect(rows[0]!.location).toBe(posix(backupDir));
      expect(rows[0]!.checksum).toBe(/^checksum_public=(.*)$/m.exec(env)![1]);
      backupId = rows[0]!.id as string;
    } finally {
      await admin.end();
    }
    before = await counts(superUrl(src), ["public", "platform", "admin"]);
    // Data in every schema was in the backup: the probes and the rows in each.
    expect(before["public.mbk_probe"]).toBe(7);
    expect(before["platform.mbk_probe"]).toBe(5);
    expect(before["platform.mbk_link"]).toBe(1);
    expect(before["admin.staff"]).toBeGreaterThan(0);
    expect(before["admin.audit"]).toBeGreaterThan(2);
  }, 120_000);

  it("puts platform and public back as they were, and leaves the console's own tables alone", async () => {
    const admin = connect(consoleUrl(src));
    const portal = connect(portalUrl(src));
    try {
      // After the backup: rows gone, rows new, a table made, one dropped, the console's log grown.
      await portal.unsafe(
        `delete from public.mbk_probe where id > 2; insert into public.mbk_probe values (100, 'new'); create table public.mbk_later (x int)`,
      );
      await admin.unsafe(`
        delete from platform.mbk_probe where id > 1; drop table platform.mbk_link; create table platform.mbk_later (x int);
        insert into platform.platform_settings (key, value) values ('mbk-later', '{}');
        insert into admin.audit (action, detail) values ('after_backup', '{}')`);
    } finally {
      await admin.end();
      await portal.end();
    }
    const changed = await counts(superUrl(src), ["public", "platform", "admin"]);
    expect(changed["public.mbk_probe"]).toBe(3);
    const r = run(root, ["restore", backupId]);
    expect(r.out).toMatch(/Restored backup/);
    expect(r.code).toBe(0);
    const after = await counts(superUrl(src), ["public", "platform", "admin"]);
    // Platform and public as at the backup, admin as the console left it.
    const expected = Object.fromEntries(
      Object.entries(before).map(([table, n]) => [table, table.startsWith("admin.") ? changed[table] : n]),
    );
    expect(Object.fromEntries(Object.keys(before).map((table) => [table, after[table]]))).toEqual(expected);
    // What the backup didn't know is gone; what it knew has its links, views and rights.
    expect(after["public.mbk_later"]).toBeUndefined();
    expect(after["platform.mbk_later"]).toBeUndefined();
    expect(after["admin.audit"]).toBe(before["admin.audit"]! + 1);
    const check = connect(portalUrl(src));
    try {
      expect((await check.unsafe("select n from public.ops_mbk_probe"))[0]!.n).toBe(5);
      expect((await check.unsafe("select count(*)::int as n from platform.support_team"))[0]!.n).toBeGreaterThanOrEqual(
        0,
      );
    } finally {
      await check.end();
    }
    const row = connect(consoleUrl(src));
    try {
      const [b] =
        await row`select status, restore_status, checksum from platform.maintenance_backups where id = ${backupId}`;
      expect(b).toMatchObject({ status: "done", restore_status: "done" });
      // The copy of what it replaced stays beside the backup, sealed, and nothing opened is left.
      const copies = readdirSync(backupDir).filter((f) => f.startsWith("before-restore-"));
      expect(copies).toHaveLength(1);
      expect(readdirSync(join(backupDir, copies[0]!)).sort()).toEqual(["database.dump", "platform.dump"]);
      expect(readdirSync(backupDir).filter((f) => f.endsWith(".plain"))).toEqual([]);
    } finally {
      await row.end();
    }
    expect(readFileSync(calls, "utf8")).toMatch(/systemctl stop test-portal\.service/);
    expect(readFileSync(calls, "utf8")).toMatch(/systemctl start test-portal\.service/);
  }, 400_000);

  it("puts the console's own tables back too, with --with-admin", async () => {
    const r = run(root, ["restore", backupId, "--with-admin"]);
    expect(r.out).toMatch(/schema admin as at the backup/);
    expect(r.code).toBe(0);
    const after = await counts(superUrl(src), ["public", "platform", "admin"]);
    for (const [table, n] of Object.entries(before)) expect(after[table], table).toBe(n);
    // The team's foreign key and the view over it came back with platform.
    const db = connect(consoleUrl(src));
    try {
      await expect(db.unsafe(`insert into platform.mbk_link values (gen_random_uuid(), 1)`)).rejects.toMatchObject({
        code: "23503",
      });
    } finally {
      await db.end();
    }
  }, 400_000);

  it("refuses a restore once the window is no longer locked", async () => {
    const admin = connect(consoleUrl(src));
    try {
      await admin`update platform.maintenance_windows set ended_at = now(), ended_by = 'test' where id = ${window}`;
      const r = run(root, ["restore", backupId]);
      expect(r.code).not.toBe(0);
      expect(r.out).toMatch(/isn't locked any more/);
      await admin`update platform.maintenance_windows set ended_at = null, ended_by = null where id = ${window}`;
    } finally {
      await admin.end();
    }
  }, 60_000);

  it("refuses a dump that doesn't match its checksum", () => {
    const env = readFileSync(join(backupDir, "backup.env"), "utf8");
    writeFileSync(
      join(backupDir, "backup.env"),
      env.replace(/^checksum_platform=.*$/m, `checksum_platform=${"0".repeat(64)}`),
    );
    const r = run(root, ["restore", backupId]);
    expect(r.code).not.toBe(0);
    expect(r.out).toMatch(/platform\.dump of backup .* doesn't match its checksum/);
    writeFileSync(join(backupDir, "backup.env"), env);
  }, 60_000);

  it("goes back to what it was when a later schema can't be restored: nothing is lost", async () => {
    // A dump of public that can't be put back here: its view reads a table platform doesn't have.
    await makeDatabase(ghost);
    const gp = connect(portalUrl(ghost));
    const ga = connect(consoleUrl(ghost));
    try {
      await ga.unsafe(
        `create table platform.mbk_ghost (x int); grant select on platform.mbk_ghost to academy_platform_reader`,
      );
      await gp.unsafe(`create view public.mbk_broken as select count(*) as n from platform.mbk_ghost`);
    } finally {
      await ga.end();
      await gp.end();
    }
    const inBash = (command: string) =>
      spawnSync(bash, ["-c", STAND_INS, "maintenance-test", unixPath(bin), "bash", "-c", command], {
        env: {
          ...process.env,
          MSYS_NO_PATHCONV: "1",
          MSYS2_ARG_CONV_EXCL: "*",
        },
        maxBuffer: 1 << 28,
      });
    const containers = inBash("docker ps --format '{{.Names}}|{{.Image}}|{{.Ports}}'").stdout.toString().split("\n");
    const port = superuser.port || "5432";
    const hit =
      containers.find(
        (l) => /postgres|pgvector/.test(l.split("|")[1] ?? "") && (l.split("|")[2] ?? "").includes(`:${port}->`),
      ) ?? containers.find((l) => /postgres|pgvector/.test(l.split("|")[1] ?? ""));
    const bad = inBash(
      `docker exec -i -e PGPASSWORD='${portalPassword}' ${hit!.split("|")[0]!} pg_dump -Fc -n public -U ${portalRole} -d ${ghost}`,
    );
    expect(bad.status).toBe(0);

    // The newest backup, opened, its public dump replaced by that one (sealed, with its checksum).
    const sealed = (name: string, data: Buffer) =>
      writeFileSync(
        join(backupDir, name),
        Buffer.concat([Buffer.from("AEF1"), Buffer.from(Uint8Array.from(data, (v) => v ^ 0x5a))]),
      );
    const original = readFileSync(join(backupDir, "database.dump"));
    const env = readFileSync(join(backupDir, "backup.env"), "utf8");
    const { createHash } = await import("node:crypto");
    sealed("database.dump", bad.stdout);
    writeFileSync(
      join(backupDir, "backup.env"),
      env.replace(/^checksum_public=.*$/m, `checksum_public=${createHash("sha256").update(bad.stdout).digest("hex")}`),
    );
    const standing = await counts(superUrl(src), ["public", "platform", "admin"]);
    const r = run(root, ["restore", backupId]);
    expect(r.code).not.toBe(0);
    expect(r.out).toMatch(/restoring the schema public failed; everything is as it was before the restore/);
    // Platform had been put back first, then taken back from the copy: all three are as they were before the run.
    const after = await counts(superUrl(src), ["public", "platform", "admin"]);
    expect(after).toEqual(standing);
    const check = connect(portalUrl(src));
    try {
      expect((await check.unsafe("select n from public.ops_mbk_probe"))[0]!.n).toBe(5);
    } finally {
      await check.end();
    }
    const row = connect(consoleUrl(src));
    try {
      const [b] =
        await row`select restore_status, restore_error from platform.maintenance_backups where id = ${backupId}`;
      expect(b).toMatchObject({ restore_status: "failed" });
    } finally {
      await row.end();
    }
    // Put the backup back as it was.
    writeFileSync(join(backupDir, "database.dump"), original);
    writeFileSync(join(backupDir, "backup.env"), env);
  }, 400_000);
});

describe("a console installed alone", () => {
  it("backs up and restores its own schemas without a portal", async () => {
    const solo = `mbk_solo_${suffix}`;
    await makeDatabase(solo);
    // No portal: its settings aren't there, and public has no accounts table (the core schema made one: drop it).
    const prep = connect(portalUrl(solo));
    try {
      await prep.unsafe("drop table public.accounts cascade");
    } finally {
      await prep.end();
    }
    const root = setUpServer("solo", solo);
    writeFileSync(
      join(root, "deploy.env"),
      readFileSync(join(root, "deploy.env"), "utf8").replace(/PORTAL_ENV=.*/, "PORTAL_ENV=/nonexistent/portal.env"),
    );
    const admin = connect(consoleUrl(solo));
    let id = "";
    try {
      await admin.unsafe(`
        insert into platform.platform_settings (key, value) values ('solo-a', '{}'), ('solo-b', '{}');
        insert into platform.maintenance_windows (starts_at, planned_end_at, reason, created_by, locked_at, locked_by)
          values (now() - interval '1 hour', now() + interval '1 hour', 'solo test', 'test@example.test', now() - interval '30 minutes', 'test')`);
      const [w] = await admin`select id from platform.maintenance_windows where reason = 'solo test'`;
      const r = run(root, ["backup", w!.id as string]);
      expect(r.out).toMatch(/no portal here/);
      expect(r.code).toBe(0);
      const stamps = readdirSync(join(dir, "backups")).sort();
      const last = join(dir, "backups", stamps[stamps.length - 1]!);
      expect(existsSync(join(last, "database.dump"))).toBe(false);
      expect(existsSync(join(last, "platform.dump"))).toBe(true);
      // No portal, no file key: sealed with the console's key (ACD1), never left as pg_dump wrote it.
      expect(readFileSync(join(last, "platform.dump")).subarray(0, 4).toString()).toBe("ACD1");
      expect(readFileSync(join(last, "admin.dump")).subarray(0, 4).toString()).toBe("ACD1");
      expect(r.out).toMatch(/platform\.dump: sealed with the console's key/);
      const [b] = await admin`select id from platform.maintenance_backups where window_id = ${w!.id as string}`;
      id = b!.id as string;
      const before = await counts(superUrl(solo), ["platform"]);
      await admin.unsafe("delete from platform.platform_settings where key like 'solo-%'");
      const back = run(root, ["restore", id]);
      expect(back.code).toBe(0);
      expect(back.out).toMatch(/schema platform as at the backup/);
      expect(await counts(superUrl(solo), ["platform"])).toEqual(before);
    } finally {
      await admin.end();
    }
  }, 400_000);
});
