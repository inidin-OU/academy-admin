// The set-up of maintenance-backup.test.ts: deploy/maintenance.sh and the bash that runs it, the roles and
// database addresses, the backed-up and left-out schema lists read from the script, a temporary folder with the
// stand-ins (docker/podman, systemctl, curl, sleep, the portal's file-key CLI and the console's), and helpers that make a database
// as a server has it, count its rows, lay out a server and run the script. Its own file so the test file holds
// only the cases (under the 500-line limit). useMaintenanceBackupApp() registers the hooks.
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll } from "vitest";

/** deploy/maintenance.sh, the script under test. */
const script = fileURLToPath(new URL("../../../deploy/maintenance.sh", import.meta.url));
const scriptText = readFileSync(script, "utf8").replace(/\r\n/g, "\n");
/** The bash that runs it: Git's bash on Windows, else the one on the path. */
export const bash =
  process.platform === "win32" && existsSync("C:/Program Files/Git/bin/bash.exe")
    ? "C:/Program Files/Git/bin/bash.exe"
    : "bash";
/** A Windows path with forward slashes. */
export const posix = (p: string) => p.replace(/\\/g, "/");
/** A folder as bash writes it in its PATH (Git Bash: /c/…). */
export const unixPath = (p: string) => posix(p).replace(/^([A-Za-z]):/, (_m, d: string) => `/${d.toLowerCase()}`);
/** Puts the stand-ins first on bash's PATH (bash puts its own folders in front of what it is given), then runs the rest. */
export const STAND_INS = 'PATH="$1:$PATH"; shift; exec "$@"';

/** The test server's superuser address. */
export const superuser = new URL(process.env.TEST_SUPERUSER_URL!);
const consoleRole = new URL(process.env.DATABASE_URL!);
const template = superuser.pathname.slice(1);
/** A suffix that keeps this run's databases apart. */
export const suffix = `${process.pid}_${Date.now() % 100000}`;
/** One role for every run and every checkout: other checkouts' test setups put it into their databases' rights (it holds CREATE on public there), so a role of its own per run could never be dropped again. */
export const portalRole = "mbk_portal_test";
/** The portal role's password. */
export const portalPassword = "mbk-portal-test";
/** The query for every schema a database has (system schemas left out). */
export const SCHEMAS_OF_THE_DATABASE =
  "select nspname from pg_namespace where nspname not like 'pg\\_%' and nspname <> 'information_schema'";

function url(base: URL, user: string, password: string, database: string) {
  const u = new URL(base.href);
  u.username = user;
  u.password = password;
  u.pathname = `/${database}`;
  u.search = "?sslmode=disable";
  return u.href;
}

/** The run's temporary folder. */
export const dir = mkdtempSync(join(tmpdir(), "academy-maintenance-test-"));
/** The stand-ins' folder, first on bash's PATH. */
export const bin = join(dir, "bin");
/** The stand-ins' call log. */
export const calls = join(dir, "calls.log");
const created: string[] = [];

/** Every schema the database has must be in the backup or named as left out. */
export function uncovered(schemas: string[], backed: string, excluded: string): string[] {
  const known = new Set([...backed.split(" "), ...excluded.split(" ")]);
  return schemas.filter((s) => !known.has(s));
}
const listOf = (name: string) => {
  const m = new RegExp(`^${name}="([^"]*)"$`, "m").exec(scriptText);
  if (!m) throw new Error(`${name} not in deploy/maintenance.sh`);
  return m[1]!;
};
/** BACKUP_SCHEMAS as the script lists them. */
export const BACKED = listOf("BACKUP_SCHEMAS");
/** EXCLUDED_SCHEMAS as the script lists them. */
export const EXCLUDED = listOf("EXCLUDED_SCHEMAS");

/** One connection to that address (notices ignored). */
export function connect(u: string) {
  return postgres(u, { max: 1, onnotice: () => {}, connect_timeout: 15 });
}

/** A database as the server has it: the portal's `public` is its role's, `admin` and `platform` the console's. */
export async function makeDatabase(name: string) {
  const server = connect(
    url(superuser, decodeURIComponent(superuser.username), decodeURIComponent(superuser.password), "postgres"),
  );
  try {
    for (let i = 0; ; i++) {
      try {
        await server.unsafe(`create database "${name}" template "${template}"`);
        break;
      } catch (err) {
        // The template is busy for a moment while another test file's connections close.
        if (i >= 20 || !/being accessed by other users/.test((err as Error).message)) throw err;
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
    created.push(name);
  } finally {
    await server.end();
  }
  const owner = connect(
    url(superuser, decodeURIComponent(superuser.username), decodeURIComponent(superuser.password), name),
  );
  try {
    // What the superuser made (the portal's core schema) belongs to the portal's role, as on a server
    // (REASSIGN OWNED would refuse: the test server's superuser is its bootstrap role).
    await owner.unsafe(`
      do $$
      declare r record;
      begin
        for r in select c.oid::regclass::text as o, c.relkind from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relowner = (select oid from pg_roles where rolname = current_user)
            and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S') and not c.relispartition
            and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype in ('e', 'i', 'a'))
          order by (c.relkind = 'S') desc loop
          execute format('alter %s %s owner to "${portalRole}"', case r.relkind when 'v' then 'view' when 'm' then 'materialized view'
            when 'S' then 'sequence' when 'f' then 'foreign table' else 'table' end, r.o);
        end loop;
        for r in select p.oid::regprocedure::text as o, p.prokind from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proowner = (select oid from pg_roles where rolname = current_user)
            and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') loop
          execute format('alter %s %s owner to "${portalRole}"', case r.prokind when 'a' then 'aggregate' else 'routine' end, r.o);
        end loop;
        for r in select t.oid::regtype::text as o from pg_type t join pg_namespace n on n.oid = t.typnamespace
          where n.nspname = 'public' and t.typowner = (select oid from pg_roles where rolname = current_user) and t.typtype in ('e', 'd', 'r', 'm')
            and t.typelem = 0 and not exists (select 1 from pg_depend d where d.objid = t.oid and d.deptype = 'e') loop
          execute format('alter type %s owner to "${portalRole}"', r.o);
        end loop;
      end $$`);
    await owner.unsafe(`grant create, usage on schema public to "${portalRole}"`);
    await owner.unsafe(`grant academy_platform_reader, academy_platform_writer to "${portalRole}"`);
  } finally {
    await owner.end();
  }
}

/** The console role's address of that database. */
export const consoleUrl = (db: string) =>
  url(consoleRole, decodeURIComponent(consoleRole.username), decodeURIComponent(consoleRole.password), db);
/** The superuser's address of that database. */
export const superUrl = (db: string) =>
  url(superuser, decodeURIComponent(superuser.username), decodeURIComponent(superuser.password), db);
/** The portal role's address of that database. */
export const portalUrl = (db: string) => url(superuser, portalRole, portalPassword, db);

/** The rows of every table of every schema, as the backup should keep them. */
export async function counts(u: string, schemas: string[]): Promise<Record<string, number>> {
  const db = connect(u);
  try {
    const rows = await db.unsafe(
      `select schemaname || '.' || tablename as t,
        (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', schemaname, tablename), false, true, '')))[1]::text::bigint as n
       from pg_tables where schemaname = any($1) order by 1`,
      [schemas],
    );
    return Object.fromEntries(rows.map((r) => [r.t as string, Number(r.n)]));
  } finally {
    await db.end();
  }
}

/** A server's folders and config for the script, on that database. */
export function setUpServer(name: string, db: string) {
  const root = join(dir, name);
  mkdirSync(join(root, "cfg"), { recursive: true });
  mkdirSync(join(root, "app"), { recursive: true });
  mkdirSync(join(root, "portal/apps/api/dist/storage"), { recursive: true });
  writeFileSync(
    join(root, "deploy.env"),
    `APP_DIR=${posix(join(root, "app"))}\nCONFIG_DIR=${posix(join(root, "cfg"))}\nADMIN_API_PORT=4199\nPORTAL_ENV=${posix(join(root, "portal.env"))}\n`,
  );
  writeFileSync(join(root, "cfg/admin.env"), `DATABASE_URL=${consoleUrl(db)}\n`);
  writeFileSync(join(root, "portal.env"), `DATABASE_URL=${portalUrl(db)}\n`);
  // The portal's file-key CLI: a stand-in that seals by XOR behind the marker the real one writes.
  writeFileSync(
    join(root, "portal/apps/api/dist/storage/dump-seal-cli.js"),
    `const fs = require("node:fs"); const path = require("node:path");
const [cmd, folder, name, file] = process.argv.slice(2);
const x = (b) => Buffer.from(Uint8Array.from(b, (v) => v ^ 0x5a));
if (cmd === "seal") { fs.writeFileSync(path.join(folder, name), Buffer.concat([Buffer.from("AEF1"), x(fs.readFileSync(file))])); fs.rmSync(file); }
else if (cmd === "open") { fs.writeFileSync(file, x(fs.readFileSync(path.join(folder, name)).subarray(4)), { mode: 0o600 }); }
else process.exit(2);
`,
  );
  // The console's own CLI (its key, for a console without a portal): the same stand-in behind ACD1, its arguments the console's.
  mkdirSync(join(root, "app/current/apps/api/dist"), { recursive: true });
  writeFileSync(
    join(root, "app/current/apps/api/dist/dump-seal-cli.js"),
    `const fs = require("node:fs");
const [cmd, sealed, other] = process.argv.slice(2);
const x = (b) => Buffer.from(Uint8Array.from(b, (v) => v ^ 0x3c));
if (cmd === "seal") { fs.writeFileSync(sealed, Buffer.concat([Buffer.from("ACD1"), x(fs.readFileSync(other))])); fs.rmSync(other); }
else if (cmd === "open") { fs.writeFileSync(other, x(fs.readFileSync(sealed).subarray(4)), { mode: 0o600 }); }
else process.exit(2);
`,
  );
  return root;
}

/** Runs the script with these arguments in bash, stand-ins first on the PATH. */
export function run(root: string, args: string[], extra: Record<string, string> = {}) {
  const r = spawnSync(bash, ["-c", STAND_INS, "maintenance-test", unixPath(bin), "bash", script, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      MSYS_NO_PATHCONV: "1",
      MSYS2_ARG_CONV_EXCL: "*",
      ACADEMY_MAINTENANCE_TEST: "1",
      ACADEMY_ADMIN_DEPLOY: posix(join(root, "deploy.env")),
      ACADEMY_PORTAL_DIR: posix(join(root, "portal")),
      ACADEMY_PORTAL_DEPLOY: posix(join(root, "no-portal-deploy.env")),
      ACADEMY_PORTAL_SERVICES: "test-portal.service",
      ACADEMY_MAINTENANCE_DIR: posix(join(dir, "backups")),
      ACADEMY_DEPLOY_LOCK: posix(join(dir, "deploy.lock")),
      ...extra,
    },
    timeout: 300_000,
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

/** Registers the file's hooks: the stand-ins and the portal's role; the run's databases and folder dropped after all. */
export function useMaintenanceBackupApp(): void {
  beforeAll(async () => {
    mkdirSync(bin, { recursive: true });
    // Where only podman runs (the test machines' WSL machine), docker is its stand-in; systemctl, curl
    // and sleep are stand-ins everywhere: nothing is started or waited for.
    const hasDocker = spawnSync("docker", ["--version"], { encoding: "utf8" }).status === 0;
    if (!hasDocker) writeFileSync(join(bin, "docker"), '#!/bin/sh\nexec podman --connection Academy "$@"\n');
    writeFileSync(join(bin, "systemctl"), `#!/bin/sh\necho "systemctl $*" >> "${posix(calls)}"\nexit 0\n`);
    writeFileSync(join(bin, "curl"), "#!/bin/sh\nexit 0\n");
    writeFileSync(join(bin, "sleep"), "#!/bin/sh\nexit 0\n");
    for (const f of readdirSync(bin)) chmodSync(join(bin, f), 0o755);

    const server = connect(
      url(superuser, decodeURIComponent(superuser.username), decodeURIComponent(superuser.password), "postgres"),
    );
    try {
      // The portal's own role: it owns `public` and bypasses row-level security there, as on a server (pg_dump of
      // its tables with forced policies needs it); no superuser, and no right on `admin`.
      await server
        .unsafe(`create role "${portalRole}" login bypassrls password '${portalPassword}'`)
        .catch((err: Error) => {
          if (!/already exists|tuple concurrently updated/.test(err.message)) throw err;
        });
      await server.unsafe(`alter role "${portalRole}" login bypassrls password '${portalPassword}'`);
    } finally {
      await server.end();
    }
  }, 60_000);
  afterAll(async () => {
    const server = connect(
      url(superuser, decodeURIComponent(superuser.username), decodeURIComponent(superuser.password), "postgres"),
    );
    try {
      for (const name of created) await server.unsafe(`drop database if exists "${name}" with (force)`);
    } finally {
      await server.end();
    }
    rmSync(dir, { recursive: true, force: true });
  }, 60_000);
}
