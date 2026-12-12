// Exercises “deploy/update.sh and git” with temporary directories.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { shellText, uiSource } from "./shell-text.js";

/*
 * deploy/update.sh, the same in the console, the portal and the website:
 * the operator pulls, update.sh never pulls. It compares with origin/main and stops when the checkout is behind
 * it or ahead of it, builds a <commit> of origin/main and leaves no detached HEAD. install.sh --update (Docker) does
 * the same with the checkout's HEAD: it never pulls or fetches either. The shared keys are files of
 * their own (deploy/keys.sh): a copy in admin.env is taken over, a missing one made, the copies go, a difference
 * stops the update, and the unit reads the files.
 */
const bash =
  process.platform === "win32" && existsSync("C:/Program Files/Git/bin/bash.exe")
    ? "C:/Program Files/Git/bin/bash.exe"
    : "bash";
const posix = (p: string) => p.replace(/\\/g, "/");
// A folder for PATH in bash (Git for Windows splits PATH at the colon of D:/).
const msys = (p: string) => p.replace(/^([A-Za-z]):/, (_m, d: string) => `/${d.toLowerCase()}`);
const repo = posix(fileURLToPath(new URL("../../../", import.meta.url)));
const update = shellText("deploy/update.sh");
const fn = (name: string) => {
  const m = new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, "m").exec(update);
  if (!m) throw new Error(`${name} not in update.sh`);
  return m[0];
};
const key = (n: number) => Buffer.alloc(32, n).toString("base64");

function run(script: string, env: Record<string, string> = {}) {
  const r = spawnSync(bash, ["-c", `${uiSource()}\n${script}`], {
    encoding: "utf8",
    env: { ...process.env, MSYS_NO_PATHCONV: "1", GIT_CONFIG_NOSYSTEM: "1", ...env },
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}`, stdout: r.stdout };
}

// --- Git --------------------------------------------------------------------------------------------

/** An origin with main, and a clone of it as the server's checkout. */
function checkout() {
  const dir = posix(mkdtempSync(join(tmpdir(), "update-git-")));
  const g = (cwd: string, ...args: string[]) => {
    const r = spawnSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", ...args],
      {
        cwd,
        encoding: "utf8",
      },
    );
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  mkdirSync(`${dir}/work`);
  g(`${dir}/work`, "init", "-q");
  const commit = (name: string) => {
    writeFileSync(`${dir}/work/${name}`, name);
    g(`${dir}/work`, "add", name);
    g(`${dir}/work`, "commit", "-q", "-m", `add ${name}`);
    return g(`${dir}/work`, "rev-parse", "HEAD");
  };
  const first = commit("a");
  g(dir, "clone", "-q", "--bare", "work", "origin.git");
  g(dir, "clone", "-q", "origin.git", "server");
  const push = () => g(`${dir}/work`, "push", "-q", `${dir}/origin.git`, "HEAD:main");
  return { dir, server: `${dir}/server`, g, commit, push, first };
}

/** deploy_target of update.sh in the checkout, then what it left: the commit and the checkout's HEAD after exit. */
function target(server: string, request = "") {
  const r = run(`
    set -euo pipefail
    fail() { printf '\\n!! %s\\n' "$*" >&2; exit 1; }
    dir='${server}'
    cd "$dir"
    repo_git() { git -c safe.directory="$dir" "$@"; }
    ${fn("deploy_target")}
    ${fn("back_to_branch")}
    deploy_target '${request}'
    echo "commit=$commit head=$(repo_git rev-parse HEAD)"
  `);
  return {
    ...r,
    after: spawnSync("git", ["-C", server, "symbolic-ref", "--short", "-q", "HEAD"], {
      encoding: "utf8",
    }).stdout.trim(),
  };
}

describe("deploy/update.sh and git", { timeout: 60_000 }, () => {
  it("deploys HEAD when it is origin/main's, and never pulls", () => {
    const t = checkout();
    const r = target(t.server);
    expect(r.status, r.out).toBe(0);
    expect(r.stdout).toContain(`commit=${t.first} head=${t.first}`);
    expect(update).not.toMatch(/\brepo_git (pull|reset|merge|rebase|checkout -B)(\s|$)/m);
  });

  it("stops when the checkout is behind origin/main: the operator pulls first", () => {
    const t = checkout();
    t.commit("b");
    t.commit("c");
    t.push();
    // What a git fetch (or a pull that couldn't fast-forward) left: origin/main ahead of HEAD.
    t.g(t.server, "fetch", "-q");
    const r = target(t.server);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("this checkout is 2 commits behind origin/main: git pull first");
    expect(t.g(t.server, "rev-parse", "HEAD")).toBe(t.first);
  });

  it("stops when HEAD has commits origin/main hasn't", () => {
    const t = checkout();
    writeFileSync(`${t.server}/x`, "x");
    t.g(t.server, "add", "x");
    t.g(t.server, "commit", "-q", "-m", "local");
    const r = target(t.server);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("HEAD isn't on origin/main");
  });

  it("builds a <commit> of origin/main and leaves the checkout on its branch", () => {
    const t = checkout();
    t.commit("b");
    t.push();
    t.g(t.server, "pull", "-q", "--ff-only");
    const r = target(t.server, t.first.slice(0, 12));
    expect(r.status, r.out).toBe(0);
    expect(r.stdout).toContain(`commit=${t.first} head=${t.first}`);
    // Back on main at its tip once the update ended: a later git pull works.
    expect(r.after).toBe("main");
    expect(t.g(t.server, "rev-parse", "HEAD")).not.toBe(t.first);
    // A commit that isn't on origin/main is refused.
    writeFileSync(`${t.server}/y`, "y");
    t.g(t.server, "add", "y");
    t.g(t.server, "commit", "-q", "-m", "local");
    const local = t.g(t.server, "rev-parse", "HEAD");
    t.g(t.server, "reset", "-q", "--hard", "HEAD~1");
    const s = target(t.server, local);
    expect(s.status).not.toBe(0);
    expect(s.out).toContain(`${local} isn't on origin/main`);
  });

  it("never fetches: it compares with origin/main as the last pull left it (the portal's ADR 0481)", () => {
    const t = checkout();
    t.commit("b");
    t.push();
    // origin has a newer main, but nobody pulled: HEAD is what the checkout's origin/main says.
    const r = target(t.server);
    expect(r.status, r.out).toBe(0);
    expect(r.stdout).toContain(`commit=${t.first} head=${t.first}`);
    expect(t.g(t.server, "rev-parse", "origin/main")).toBe(t.first);
    expect(update).not.toMatch(/\brepo_git fetch\b/);
  });

  it("says so and goes on without origin/main; refuses a checkout on no branch", () => {
    const t = checkout();
    t.g(t.server, "update-ref", "-d", "refs/remotes/origin/main");
    const r = target(t.server);
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain("no origin/main in this checkout to compare with: deploying the checkout as it is");
    t.g(t.server, "checkout", "-q", "--detach");
    const s = target(t.server);
    expect(s.status).not.toBe(0);
    expect(s.out).toContain("the checkout is on no branch");
  });

  it("says first what it deploys", () => {
    expect(update).toContain(`log "Deploying $(repo_git log -1 --format='%h %s' "$commit")"`);
    const main = fn("main");
    expect(main.indexOf('deploy_target "$request"')).toBeLessThan(main.indexOf("Deploying"));
    expect(main.indexOf("Deploying")).toBeLessThan(main.indexOf("grants_current"));
  });
});

// --- install.sh --update (Docker) and git -----------------------------------------------------------

const install = shellText("install.sh");
const installFn = (name: string) => {
  const m = new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, "m").exec(install);
  if (!m) throw new Error(`${name} not in install.sh`);
  return m[0];
};

/** docker_checkout of install.sh in the checkout, then the checkout's HEAD. */
function dockerCheckout(server: string) {
  return run(`
    set -euo pipefail
    fail() { printf '\\n!! %s\\n' "$*" >&2; exit 1; }
    warn() { printf '!! %s\\n' "$*"; }
    log() { printf '\\n== %s\\n' "$*"; }
    here='${server}'
    ${installFn("docker_checkout")}
    docker_checkout
    echo "head=$(git -c safe.directory='${server}' -C '${server}' rev-parse HEAD)"
  `);
}

describe("install.sh --update (Docker) and git: the operator pulls, --update never does", { timeout: 60_000 }, () => {
  it("deploys HEAD when it is origin/main's, without reaching origin (no credentials asked)", () => {
    const t = checkout();
    t.commit("b");
    t.push();
    // origin has a newer main, nobody pulled, and origin would ask for a login: --update takes the checkout as it is.
    t.g(t.server, "remote", "set-url", "origin", "https://git.invalid/needs-a-login.git");
    const r = dockerCheckout(t.server);
    expect(r.status, r.out).toBe(0);
    expect(r.stdout).toContain(`Deploying ${t.first.slice(0, 7)}`);
    expect(r.stdout).toContain(`head=${t.first}`);
    // It says the checkout is as the last pull left it, not that it is the newest.
    expect(r.stdout).toContain("as your last git pull left it");
    expect(t.g(t.server, "rev-parse", "origin/main")).toBe(t.first);
  });

  it("deploys what the operator's pull brought", () => {
    const t = checkout();
    const second = t.commit("b");
    t.push();
    t.g(t.server, "pull", "-q", "--ff-only");
    const r = dockerCheckout(t.server);
    expect(r.status, r.out).toBe(0);
    expect(r.stdout).toContain(`head=${second}`);
  });

  it("stops before anything changes when the checkout is behind origin/main: pull first", () => {
    const t = checkout();
    t.commit("b");
    t.commit("c");
    t.push();
    // A fetch without the merge: origin/main ahead of HEAD.
    t.g(t.server, "fetch", "-q");
    const r = dockerCheckout(t.server);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("this checkout is 2 commits behind origin/main as the last git pull or fetch saw it");
    expect(r.out).not.toContain("Deploying");
    expect(t.g(t.server, "rev-parse", "HEAD")).toBe(t.first);
  });

  it("stops when HEAD has commits origin/main hasn't, or the checkout is on no branch", () => {
    const t = checkout();
    t.g(t.server, "checkout", "-q", "--detach");
    const d = dockerCheckout(t.server);
    expect(d.status).not.toBe(0);
    expect(d.out).toContain("the checkout is on no branch");
    t.g(t.server, "checkout", "-q", "main");
    writeFileSync(`${t.server}/x`, "x");
    t.g(t.server, "add", "x");
    t.g(t.server, "commit", "-q", "-m", "local");
    const r = dockerCheckout(t.server);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("HEAD isn't on origin/main");
  });

  it("says so and goes on without origin/main", () => {
    const t = checkout();
    t.g(t.server, "update-ref", "-d", "refs/remotes/origin/main");
    const r = dockerCheckout(t.server);
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain("no origin/main in this checkout to compare with: deploying the checkout as it is");
  });

  it("checks the checkout first, and no git command of --update pulls, fetches or moves the branch", () => {
    const update = installFn("docker_update");
    expect(update.indexOf("docker_checkout")).toBeGreaterThan(0);
    expect(update.indexOf("docker_checkout")).toBeLessThan(update.indexOf("sync_portal_settings"));
    expect(update).not.toMatch(/^\s*git\b/m);
    expect(installFn("docker_checkout")).not.toMatch(/"\$\{git\[@\]\}" (pull|fetch|merge|reset|checkout)(\s|$)/m);
  });
});

// --- The shared keys --------------------------------------------------------------------------------

function keysMachine(envText: string) {
  const dir = posix(mkdtempSync(join(tmpdir(), "update-keys-")));
  mkdirSync(`${dir}/systemd`);
  writeFileSync(`${dir}/admin.env`, envText);
  writeFileSync(
    `${dir}/systemd/academy-admin-api.service`,
    `[Service]\nUser=academy-admin\nEnvironmentFile=${dir}/admin.env\nExecStart=/usr/bin/node dist/main.js\n`,
  );
  mkdirSync(`${dir}/bin`);
  writeFileSync(`${dir}/bin/systemctl`, `#!/bin/bash\necho "systemctl $*" >> "${dir}/calls"\n`);
  chmodSync(`${dir}/bin/systemctl`, 0o755);
  const shell = (body: string) =>
    run(
      `
      set -euo pipefail
      export PATH='${msys(dir)}/bin':"$PATH"
      fail() { printf '\\n!! %s\\n' "$*" >&2; exit 1; }
      . '${repo}deploy/lib.sh'
      env_file='${dir}/admin.env'
      ${fn("unit_key_files")}
      ${body}
    `,
      { ACADEMY_KEYS_DIR: `${dir}/keys`, ACADEMY_SYSTEMD_DIR: `${dir}/systemd` },
    );
  const file = (name: string) => (existsSync(`${dir}/${name}`) ? readFileSync(`${dir}/${name}`, "utf8") : "");
  return { dir, shell, file };
}

describe("deploy/update.sh and the shared keys", { timeout: 60_000 }, () => {
  it("takes the copies in admin.env over into their files, then removes them", () => {
    const m = keysMachine(
      `NODE_ENV=production\n# The console's key for the secrets it seals for the portal; the portal takes it over (install.sh 2026-11-01).\nCONSOLE_KMS_KEY=${key(1)}\n# The key of the platform's mail secrets (ADR 0003); the portal and the website take it over (2026-11-02).\nMAIL_SETTINGS_KEY=${key(2)}\nPORT=4100\n`,
    );
    const r = m.shell('rc=0; make_keys "$env_file" || rc=$?; echo "rc=$rc"');
    expect(r.status, r.out).toBe(0);
    expect(r.stdout).toContain("rc=1");
    expect(m.file("keys/console-kms-key.env")).toContain(`\nCONSOLE_KMS_KEY=${key(1)}\n`);
    expect(m.file("keys/mail-settings-key.env")).toContain(`\nMAIL_SETTINGS_KEY=${key(2)}\n`);
    // No key in the settings after the update, and no note about them either.
    expect(m.file("admin.env")).toBe("NODE_ENV=production\nPORT=4100\n");
    expect(r.out).not.toContain(key(1));
    expect(r.out).not.toContain(key(2));
  });

  it("makes only what is missing, and takes an older portal's CONSOLE_KMS_KEY once", () => {
    const m = keysMachine("PORT=4100\n");
    writeFileSync(`${m.dir}/api.env`, `CONSOLE_KMS_KEY=${key(3)}\n`);
    const r = m.shell(`rc=0; make_keys "$env_file" '${m.dir}/api.env' || rc=$?; echo "rc=$rc"`);
    expect(r.status, r.out).toBe(0);
    expect(r.stdout).toContain("rc=0");
    expect(m.file("keys/console-kms-key.env")).toContain(`CONSOLE_KMS_KEY=${key(3)}\n`);
    const mail = /^MAIL_SETTINGS_KEY=(.*)$/m.exec(m.file("keys/mail-settings-key.env"))?.[1] ?? "";
    expect(Buffer.from(mail, "base64")).toHaveLength(32);
    expect(r.out).toContain("MAIL_SETTINGS_KEY: made in");
    expect(r.out).not.toContain(mail);
    // The portal's settings are only read.
    expect(m.file("api.env")).toBe(`CONSOLE_KMS_KEY=${key(3)}\n`);
    // A second run makes nothing.
    const again = m.shell('rc=0; make_keys "$env_file" || rc=$?; echo "rc=$rc"');
    expect(again.stdout).toContain("rc=1");
    expect(m.file("keys/mail-settings-key.env")).toContain(mail);
  });

  it("stops on a copy that differs from its file and changes nothing", () => {
    const m = keysMachine(`CONSOLE_KMS_KEY=${key(4)}\n`);
    mkdirSync(`${m.dir}/keys`);
    writeFileSync(`${m.dir}/keys/console-kms-key.env`, `CONSOLE_KMS_KEY=${key(5)}\n`);
    const r = m.shell('rc=0; make_keys "$env_file" || rc=$?; echo "rc=$rc"');
    expect(r.stdout).toContain("rc=2");
    expect(r.out).toContain("differs from");
    expect(m.file("admin.env")).toBe(`CONSOLE_KMS_KEY=${key(4)}\n`);
    expect(m.file("keys/console-kms-key.env")).toBe(`CONSOLE_KMS_KEY=${key(5)}\n`);
    expect(existsSync(`${m.dir}/keys/mail-settings-key.env`)).toBe(false);
    // update.sh stops on it before it builds.
    expect(fn("main")).toMatch(/\*\) fail "the shared keys \(above\): the update stops before it changes anything" ;;/);
  });

  it("never replaces a value that isn't a key", () => {
    const m = keysMachine("MAIL_SETTINGS_KEY=short\n");
    const r = m.shell('rc=0; make_keys "$env_file" || rc=$?; echo "rc=$rc"');
    expect(r.stdout).toContain("rc=2");
    expect(m.file("admin.env")).toBe("MAIL_SETTINGS_KEY=short\n");
    // Nothing made either: it stops before.
    expect(existsSync(`${m.dir}/keys/console-kms-key.env`)).toBe(false);
  });

  it("puts the key files into the unit after admin.env, once, and reloads systemd", () => {
    const m = keysMachine("PORT=4100\n");
    let r = m.shell("unit_key_files");
    expect(r.status, r.out).toBe(0);
    const unit = m.file("systemd/academy-admin-api.service");
    expect(unit).toBe(
      `[Service]\nUser=academy-admin\nEnvironmentFile=${m.dir}/admin.env\nEnvironmentFile=${m.dir}/keys/console-kms-key.env\nEnvironmentFile=${m.dir}/keys/mail-settings-key.env\nExecStart=/usr/bin/node dist/main.js\n`,
    );
    expect(m.file("calls")).toBe("systemctl daemon-reload\n");
    r = m.shell("unit_key_files");
    expect(r.status, r.out).toBe(0);
    expect(m.file("systemd/academy-admin-api.service")).toBe(unit);
    expect(m.file("calls")).toBe("systemctl daemon-reload\n");
    // A unit that doesn't read admin.env isn't guessed at.
    writeFileSync(`${m.dir}/systemd/academy-admin-api.service`, "[Service]\nExecStart=/bin/true\n");
    expect(m.shell("unit_key_files").status).not.toBe(0);
  });

  it("patches the unit before it drops the copies, and hands the key files to every node it starts", () => {
    const main = fn("main");
    expect(main.indexOf("unit_key_files ||")).toBeGreaterThan(0);
    expect(main.indexOf("unit_key_files ||")).toBeLessThan(main.indexOf('make_keys "$env_file"'));
    expect(main.indexOf('make_keys "$env_file"')).toBeLessThan(main.indexOf("build ||"));
    expect(update).not.toMatch(/node --env-file="\$env_file"/);
    expect(update.match(/node "\$\{node_env\[@\]\}"/g)?.length).toBeGreaterThanOrEqual(6);
    expect(update).not.toMatch(/\bmail_key\b/);
    const m = keysMachine("");
    expect(m.shell('node_env_files "$env_file"').stdout).toBe(
      `--env-file=${m.dir}/admin.env\n--env-file-if-exists=${m.dir}/keys/console-kms-key.env\n--env-file-if-exists=${m.dir}/keys/mail-settings-key.env\n`,
    );
  });

  it("install.sh makes the keys with key_set and writes the unit with the key files", () => {
    const install = shellText("install.sh");
    expect(install).toContain('make_keys "$ENV_FILE" "$PORTAL_ENV"');
    expect(install).not.toMatch(/\bconsole_key\b|\bmail_key\b/);
    expect(install).toMatch(
      /EnvironmentFile=\$ENV_FILE\nEnvironmentFile=\$\(key_file CONSOLE_KMS_KEY\)\nEnvironmentFile=\$\(key_file MAIL_SETTINGS_KEY\)\n/,
    );
  });
});
