/**
 * No dump the console's deploy scripts take reaches the disk unsealed (post-quantum plan H3): every pg_dump in
 * deploy/ is a place listed here with how it is sealed, and a new one fails until it is. The dump before a migration
 * (deploy/update/build-tools.sh backup) goes through a pipe into the console's dump-seal-cli.js, so nothing unsealed is
 * written, with or without a portal on the server; run here in bash with the real CLI behind a stand-in release.
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { DumpOpener } from "../src/dump-seal.js";
import { shellText } from "./shell-text.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const apiDir = fileURLToPath(new URL("..", import.meta.url));
const posix = (p: string) => p.replace(/\\/g, "/");
const bash =
  process.platform === "win32" && existsSync("C:/Program Files/Git/bin/bash.exe")
    ? "C:/Program Files/Git/bin/bash.exe"
    : "bash";
/** A folder as bash writes it in its PATH (Git Bash: /c/…). */
const unixPath = (p: string) => posix(p).replace(/^([A-Za-z]):/, (_m, d: string) => `/${d.toLowerCase()}`);

/** A line that runs pg_dump (by name, through a folder, or as $PG_DUMP), not one that only asks its version. */
const PG_DUMP_RUN = /(?:^|[\s'"/}])pg_dump"?\s+-(?!-version)|\$\{?PG_DUMP\}?\s+-/;

/** The shell scripts under deploy/: *.sh and the commands without an extension that start with a bash line. */
function deployScripts(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith(".sh") || (!name.includes(".") && /^#!.*bash/.test(readFileSync(path, "utf8")))) {
        out.push(posix(relative(root, path)));
      }
    }
  };
  walk(join(root, "deploy"));
  return out.sort();
}

/** Every place that runs pg_dump: "<file> <function>", one per line that does. */
function dumpPlaces(): string[] {
  const places: string[] = [];
  for (const file of deployScripts()) {
    let fn = "(top)";
    for (const line of readFileSync(join(root, file), "utf8").split(/\r?\n/)) {
      fn = /^([a-z_][a-z0-9_]*)\(\) \{/.exec(line)?.[1] ?? fn;
      if (!line.trimStart().startsWith("#") && PG_DUMP_RUN.test(line)) places.push(`${file} ${fn}`);
    }
  }
  return places;
}

/** A function of a script as the tests read it (parts inlined), up to its own closing brace. */
const fn = (file: string, name: string) => {
  const m = new RegExp(`^${name}\\(\\) \\{.*\\n[\\s\\S]*?\\n\\}\\n`, "m").exec(shellText(file));
  if (!m) throw new Error(`${name} not in ${file}`);
  return m[0];
};

describe("every pg_dump of the deploy scripts is sealed", () => {
  it("knows each place that runs pg_dump, and how it is sealed", () => {
    // A new place fails here: seal it (a pipe into a dump-seal-cli.js, or a file sealed in place before the
    // command ends, removed when it can't be), then add it with its check below.
    expect(dumpPlaces()).toEqual([
      // The move's export (on the old server, which has no console) and its backups before replacing a schema
      // (on the portal's server, a portal there): not part of this guard yet, sealing the move is a step of its own.
      "deploy/academy-move cmd_export",
      "deploy/academy-move db_backup",
      "deploy/maintenance.sh dump_schema",
      "deploy/update/build-tools.sh backup",
    ]);
  });

  it("pipes the dump before a migration into the console's CLI, never into a file", () => {
    const body = fn("deploy/update.sh", "backup");
    const line = body.split("\n").find((l) => PG_DUMP_RUN.test(l))!;
    expect(line).toMatch(
      /pg_dump" -Fc -n admin -n platform \| \(cd [^)]*&& node [^)]*dist\/dump-seal-cli\.js seal "\$file" -\)$/,
    );
    expect(line).not.toMatch(/ -f |>/);
    // Both sides of the pipe must succeed, and a failure leaves no file.
    expect(body).toContain('[ "${s[0]}" = 0 ] && [ "${s[1]}" = 0 ]');
    expect(body).toMatch(/\|\| \{ rm -f "\$file"; return 1; \}/);
  });

  it("seals the maintenance backup's dumps, with the console's key where no portal seals, or fails", () => {
    const seal = fn("deploy/maintenance.sh", "seal_file");
    expect(seal).toMatch(/console_seal_cli seal "\$f" "\$f\.plain"/);
    expect(seal).toMatch(/rm -f "\$f" "\$f\.plain"\n[^\n]*\n {2}return 1/);
    expect(seal).not.toMatch(/stays unsealed/);
    const backup = fn("deploy/maintenance.sh", "maintenance_backup");
    expect(backup).toMatch(/seal_file "\$file" \|\| \{ failed=/);
    expect(backup).toMatch(/AEF1 \| ACD1\) ;; \*\) rm -f "\$file"/);
    const restore = fn("deploy/maintenance.sh", "maintenance_restore");
    expect(restore).toMatch(/dump_schema [^\n]*"\$file" \|\| fail[^\n]*\n\s*seal_file "\$file" \|\| fail/);
  });
});

describe("the dump before a migration (deploy/update/build-tools.sh backup)", () => {
  const work = mkdtempSync(join(tmpdir(), "console-backup-"));
  afterAll(() => rmSync(work, { recursive: true, force: true }));
  // No "/" in its base64: Git Bash would take an environment value starting with one for a path.
  const key = Buffer.alloc(32, 7);

  /** backup run in bash: pg_dump a stand-in that prints `dump` and exits `dumpExit`; the release's CLI the real one. */
  function run(name: string, dump: string, dumpExit = 0, withKey = true) {
    const dir = join(work, name);
    const bin = join(dir, "bin");
    const cli = join(dir, "app/releases/c1/apps/api/dist");
    mkdirSync(bin, { recursive: true });
    mkdirSync(cli, { recursive: true });
    writeFileSync(join(bin, "pg_dump"), `#!/bin/sh\nprintf '%s' '${dump}'\nexit ${dumpExit}\n`, { mode: 0o755 });
    // The release's CLI: the sources' one, run with tsx from apps/api.
    writeFileSync(
      join(cli, "dump-seal-cli.js"),
      `const r = require("node:child_process").spawnSync(process.execPath, ["--import", "tsx", "src/dump-seal-cli.ts", ...process.argv.slice(2)], { cwd: ${JSON.stringify(apiDir)}, stdio: "inherit" });
process.exit(r.status ?? 1);
`,
    );
    const script = `${fn("deploy/update.sh", "backup")}
setting() { echo "postgres://academy_admin:pw@db:5432/academy"; }
log() { echo "== $*"; }
db_env() { shift; "$@"; }
env_file=/nonexistent APP_DIR="${unixPath(join(dir, "app"))}" BACKUP_DIR="${unixPath(join(dir, "backups"))}" pg_bin=""
node_env=()
last_backup=""
backup c1; echo "rc=$? last=$last_backup"`;
    const env: Record<string, string | undefined> = {
      ...process.env,
      PATH: `${unixPath(bin)}:${unixPath(dirname(process.execPath))}:${process.env.PATH}`,
    };
    delete env.CONSOLE_KMS_KEY;
    if (withKey) env.CONSOLE_KMS_KEY = key.toString("base64");
    const r = spawnSync(
      bash,
      ["-c", `PATH="${unixPath(bin)}:${unixPath(dirname(process.execPath))}:$PATH"; ${script}`],
      {
        encoding: "utf8",
        env,
      },
    );
    const backups = join(dir, "backups");
    return {
      out: `${r.stdout}${r.stderr}`,
      rc: /rc=(\d+)/.exec(r.stdout)?.[1],
      files: existsSync(backups) ? readdirSync(backups).map((f) => join(backups, f)) : [],
    };
  }

  it("seals pg_dump's output on its way into the backup folder", async () => {
    const r = run("sealed", "PGDMP the console schemas");
    expect(r.rc, r.out).toBe("0");
    expect(r.files).toHaveLength(1);
    const sealed = readFileSync(r.files[0]!);
    expect(sealed.subarray(0, 4).toString()).toBe("ACD1");
    expect(sealed.includes(Buffer.from("PGDMP"))).toBe(false);
    const parts: Buffer[] = [];
    for await (const p of Readable.from([sealed]).pipe(new DumpOpener(key))) parts.push(p as Buffer);
    expect(Buffer.concat(parts).toString()).toBe("PGDMP the console schemas");
    expect(r.out).toContain(`last=${unixPath(r.files[0]!)}`);
  });

  it("leaves no file and fails when pg_dump fails", () => {
    const r = run("dump-fails", "PGDMP half", 1);
    expect(r.rc).toBe("1");
    expect(r.files).toEqual([]);
  });

  it("refuses without the console's key: no dump at all, rather than an unsealed one", () => {
    const r = run("no-key", "PGDMP the console schemas", 0, false);
    expect(r.rc).toBe("1");
    expect(r.out).toMatch(/CONSOLE_KMS_KEY is not set: no dump is written/);
    expect(r.files).toEqual([]);
  });
});
