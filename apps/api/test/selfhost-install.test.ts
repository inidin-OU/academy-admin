/**
 * What a self-hoster's installation and update rely on, each function of install.sh, deploy/update.sh and
 * deploy/maintenance.sh run in bash with stand-ins: the PostgreSQL client that fits the database server, the
 * official time switched off in the deploy settings, the shared keys of a Docker console, and where the portal's
 * Docker installation is.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { shellText, uiSource } from "./shell-text.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
/** A function of a script, as it is there (several lines up to a closing brace of its own, or one line). */
const fn = (file: string, name: string) => {
  const text = shellText(file);
  const m =
    new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, "m").exec(text) ??
    new RegExp(`^${name}\\(\\) \\{.*\\}$`, "m").exec(text);
  if (!m) throw new Error(`${name} not in ${file}`);
  return m[0];
};
const bash =
  process.platform === "win32" && existsSync("C:/Program Files/Git/bin/bash.exe")
    ? "C:/Program Files/Git/bin/bash.exe"
    : "bash";
const posix = (p: string) => p.replace(/\\/g, "/");
/** A folder as bash writes it in its PATH (Git Bash: /c/…). */
const unixPath = (p: string) => posix(p).replace(/^([A-Za-z]):/, (_m, d: string) => `/${d.toLowerCase()}`);

function run(script: string) {
  const r = spawnSync(bash, ["-c", `${uiSource()}\n${script}`], { encoding: "utf8" });
  return { out: `${r.stdout}${r.stderr}`, rc: /rc=(\d+)/.exec(r.stdout)?.[1] };
}

function stand(file: string, body: string) {
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}

/** Folders of PostgreSQL clients as Debian and the PGDG RPMs lay them out, each with its pg_dump and psql. */
function clients(dir: string, versions: number[]) {
  return versions.map((v) => {
    const d = posix(join(dir, `pg${v}`, "bin"));
    mkdirSync(d, { recursive: true });
    stand(`${d}/pg_dump`, `echo "pg_dump (PostgreSQL) ${v}.4"`);
    stand(`${d}/psql`, 'echo "$SERVER_NUM"');
    return d;
  });
}

describe("the PostgreSQL client for the database server (deploy/update.sh pg_client)", () => {
  function setUp(versions: number[], onPath: number | null) {
    const dir = mkdtempSync(join(tmpdir(), "pg-client-"));
    const dirs = clients(dir, versions);
    const bin = join(dir, "path");
    mkdirSync(bin);
    stand(join(bin, "psql"), 'echo "$SERVER_NUM"');
    if (onPath !== null) stand(join(bin, "pg_dump"), `echo "pg_dump (PostgreSQL) ${onPath}.1"`);
    const go = (server: string) =>
      run(
        [
          fn("deploy/update.sh", "pg_client"),
          fn("deploy/update.sh", "pg_major"),
          `setting() { echo postgres://academy_admin:x@db:5432/academy; }`,
          // The connection's settings aren't what is tested: the command runs as it is.
          `db_env() { shift; "$@"; }`,
          `export SERVER_NUM=${server} PATH="${unixPath(bin)}:/usr/bin:/bin"`,
          `ACADEMY_PG_DIRS="${dirs.join(" ")} ${posix(dir)}/none/bin" env_file=x`,
          `pg_client`,
          `echo "rc=$? bin=$pg_bin"`,
        ].join("\n"),
      );
    return { dirs, go };
  }

  it("takes the newest client of the server's version or later, from its own folder", () => {
    const s = setUp([15, 17], 15);
    const r = s.go("170005");
    expect(r.rc).toBe("0");
    expect(r.out).toContain(`bin=${s.dirs[1]}`);
    expect(r.out).toContain("pg_dump 17");
    expect(r.out).toContain("PostgreSQL 17");
  });

  it("stops before the build when only an older pg_dump is here, and names the package", () => {
    const s = setUp([15], 16);
    const r = s.go("170002");
    expect(r.rc).toBe("1");
    expect(r.out).toContain("PostgreSQL 17");
    expect(r.out).toContain("postgresql-client-17");
    expect(r.out).toContain("postgresql17");
  });

  it("takes the pg_dump on the PATH when it is new enough and no folder is", () => {
    const s = setUp([], 18);
    const r = s.go("170002");
    expect(r.rc).toBe("0");
    expect(r.out).toMatch(/bin=$/m);
    expect(run(`${fn("deploy/update.sh", "pg_major")}\npg_major /no/such/pg_dump; echo "rc=$?"`).rc).toBe("1");
  });

  it("stops when the server says no version", () => {
    const r = setUp([17], null).go("");
    expect(r.rc).toBe("1");
    expect(r.out).toContain("no version");
  });
});

describe("the client tools of the maintenance backup (deploy/maintenance.sh pg_tool)", () => {
  it("dumps with the client of the server's version, and stops without one", () => {
    const dir = mkdtempSync(join(tmpdir(), "pg-tool-"));
    const dirs = clients(dir, [15, 17]);
    // An older pg_dump on the PATH, whatever this machine has there.
    const bin = join(dir, "path");
    mkdirSync(bin);
    stand(join(bin, "pg_dump"), 'echo "pg_dump (PostgreSQL) 16.2"');
    const go = (server: string, tool: string, only = dirs) =>
      run(
        [
          fn("deploy/maintenance.sh", "url_part"),
          "declare -A pg_dir_of=()",
          fn("deploy/maintenance.sh", "pg_tool"),
          `db_env() { shift 2; "$@"; }`,
          `export SERVER_NUM=${server} PATH="${unixPath(bin)}:/usr/bin:/bin"`,
          `ACADEMY_PG_DIRS="${only.join(" ")}"`,
          `pg_tool postgres://u:p@db:5432/academy "" ${tool}`,
          `echo "rc=$? tool=$pg_tool_path"`,
        ].join("\n"),
      );
    expect(go("170005", "pg_dump").out).toContain(`tool=${dirs[1]}/pg_dump`);
    expect(go("170005", "pg_restore").rc).toBe("1"); // the stand-in folder has no pg_restore
    expect(go("170005", "psql").out).toContain(`tool=${dirs[1]}/psql`);
    const old = go("170005", "pg_dump", [dirs[0]!]);
    expect(old.rc).toBe("1");
    expect(old.out).toContain("postgresql-client-17");
    expect(go("150003", "pg_dump", [dirs[0]!]).out).toContain(`tool=${dirs[0]}/pg_dump`);
  });
});

describe("the official time, switched in the deploy settings (deploy/update.sh official_time)", () => {
  function setUp() {
    const dir = posix(mkdtempSync(join(tmpdir(), "official-time-")));
    mkdirSync(`${dir}/deploy`);
    writeFileSync(`${dir}/deploy/time.conf`, "OFFICIAL_TIME=on\n");
    stand(`${dir}/deploy/install-time.sh`, `echo installed >> "${dir}/calls"`);
    writeFileSync(`${dir}/official-time.sources`, "server ptbtime1.ptb.de iburst nts\n");
    const go = (env: string) =>
      run(
        [
          fn("deploy/update.sh", "official_time"),
          `log() { printf '== %s\\n' "$*"; }`,
          `chronyc() { echo "chronyc $*" >> "${dir}/calls"; }`,
          `systemctl() { echo "systemctl $*" >> "${dir}/calls"; }`,
          `ACADEMY_TIME_SOURCES="${dir}/official-time.sources" ${env}`,
          `official_time "${dir}"`,
          `echo "rc=$?"`,
        ].join("\n"),
      );
    const calls = () => (existsSync(`${dir}/calls`) ? readFileSync(`${dir}/calls`, "utf8") : "");
    return { dir, go, calls };
  }

  it("follows deploy/time.conf when the deploy settings don't say", () => {
    const s = setUp();
    expect(s.go("").rc).toBe("0");
    expect(s.calls()).toBe("installed\n");
  });

  it("is off with ACADEMY_OFFICIAL_TIME=off, and takes the sources it added out again", () => {
    const s = setUp();
    const r = s.go("ACADEMY_OFFICIAL_TIME=off");
    expect(r.rc).toBe("0");
    expect(r.out).toContain("taken out");
    expect(s.calls()).toBe("chronyc reload sources\n");
    expect(existsSync(`${s.dir}/official-time.sources`)).toBe(false);
    expect(s.go("ACADEMY_OFFICIAL_TIME=off").out).not.toContain("taken out");
    expect(s.calls()).toBe("chronyc reload sources\n");
  });

  it("says so when the setting is neither on nor off, and follows the file", () => {
    const s = setUp();
    expect(s.go("ACADEMY_OFFICIAL_TIME=maybe").out).toContain("on or off");
    expect(s.calls()).toBe("installed\n");
  });
});

describe("the shared keys of a Docker console (install.sh docker_keys)", () => {
  const KMS = Buffer.alloc(32, 1).toString("base64");
  const MAIL = Buffer.alloc(32, 2).toString("base64");
  const OTHER = Buffer.alloc(32, 3).toString("base64");

  function setUp(portal: string, adminBefore = "NODE_ENV=production\n") {
    const dir = posix(mkdtempSync(join(tmpdir(), "docker-keys-")));
    writeFileSync(`${dir}/api.env`, portal);
    writeFileSync(`${dir}/admin.env`, adminBefore);
    const go = () =>
      run(
        [
          `export ACADEMY_KEYS_DIR="${dir}/keys"`,
          `. "${posix(join(root, "deploy/keys.sh"))}"`,
          `warn() { printf '!! %s\\n' "$*"; }`,
          `portal_docker() { true; }`,
          fn("install.sh", "docker_keys"),
          `ADMIN_ENV="${dir}/admin.env" PORTAL_ENV="${dir}/api.env"`,
          `docker_keys`,
          `echo "rc=$?"`,
        ].join("\n"),
      );
    const admin = () => readFileSync(`${dir}/admin.env`, "utf8");
    return { go, admin };
  }
  const value = (text: string, name: string) => new RegExp(`^${name}=(.*)$`, "m").exec(text)?.[1];

  it("takes the portal's keys into the console's settings", () => {
    const s = setUp(`CONSOLE_KMS_KEY=${KMS}\nMAIL_SETTINGS_KEY=${MAIL}\n`);
    const r = s.go();
    expect(r.rc).toBe("0");
    expect(value(s.admin(), "CONSOLE_KMS_KEY")).toBe(KMS);
    expect(value(s.admin(), "MAIL_SETTINGS_KEY")).toBe(MAIL);
    expect(r.out).not.toContain("!!");
    // A second run changes nothing.
    const before = s.admin();
    expect(s.go().rc).toBe("1");
    expect(s.admin()).toBe(before);
  });

  it("makes a key the portal hasn't, and says the portal needs the same", () => {
    const s = setUp(`CONSOLE_KMS_KEY=${KMS}\n`);
    const r = s.go();
    const mail = value(s.admin(), "MAIL_SETTINGS_KEY")!;
    expect(Buffer.from(mail, "base64")).toHaveLength(32);
    expect(mail).not.toBe(KMS);
    expect(r.out).toMatch(/!! made MAIL_SETTINGS_KEY .*the portal has none/);
    expect(r.out).not.toContain(mail);
  });

  it("leaves a key that differs from the portal's as it is, with a warning", () => {
    const s = setUp(`CONSOLE_KMS_KEY=${KMS}\nMAIL_SETTINGS_KEY=${MAIL}\n`, `CONSOLE_KMS_KEY=${OTHER}\n`);
    const r = s.go();
    expect(r.out).toMatch(/!! CONSOLE_KMS_KEY in .* differs from the portal's/);
    expect(value(s.admin(), "CONSOLE_KMS_KEY")).toBe(OTHER);
    expect(value(s.admin(), "MAIL_SETTINGS_KEY")).toBe(MAIL);
  });
});

describe("where the portal's Docker installation is (install.sh find_portal_dir)", () => {
  function setUp(withPortal: boolean) {
    const dir = posix(mkdtempSync(join(tmpdir(), "portal-dir-")));
    const checkout = `${dir}/my portal`;
    mkdirSync(`${checkout}/deploy/docker`, { recursive: true });
    if (withPortal) {
      writeFileSync(`${checkout}/deploy/docker/.env`, "COMPOSE_PROJECT_NAME=academy-portal\n");
      writeFileSync(`${checkout}/deploy/docker/api.env`, "NODE_ENV=production\n");
    }
    mkdirSync(`${dir}/bin`);
    // The console's own project and the portal's, as docker ps lists their containers' folders.
    stand(
      `${dir}/bin/docker`,
      `case "$*" in *project=academy-portal*) echo "${checkout}/deploy/docker" ;; *) printf '%s\\n' "${dir}/admin/docker" "${checkout}/deploy/docker" ;; esac`,
    );
    const go = (env = "") =>
      run(
        [
          fn("install.sh", "find_portal_dir"),
          `export PATH="${unixPath(`${dir}/bin`)}:$PATH"`,
          env,
          `find_portal_dir`,
          `echo "rc=$? dir=$PORTAL_DIR"`,
        ].join("\n"),
      );
    return { checkout, go };
  }

  it("finds the checkout of the portal's Docker Compose project", () => {
    const s = setUp(true);
    const r = s.go();
    expect(r.out).toContain(`dir=${s.checkout}\n`);
    expect(r.out).toContain("its Docker Compose project");
  });

  it("keeps a PORTAL_DIR given, and falls back to the portal installer's default", () => {
    expect(setUp(true).go("PORTAL_DIR=/srv/elsewhere").out).toContain("dir=/srv/elsewhere\n");
    expect(setUp(false).go().out).toContain("dir=/srv/Academy-portal\n");
  });
});

describe("the CI's test switch (install.sh ci_test_guard)", () => {
  const guardFn = fn("install.sh", "ci_test_guard");
  const guard = (env: Record<string, string>) => {
    const clean: NodeJS.ProcessEnv = { ...process.env };
    for (const name of ["GITEA_ACTIONS", "GITHUB_ACTIONS", "INSTALL_CI_TEST", "ACADEMY_INSTALL_CI_TEST"])
      delete clean[name];
    const script = [
      "warn() { printf '!! %s\n' \"$*\" >&2; }",
      "fail() { printf '!! %s\n' \"$*\" >&2; exit 1; }",
      'CI_TEST=""',
      guardFn,
      'ci_test_guard; echo "on=$CI_TEST"; bash -c \'echo "child=${INSTALL_CI_TEST-}${ACADEMY_INSTALL_CI_TEST-}"\'',
    ].join("\n");
    return spawnSync(bash, ["-c", script], { encoding: "utf8", env: { ...clean, ...env }, input: "" });
  };

  it("takes the answer and the CI's environment together, on Gitea's runners or on GitHub's", () => {
    expect(guard({}).stdout).toContain("on=\n");
    for (const runner of ["GITEA_ACTIONS", "GITHUB_ACTIONS"]) {
      const all = guard({ INSTALL_CI_TEST: "yes", ACADEMY_INSTALL_CI_TEST: "1", [runner]: "true" });
      expect(all.status, runner).toBe(0);
      expect(all.stdout, runner).toContain("on=1");
      // Out of the environment at once: nothing the installer starts later inherits it.
      expect(all.stdout, runner).toContain("child=\n");
    }
  });

  it("stops at one half without the other, and at a runner's mark that isn't exactly true", () => {
    const halves: Record<string, string>[] = [
      { INSTALL_CI_TEST: "yes" },
      { INSTALL_CI_TEST: "yes", ACADEMY_INSTALL_CI_TEST: "1" },
      { ACADEMY_INSTALL_CI_TEST: "1", GITEA_ACTIONS: "true" },
      { ACADEMY_INSTALL_CI_TEST: "1", GITHUB_ACTIONS: "true" },
      { INSTALL_CI_TEST: "yes", GITHUB_ACTIONS: "true" },
      { INSTALL_CI_TEST: "1", ACADEMY_INSTALL_CI_TEST: "1", GITHUB_ACTIONS: "true" },
      { INSTALL_CI_TEST: "yes", ACADEMY_INSTALL_CI_TEST: "1", GITHUB_ACTIONS: "1" },
      { INSTALL_CI_TEST: "yes", ACADEMY_INSTALL_CI_TEST: "1", GITEA_ACTIONS: "yes", GITHUB_ACTIONS: "false" },
    ];
    for (const env of halves) {
      const r = guard(env);
      expect(r.status, JSON.stringify(env)).not.toBe(0);
      expect(r.stderr, JSON.stringify(env)).toMatch(/the CI's end-to-end test only/);
    }
  });
});
