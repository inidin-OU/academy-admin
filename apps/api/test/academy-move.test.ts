// academy-move (ADR 0443), run in bash with stand-ins for systemd, psql, pg_dump and pg_restore: an
// export in a locked window stops the old server's apps and takes the schemas, the files with their
// checksums and the keys (encrypted, the key to them in a file of its own); import-db, on the
// portal's server over the network with the database server's admin access, puts each schema in
// after a backup of the fresh one and puts every one back when one fails or the rows differ; import-web takes
// the releases off the switch, puts the files and keys in and can be undone.
// The set-up (stand-ins, keys, setUp) is in academy-move-setup.ts; this file holds the cases.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  bash,
  COUNTS,
  FRESH_CONSOLE,
  FRESH_MAIL,
  OLD_CONSOLE,
  OLD_MAIL,
  OLD_PORTAL_COPY,
  posix,
  script,
  setUp,
  sha256,
} from "./academy-move-setup.js";

describe("academy-move export and verify", { timeout: 120_000 }, () => {
  it("refuses an export when its volume has too little space", () => {
    const t = setUp();
    writeFileSync(t.p("state/locked"), "yes\n");
    const result = t.moveWith({ MOVE_FIXTURE_FREE_KIB: "1024" }, "old", "export", "--out", t.out);
    expect(result.status).not.toBe(0);
    expect(result.out).toContain("only 1 MB free");
    expect(t.calls()).not.toContain("pg_dump ");
  });

  it("exports only in a locked window, stops the apps and takes schemas, files and keys", () => {
    const t = setUp();
    let r = t.move("old", "export", "--out", t.out);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("no maintenance window is locked");
    expect(existsSync(t.p("export"))).toBe(false);

    writeFileSync(t.p("state/locked"), "yes\n");
    r = t.move("old", "export", "--out", t.out);
    expect(r.status, r.out).toBe(0);
    expect(t.calls()).toMatch(/systemctl stop Academy-api\.service/);
    expect(t.calls()).toMatch(/systemctl stop academy-admin-api\.service/);
    expect(t.calls()).not.toMatch(/stop academy-portal\.service/);
    for (const s of ["public", "admin", "site"])
      expect(readFileSync(t.p(`export/db-${s}.dump.age`), "utf8")).toBe(`age:age1pq1testkey\ndump of ${s}\n`);
    // Sealed on the way (ADR 0032): no plain dump in the export.
    expect(existsSync(t.p("export/db-public.dump"))).toBe(false);
    expect(readFileSync(t.p("export/counts.tsv"), "utf8")).toBe(COUNTS);
    const files = readFileSync(t.p("export/files.sha256"), "utf8");
    expect(files).toContain(`${sha256("PDF bytes")}  ./course/1/slides.pdf`);
    expect(files).toContain(`${sha256("PNG bytes")}  ./avatar.png`);
    for (const f of ["storage.tar", "erasure-log.tar", "git.tar", "secrets.enc", "manifest.env", "SHA256SUMS"])
      expect(existsSync(t.p("export", f)), f).toBe(true);
    expect(readFileSync(t.p("export/secrets.hmac"))).toHaveLength(32);
    const manifest = readFileSync(t.p("export/manifest.env"), "utf8");
    expect(manifest).toMatch(/^FORMAT=3$/m);
    expect(manifest).toContain("DUMP_RECIPIENT=age1pq1testkey");
    expect(manifest).toContain('SCHEMAS="public admin site"');
    expect(manifest).toContain("DATABASE=academy");
    expect(manifest).toContain("COMMIT_portal=");
    expect(manifest).toContain("LAST_MIGRATION_public=0482_last");
    expect(manifest).toContain("WINDOW_LOCKED=yes");
    // The keys only encrypted, the key to them beside the folder, never in the output.
    const key = readFileSync(t.p("export.key"), "utf8");
    expect(key.split("\n")[0]).toMatch(/^[A-Za-z0-9+/=]{64}$/);
    // The dumps' age key, in the same file (ADR 0032).
    expect(key).toContain("\nAGE-SECRET-KEY-PQ-1TESTIDENTITY\n");
    expect(r.out).not.toContain("AGE-SECRET-KEY");
    // Root only (not on Windows, which has no such modes).
    expect(process.platform === "win32" ? 0 : statSync(t.p("export.key")).mode & 0o077).toBe(0);
    expect(readFileSync(t.p("export/secrets.enc")).includes("old-master-key")).toBe(false);
    expect(r.out).not.toContain("old-master-key");
    expect(r.out).not.toContain(key);
    expect(r.out).toContain("systemctl start Academy-api.service academy-admin-api.service");

    r = t.move("new", "verify", t.out);
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain("complete and unchanged");
    writeFileSync(t.p("export/db-site.dump.age"), "changed\n");
    r = t.move("new", "verify", t.out);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("doesn't match its SHA256SUMS");

    // A second export never writes over the first.
    expect(t.move("old", "export", "--out", t.out).status).not.toBe(0);
  });

  it("finds the old server's PostgreSQL in its container, stops its timers and takes GIT_ROOT", () => {
    const t = setUp();
    writeFileSync(t.p("state/locked"), "yes\n");
    writeFileSync(t.p("state/units"), "Academy-api.service\nacademy-portals.timer\ndnf-automatic.timer\n");
    mkdirSync(t.p("old/gitroot/x.git"), { recursive: true });
    writeFileSync(t.p("old/gitroot/x.git/HEAD"), "ref: refs/heads/main\n");
    writeFileSync(
      t.p("old/etc/api.env"),
      `${readFileSync(t.p("old/etc/api.env"), "utf8")}GIT_ROOT=${posix(t.p("old/gitroot"))}\n`,
    );
    // No PSQL of its own: the way in is the container that serves DATABASE_URL's port.
    const r = t.moveWith({ PSQL: "", PG_DUMP: "", CONTAINER_ENGINE: "" }, "old", "export", "--out", t.out);
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain("PostgreSQL in the container academy-postgres-1 (docker), as its POSTGRES_USER");
    expect(t.calls()).toMatch(/docker exec -i academy-postgres-1 sh -c/);
    for (const s of ["public", "admin", "site"])
      expect(t.calls()).toContain(`pg_dump -U academy -Fc -n ${s} -d academy`);
    expect(readFileSync(t.p("export/counts.tsv"), "utf8")).toBe(COUNTS);
    expect(t.calls()).toMatch(/systemctl stop academy-portals\.timer/);
    expect(t.calls()).toMatch(/systemctl stop dnf-automatic\.timer/);
    expect(t.calls()).not.toMatch(/stop academy-restore-check\.timer/);
    expect(r.out).toContain("systemctl start Academy-api.service academy-portals.timer dnf-automatic.timer");
    const git = spawnSync("tar", ["-tf", t.p("export/git.tar")], { encoding: "utf8" }).stdout;
    expect(git).toContain("./x.git/HEAD");
    expect(git).not.toContain("r.git");

    // A container named by hand wins over PSQL; without one, --pg and PSQL work as in the tests above.
    // Without STORAGE_DIR the files are where the old deploy put them: .data/storage under the API's folder.
    const u = setUp();
    writeFileSync(u.p("state/locked"), "yes\n");
    writeFileSync(
      u.p("old/etc/api.env"),
      readFileSync(u.p("old/etc/api.env"), "utf8").replace(/^STORAGE_DIR=.*\n/m, ""),
    );
    mkdirSync(u.p("old/srv/apps/api/.data/storage/media"), { recursive: true });
    writeFileSync(u.p("old/srv/apps/api/.data/storage/media/a.mp3"), "MP3 bytes");
    expect(u.move("old", "export", "--out", u.out, "--container", "db-by-hand").status).not.toBe(0);
    writeFileSync(u.p("state/workdir-Academy-api.service"), `${posix(u.p("old/srv/apps/api"))}\n`);
    const v = u.move("old", "export", "--out", u.out, "--container", "db-by-hand");
    expect(v.status, v.out).toBe(0);
    expect(u.calls()).toMatch(/docker exec -i db-by-hand sh -c/);
    expect(readFileSync(u.p("export/files.sha256"), "utf8")).toBe(`${sha256("MP3 bytes")}  ./media/a.mp3\n`);
  });
});

function exported(before?: (t: ReturnType<typeof setUp>) => void) {
  const t = setUp();
  before?.(t);
  writeFileSync(t.p("state/locked"), "yes\n");
  const r = t.move("old", "export", "--out", t.out);
  expect(r.status, r.out).toBe(0);
  writeFileSync(t.p("state/calls"), "");
  return t;
}

describe("academy-move import-db", { timeout: 120_000 }, () => {
  it("backs up each fresh schema over the network, puts the old one in and checks the rows", () => {
    const t = exported();
    const r = t.move("new", "import-db", t.out, "--key", posix(t.p("export.key")));
    expect(r.status, r.out).toBe(0);
    const calls = t
      .calls()
      .trim()
      .split("\n")
      .filter((c) => !c.startsWith("systemctl "));
    expect(calls).toHaveLength(9);
    expect(calls[0]).toMatch(/^pg_dump -Fc -n public -d academy$/);
    expect(calls[1]).toMatch(/^pg_restore -L \S+\/move\/open-[0-9]+\/db-public\.dump$/);
    expect(calls[2]).toMatch(/^psql replay public .*--single-transaction/);
    expect(calls[3]).toMatch(/^pg_dump -Fc -n admin /);
    expect(calls[7]).toMatch(/^pg_restore -L \S+\/move\/open-[0-9]+\/db-site\.dump$/);
    // Each fresh schema's own dump, kept beside the move.
    const backups = spawnSync(bash, ["-c", `ls '${posix(t.p("new/move/db"))}'`], { encoding: "utf8" }).stdout;
    expect(backups).toMatch(/^[0-9]{8}T[0-9]{6}Z-[0-9]+-portal-public\.dump\.age$/m);
    expect(backups).toMatch(/-site-site\.dump\.age$/m);
    // Sealed, and the opened copies gone with import-db (ADR 0032).
    expect(backups).not.toMatch(/\.dump$/m);
    expect(spawnSync(bash, ["-c", `ls '${posix(t.p("new/move"))}'`], { encoding: "utf8" }).stdout).not.toMatch(/open-/);
    // The schema emptied, its extensions' objects kept, then the dump's SQL, in one transaction.
    const sql = readFileSync(t.p("state/sql-admin"), "utf8");
    expect(sql).toContain("'admin'::regnamespace");
    expect(sql).toContain("d.deptype = 'e'");
    expect(sql).toContain("CREATE TABLE admin.t1");
    expect(r.out).toContain("4 tables, the same rows as on the old server");
  });

  it("makes the old server's academy_monitor only for the import of its grants, then drops it with its rights (ADR 0465)", () => {
    const t = exported();
    writeFileSync(t.p("state/monitor-grant"), "");
    writeFileSync(t.p("state/no-role-academy_monitor"), "");
    const r = t.move("new", "import-db", t.out, "--key", posix(t.p("export.key")));
    expect(r.status, r.out).toBe(0);
    const calls = t.calls();
    expect(calls).toMatch(
      /psql create role academy_monitor\n[\s\S]*psql replay public[\s\S]*psql drop owned by academy_monitor\npsql drop role academy_monitor/,
    );
    expect(r.out).toContain("role academy_monitor: dropped again");
    // A dump that grants it nothing: the role isn't made at all.
    const t2 = exported();
    writeFileSync(t2.p("state/no-role-academy_monitor"), "");
    const r2 = t2.move("new", "import-db", t2.out, "--key", posix(t2.p("export.key")));
    expect(r2.status, r2.out).toBe(0);
    expect(t2.calls()).not.toMatch(/academy_monitor/);
  });

  it("puts the fresh console's platform tables aside, backed up, when the export has them in public (ADR 0449)", () => {
    const t = exported();
    writeFileSync(t.p("state/platform-tables"), "");
    const r = t.move("new", "import-db", t.out, "--key", posix(t.p("export.key")));
    expect(r.status, r.out).toBe(0);
    const calls = t
      .calls()
      .trim()
      .split("\n")
      .filter((c) => !c.startsWith("systemctl "));
    expect(calls[0]).toMatch(/^pg_dump -Fc -n platform -d academy$/);
    expect(calls[1]).toBe("psql clear platform");
    expect(calls[2]).toMatch(/^pg_dump -Fc -n public -d academy$/);
    const backups = spawnSync(bash, ["-c", `ls '${posix(t.p("new/move/db"))}'`], { encoding: "utf8" }).stdout;
    expect(backups).toMatch(/-admin-platform\.dump\.age$/m);
  });

  it("stops the apps here before the first change, and not when a check fails first", () => {
    const t = exported();
    const r = t.move("new", "import-db", t.out, "--key", posix(t.p("export.key")));
    expect(r.status, r.out).toBe(0);
    const calls = t.calls();
    // The portal's and the console's units (they run from /opt/academy/<repo>), before the first backup.
    expect(calls).toMatch(
      /systemctl stop Academy-api\.service academy-portal\.service\n(?:systemctl [^\n]*\n)*systemctl stop academy-admin-api\.service\n(?:systemctl [^\n]*\n)*pg_dump -Fc -n public/,
    );
    expect(calls).not.toMatch(/systemctl stop sshd/);
    expect(r.out).toContain(
      "stopped: Academy-api.service academy-portal.service academy-admin-api.service (import-web keeps them stopped; should the import fail: systemctl start Academy-api.service academy-portal.service academy-admin-api.service)",
    );
    const t2 = exported();
    writeFileSync(t2.p("state/locks"), "64\n");
    const r2 = t2.move("new", "import-db", t2.out, "--key", posix(t2.p("export.key")));
    expect(r2.status).not.toBe(0);
    expect(t2.calls()).not.toMatch(/systemctl stop/);
  });

  it("tries a restore again that lost a deadlock (it changed nothing), and goes on", () => {
    const t = exported();
    writeFileSync(t.p("state/replay-deadlocks-public"), "");
    const r = t.move("new", "import-db", t.out, "--key", posix(t.p("export.key")));
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain("the restore of public met another session's locks (try 1 of 3, nothing changed): again");
    expect(t.calls().match(/psql replay public /g)).toHaveLength(2);
    expect(r.out).toContain("4 tables, the same rows as on the old server");
  });

  it("takes the admin password only from a file or a hidden prompt, and puts it on no command line", () => {
    const t = exported();
    let r = t.move("new", "import-db", t.out, "--key", posix(t.p("export.key")));
    expect(r.status, r.out).toBe(0);
    expect(readFileSync(t.p("state/pg-env"), "utf8")).toBe("postgres s3cret-admin\n");
    expect(t.calls()).not.toContain("s3cret-admin");
    expect(r.out).not.toContain("s3cret-admin");
    r = t.moveWith({ DB_ADMIN_PASSWORD: "s3cret-admin" }, "new", "import-db", t.out, "--key", posix(t.p("export.key")));
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("DB_ADMIN_PASSWORD isn't taken");
    r = t.moveWith({ DB_ADMIN_PASSWORD_FILE: "" }, "new", "import-db", t.out, "--key", posix(t.p("export.key")));
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("no admin password");
  });

  it("changes nothing without the roles, the schemas, the extensions or enough locks", () => {
    const t = exported();
    writeFileSync(t.p("state/no-role-owner_admin"), "");
    let r = t.move("new", "import-db", t.out, "--key", posix(t.p("export.key")));
    expect(r.status).not.toBe(0);
    expect(r.out).toContain(
      "the role owner_admin (owner in the dump of admin) doesn't exist on 10.20.30.20: the admin's install.sh --db-setup first",
    );
    expect(t.calls()).toBe("");
    rmSync(t.p("state/no-role-owner_admin"));
    // A role that only has rights (a GRANT, a REVOKE, default privileges) counts as well.
    for (const role of ["reader_site", "core_public", "app_admin"]) {
      writeFileSync(t.p(`state/no-role-${role}`), "");
      r = t.move("new", "import-db", t.out, "--key", posix(t.p("export.key")));
      expect(r.status).not.toBe(0);
      expect(r.out).toContain(`the role ${role} (granted rights in the dump of`);
      expect(t.calls()).toBe("");
      rmSync(t.p(`state/no-role-${role}`));
    }
    writeFileSync(t.p("state/no-ext-vector"), "");
    r = t.move("new", "import-db", t.out, "--key", posix(t.p("export.key")));
    expect(r.out).toContain("extensions missing on 10.20.30.20: vector");
    writeFileSync(t.p("state/pg"), "160004\n");
    r = t.move("new", "import-db", t.out, "--key", posix(t.p("export.key")));
    expect(r.out).toMatch(/older than the old server's|extensions missing/);
    rmSync(t.p("state/no-ext-vector"));
    rmSync(t.p("state/pg"));
    writeFileSync(t.p("state/locks"), "64\n");
    r = t.move("new", "import-db", t.out, "--key", posix(t.p("export.key")));
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("max_locks_per_transaction is 64");
    expect(t.calls()).toBe("");
  });

  it("puts every replaced schema back when one fails or the rows differ", () => {
    const t = exported();
    writeFileSync(t.p("state/replay-fails-admin"), "");
    let r = t.move("new", "import-db", t.out, "--key", posix(t.p("export.key")));
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("the old admin could not be put in: every schema is as before");
    // public back from its own backup, the last call.
    expect(t.calls()).toMatch(/pg_restore -L \S+\/move\/open-[0-9]+\/undo-public\.dump\npsql replay public [^\n]*\n$/);
    expect(t.calls()).not.toMatch(/replay site/);

    writeFileSync(t.p("state/calls"), "");
    rmFile(t.p("state/replay-fails-admin"));
    writeFileSync(t.p("state/counts"), COUNTS.replace("users\t5", "users\t4"));
    r = t.move("new", "import-db", t.out, "--key", posix(t.p("export.key")));
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("the row counts differ");
    for (const s of ["public", "admin", "site"])
      expect(t.calls()).toMatch(new RegExp(`-L \\S+/move/open-[0-9]+/undo-${s}\\.dump\\npsql replay ${s} `));
  });

  it("refuses a trial export", () => {
    const t = setUp();
    const r0 = t.move("old", "export", "--out", t.out, "--live");
    expect(r0.status, r0.out).toBe(0);
    expect(t.calls()).not.toMatch(/systemctl stop/);
    const r = t.move("new", "import-db", t.out, "--key", posix(t.p("export.key")));
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("a trial export (--live)");
  });
});

function rmFile(f: string) {
  spawnSync(bash, ["-c", `rm -f '${posix(f)}'`]);
}

describe("academy-move import-web and undo-web", { timeout: 120_000 }, () => {
  it("takes the releases off the switch and puts files and keys in; undo-web puts it all back", () => {
    const t = exported();
    const before = readFileSync(t.p("new/etc/api.env"), "utf8");
    const adminBefore = readFileSync(t.p("new/etc/admin.env"), "utf8");
    let r = t.move("new", "import-web", t.out, "--key", posix(t.p("export.key")));
    expect(r.status, r.out).toBe(0);
    expect(t.calls()).toContain("systemctl stop Academy-api.service academy-portal.service");
    expect(t.calls()).toContain("systemctl stop academy-admin-api.service");
    expect(existsSync(t.p("new/opt/portal/current"))).toBe(false);
    expect(existsSync(t.p("new/opt/admin/current"))).toBe(false);
    expect(readFileSync(t.p("new/storage/course/1/slides.pdf"), "utf8")).toBe("PDF bytes");
    expect(existsSync(t.p("new/storage/welcome.txt"))).toBe(false);
    expect(readFileSync(t.p("new/erasure-log/erasures.jsonl"), "utf8")).toBe('{"id":1}\n');
    expect(readFileSync(t.p("new/git/r.git/HEAD"), "utf8")).toContain("refs/heads/main");
    expect(readFileSync(t.p("new/c2pa/key.pem"), "utf8")).toBe("C2PA KEY");
    const api = readFileSync(t.p("new/etc/api.env"), "utf8");
    expect(api).toContain("KMS_MASTER_KEY=old-master-key-AAAA\n");
    expect(api).toContain("JWT_SECRET=old-jwt\n");
    // The old server had no pepper of its own: the one the portal derived from its JWT_SECRET.
    expect(api).toContain(`IDENTITY_PEPPER=${sha256("identity:old-jwt")}\n`);
    expect(api).toContain("10.20.30.20");
    expect(api.match(/^KMS_MASTER_KEY=/gm)).toHaveLength(1);
    // The old server had neither shared key: the fresh ones stay in their files, and no copy stays in a settings file.
    expect(api).not.toMatch(/^(CONSOLE_KMS_KEY|MAIL_SETTINGS_KEY)=/m);
    const admin = readFileSync(t.p("new/etc/admin.env"), "utf8");
    expect(admin).toBe("ADMIN_DATA_KEY=old-admin-key\n");
    expect(readFileSync(t.p("new/keys/console-kms-key.env"), "utf8")).toContain(`CONSOLE_KMS_KEY=${FRESH_CONSOLE}\n`);
    expect(readFileSync(t.p("new/keys/mail-settings-key.env"), "utf8")).toContain(`MAIL_SETTINGS_KEY=${FRESH_MAIL}\n`);
    expect(r.out).not.toContain("old-master-key");
    expect(r.out).not.toContain("academy-release");
    // The portal's migrations first (they rekey), then the console's database setup again, then the console.
    // (The website's setup and update follow the same way; the fixture has no website release.)
    const order = [
      "the portal's checkout: sudo deploy/update.sh",
      "the console's checkout: sudo ./install.sh --db-setup",
      "the console's checkout: sudo deploy/update.sh",
    ].map((s) => r.out.indexOf(s));
    expect(Math.min(...order), r.out).toBeGreaterThanOrEqual(0);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(r.out).not.toContain("CONSOLE_KMS_KEY made");

    const id = /undo: academy-move undo-web ([0-9TZ]+)/.exec(r.out)?.[1] ?? "";
    expect(id).toMatch(/^[0-9]{8}T[0-9]{6}Z$/);
    r = t.move("new", "undo-web", id);
    expect(r.status, r.out).toBe(0);
    expect(readFileSync(t.p("new/etc/api.env"), "utf8")).toBe(before);
    expect(readFileSync(t.p("new/etc/admin.env"), "utf8")).toBe(adminBefore);
    expect(readFileSync(t.p("new/keys/console-kms-key.env"), "utf8")).toBe(`CONSOLE_KMS_KEY=${FRESH_CONSOLE}\n`);
    expect(readFileSync(t.p("new/storage/welcome.txt"), "utf8")).toBe("fresh");
    expect(existsSync(t.p("new/storage/avatar.png"))).toBe(false);
    expect(existsSync(t.p("new/c2pa"))).toBe(false);
    expect(lstatSync(t.p("new/opt/portal/current")).isSymbolicLink()).toBe(true);
    expect(readlinkSync(t.p("new/opt/portal/current"))).toBe("releases/c1");
  });

  it("carries both shared keys into their files, the console's CONSOLE_KMS_KEY before the portal's copy (ADR 0442)", () => {
    let t = exported((s) => {
      // The old server's console has its key, its portal a copy that differs, and the mail key only the portal has.
      writeFileSync(
        s.p("old/etc/admin.env"),
        `${readFileSync(s.p("old/etc/admin.env"), "utf8")}CONSOLE_KMS_KEY=${OLD_CONSOLE}\n`,
      );
      writeFileSync(
        s.p("old/etc/api.env"),
        `${readFileSync(s.p("old/etc/api.env"), "utf8")}CONSOLE_KMS_KEY=${OLD_PORTAL_COPY}\nMAIL_SETTINGS_KEY=${OLD_MAIL}\n`,
      );
    });
    let r = t.move("new", "import-web", t.out, "--key", posix(t.p("export.key")));
    expect(r.status, r.out).toBe(0);
    expect(readFileSync(t.p("new/keys/console-kms-key.env"), "utf8")).toContain(`\nCONSOLE_KMS_KEY=${OLD_CONSOLE}\n`);
    expect(readFileSync(t.p("new/keys/mail-settings-key.env"), "utf8")).toContain(`\nMAIL_SETTINGS_KEY=${OLD_MAIL}\n`);
    expect(readFileSync(t.p("new/etc/api.env"), "utf8")).not.toMatch(/^(CONSOLE_KMS_KEY|MAIL_SETTINGS_KEY)=/m);
    expect(readFileSync(t.p("new/etc/admin.env"), "utf8")).toBe("ADMIN_DATA_KEY=old-admin-key\n");
    for (const k of [OLD_CONSOLE, OLD_PORTAL_COPY, OLD_MAIL]) expect(r.out).not.toContain(k);

    // An old server with the key files: they are the source, not a copy in a settings file.
    t = exported((s) => {
      mkdirSync(s.p("old/keys"));
      writeFileSync(s.p("old/keys/console-kms-key.env"), `CONSOLE_KMS_KEY=${OLD_CONSOLE}\n`);
      writeFileSync(s.p("old/keys/mail-settings-key.env"), `MAIL_SETTINGS_KEY=${OLD_MAIL}\n`);
      writeFileSync(
        s.p("old/etc/api.env"),
        `${readFileSync(s.p("old/etc/api.env"), "utf8")}CONSOLE_KMS_KEY=${OLD_PORTAL_COPY}\n`,
      );
    });
    r = t.move("new", "import-web", t.out, "--key", posix(t.p("export.key")));
    expect(r.status, r.out).toBe(0);
    expect(readFileSync(t.p("new/keys/console-kms-key.env"), "utf8")).toContain(`\nCONSOLE_KMS_KEY=${OLD_CONSOLE}\n`);
    expect(readFileSync(t.p("new/keys/mail-settings-key.env"), "utf8")).toContain(`\nMAIL_SETTINGS_KEY=${OLD_MAIL}\n`);
  });

  it("makes CONSOLE_KMS_KEY where neither server has one, into its file", () => {
    const t = exported((s) => {
      rmFile(s.p("new/keys/console-kms-key.env"));
      writeFileSync(s.p("new/etc/admin.env"), "ADMIN_DATA_KEY=fresh-admin\n");
    });
    const r = t.move("new", "import-web", t.out, "--key", posix(t.p("export.key")));
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain("CONSOLE_KMS_KEY made in");
    const made = /^CONSOLE_KMS_KEY=(.*)$/m.exec(readFileSync(t.p("new/keys/console-kms-key.env"), "utf8"))?.[1] ?? "";
    expect(Buffer.from(made, "base64")).toHaveLength(32);
    expect(made).not.toBe(FRESH_CONSOLE);
    expect(r.out).not.toContain(made);
    expect(readFileSync(t.p("new/etc/api.env"), "utf8")).not.toContain(made);
    expect(readFileSync(t.p("new/etc/admin.env"), "utf8")).toBe("ADMIN_DATA_KEY=old-admin-key\n");

    // This server keeps its key only in the console's settings (an older installation): it goes into its file.
    const u = exported((s) => rmFile(s.p("new/keys/console-kms-key.env")));
    const v = u.move("new", "import-web", u.out, "--key", posix(u.p("export.key")));
    expect(v.status, v.out).toBe(0);
    expect(v.out).not.toContain("CONSOLE_KMS_KEY made");
    expect(readFileSync(u.p("new/keys/console-kms-key.env"), "utf8")).toContain(`CONSOLE_KMS_KEY=${FRESH_CONSOLE}\n`);
    expect(readFileSync(u.p("new/etc/admin.env"), "utf8")).toBe("ADMIN_DATA_KEY=old-admin-key\n");
  });

  it.each(["wrong key", "changed ciphertext", "missing tag", "old format"])(
    "refuses %s before starting the decryptor",
    (reason) => {
      const t = exported();
      const key = t.p("export.key");
      const cipher = t.p("export/secrets.enc");
      const manifest = t.p("export/manifest.env");
      const before = readFileSync(t.p("new/etc/api.env"), "utf8");
      // Only the marker is recorded. Remove the fixture bin from PATH when invoking the real executable.
      writeFileSync(
        t.p("bin/openssl"),
        '#!/bin/bash\nif [[ $1 == enc && $2 == -d ]]; then touch "$STATE/decrypted"; fi\nPATH="${PATH#*:}" exec openssl "$@"\n',
        { mode: 0o755 },
      );
      if (reason === "wrong key") writeFileSync(key, "a different key");
      if (reason === "changed ciphertext") {
        const bytes = readFileSync(cipher);
        bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 1;
        writeFileSync(cipher, bytes);
      }
      if (reason === "missing tag") rmSync(t.p("export/secrets.hmac"));
      if (reason === "old format")
        writeFileSync(manifest, readFileSync(manifest, "utf8").replace("FORMAT=3", "FORMAT=1"));
      const sums = spawnSync(bash, [
        "-c",
        'cd "$1" && find . -maxdepth 1 -type f ! -name SHA256SUMS -printf "%f\\n" | sort | xargs sha256sum > SHA256SUMS',
        "fixture",
        t.out,
      ]);
      expect(sums.status).toBe(0);
      const r = t.move("new", "import-web", t.out, "--key", posix(key));
      expect(r.status).not.toBe(0);
      const expected =
        reason === "old format"
          ? "unsigned format 1"
          : reason === "missing tag"
            ? "requires secrets.enc and its authentication tag"
            : "authentication failed";
      expect(r.out).toContain(expected);
      expect(existsSync(t.p("state/decrypted"))).toBe(false);
      expect(t.calls()).toBe("");
      expect(readFileSync(t.p("new/etc/api.env"), "utf8")).toBe(before);
    },
  );

  it("changes nothing with the wrong key, and goes back by itself when a file doesn't match", () => {
    const t = exported();
    writeFileSync(t.p("wrong.key"), "not the key");
    const before = readFileSync(t.p("new/etc/api.env"), "utf8");
    let r = t.move("new", "import-web", t.out, "--key", posix(t.p("wrong.key")));
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("secrets.enc authentication failed");
    expect(t.calls()).toBe("");
    expect(readFileSync(t.p("new/etc/api.env"), "utf8")).toBe(before);

    // files.sha256 says another content than the archive holds (both listed anew in SHA256SUMS).
    const files = readFileSync(t.p("export/files.sha256"), "utf8").replace(sha256("PNG bytes"), sha256("other"));
    writeFileSync(t.p("export/files.sha256"), files);
    spawnSync(bash, [
      "-c",
      `cd '${t.out}' && find . -maxdepth 1 -type f ! -name SHA256SUMS -printf '%f\\n' | sort | xargs sha256sum > SHA256SUMS`,
    ]);
    r = t.move("new", "import-web", t.out, "--key", posix(t.p("export.key")));
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("everything back as before");
    expect(readFileSync(t.p("new/storage/welcome.txt"), "utf8")).toBe("fresh");
    expect(readFileSync(t.p("new/etc/api.env"), "utf8")).toBe(before);
    expect(readlinkSync(t.p("new/opt/portal/current"))).toBe("releases/c1");
  });
});

describe("academy-move's settings files", () => {
  it("reads the old server's console and website settings, and writes the new ones' in their CONFIG_DIR (ADR 0444)", () => {
    const text = readFileSync(script, "utf8");
    expect(text).toMatch(
      /export \| verify\) ADMIN_ENV=\$\{ADMIN_ENV:-\/etc\/Academy-admin\.env\} SITE_ENV=\$\{SITE_ENV:-\/etc\/Academy-site\.env\}/,
    );
    expect(text).toMatch(
      /\*\) ADMIN_ENV=\$\{ADMIN_ENV:-\/etc\/academy\/admin\/admin\.env\} SITE_ENV=\$\{SITE_ENV:-\/etc\/academy\/site\/site\.env\}/,
    );
  });
});
