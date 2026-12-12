/**
 * `install.sh --db-setup`: the database setup, and questions about the
 * database only, the same as in the portal's and the website's installers. The questions are deploy/db/ask.sh,
 * and every answer goes through deploy/answers.sh; both exist in all three repositories byte for byte (the
 * portal's installer-e2e.sh compares them). A second run's defaults are the first one's answers
 * (/etc/academy/answers.env), else what the console's own settings say, else the portal's.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { shellText } from "./shell-text.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const posix = (p: string) => p.replace(/\\/g, "/");
const read = (p: string) => readFileSync(`${root}${p}`, "utf8").replace(/\r\n/g, "\n");
const bash =
  process.platform === "win32" && existsSync("C:/Program Files/Git/bin/bash.exe")
    ? "C:/Program Files/Git/bin/bash.exe"
    : "bash";
const repo = posix(root);

/** The questions asked, in order, with the answers given by the environment where there are any. */
function asked(env: Record<string, string> = {}) {
  const script = `
    answer() { echo "ask $1"; local v=\${!1:-\${3:-x}}; printf -v "$1" '%s' "$v"; export "$1"; }
    fail() { echo "fail $*" >&2; exit 1; }
    . '${repo}deploy/db/ask.sh'
    db_client() { :; }
    db_questions
    echo "ca=$DB_SSL_CA_FILE/$DB_CA_FILE"
    echo "sslmode=$DB_SSLMODE"
  `;
  const r = spawnSync(bash, ["-c", script], {
    encoding: "utf8",
    env: { ...process.env, ...env, MSYS_NO_PATHCONV: "1" },
  });
  return { status: r.status, lines: r.stdout.split("\n").filter(Boolean), err: r.stderr };
}

describe("deploy/db/ask.sh", () => {
  it("asks about the database and nothing else, no role either", () => {
    const r = asked({ DB_HOST: "localhost", DB_SSLMODE: "require" });
    expect(r.status, r.err).toBe(0);
    expect(r.lines.filter((l) => l.startsWith("ask "))).toEqual([
      "ask DB_HOST",
      "ask DB_PORT",
      "ask DB_NAME",
      "ask DB_SSLMODE",
      "ask DB_ADMIN_USER",
    ]);
    const text = read("deploy/db/ask.sh");
    // No question of the application: no module, mail, domain, data folder, nginx, certificate, team, role.
    expect(text.replace(/^#.*$/gm, "")).not.toMatch(
      /MODULES|MAIL|DOMAIN|HOST_NAME|DATA_DIR|nginx|CERT|ADMIN_FIRST|ROLES_FILE|PORTAL_DB_ROLE|db_role_questions/,
    );
  });

  it("asks for the CA file with verify-full only, from either name and from the installer's default", () => {
    const ca = posix(join(mkdtempSync(join(tmpdir(), "ask-ca-")), "ca.pem"));
    writeFileSync(ca, "CA");
    const full = { DB_SSLMODE: "verify-full" };
    expect(asked({ ...full, DB_SSL_CA_FILE: ca }).lines).toContain(`ca=${ca}/${ca}`);
    expect(asked({ ...full, DB_CA_FILE: ca }).lines).toContain(`ca=${ca}/${ca}`);
    expect(asked({ ...full, DB_DEFAULT_CA_FILE: ca }).lines).toContain("ask DB_SSL_CA_FILE");
    expect(asked({ ...full, DB_DEFAULT_CA_FILE: ca }).lines).toContain(`ca=${ca}/${ca}`);
    expect(asked({ DB_HOST: "localhost", DB_SSLMODE: "require" }).lines).not.toContain("ask DB_SSL_CA_FILE");
    // The TLS the installer knows is the default, for a database on this machine.
    expect(asked({ DB_HOST: "127.0.0.1", DB_DEFAULT_SSLMODE: "disable" }).lines).toContain("sslmode=disable");
  });

  it("takes only verify-full for a database on another machine (portal ADR 0615)", () => {
    for (const mode of ["require", "disable"]) {
      const r = asked({ DB_HOST: "10.0.0.5", DB_SSLMODE: mode });
      expect(r.status).not.toBe(0);
      expect(r.err).toContain(
        `DB_SSLMODE=${mode}: the database server 10.0.0.5 is another machine, so only verify-full`,
      );
    }
    // Its default there is verify-full, whatever the installer knew before.
    const ca = posix(join(mkdtempSync(join(tmpdir(), "ask-ca-")), "ca.pem"));
    writeFileSync(ca, "CA");
    const r = asked({ DB_HOST: "10.0.0.5", DB_DEFAULT_SSLMODE: "require", DB_SSL_CA_FILE: ca });
    expect(r.lines).toContain("sslmode=verify-full");
  });
});

describe("install.sh --db-setup", { timeout: 60_000 }, () => {
  const install = shellText("install.sh");
  const fn = (name: string) => {
    const m = new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, "m").exec(install);
    if (!m) throw new Error(`${name} not in install.sh`);
    return m[0];
  };

  it("runs the database setup after the database questions, before the long ones", () => {
    expect(install).toContain('. "$here/deploy/db/ask.sh"');
    expect(install).toContain('. "$here/deploy/answers.sh"');
    expect(install).toMatch(/if \[ -n "\$db_only" \]; then db_setup_only; exit 0; fi\n {2}ask_everything\n/);
    const only = fn("db_setup_only");
    expect(only).toContain("db_questions");
    expect(only).not.toMatch(
      /ask_everything|ask_data_dir|ask_network|ADMIN_HOST|CERT_EMAIL|AUTO_UPDATES|ADMIN_FIRST_EMAIL|PORTAL_DB_ROLE/,
    );
    expect(only.indexOf("db_questions")).toBeLessThan(only.indexOf("db_setup\n"));
    // Its own answer() and maybe() are gone: deploy/answers.sh's count, the same in every installer.
    expect(install).not.toMatch(/^answer\(\) \{/m);
    expect(install).not.toMatch(/^maybe\(\) \{/m);
    expect(install).not.toMatch(/db_role_questions/);
  });

  it("does nothing but the database: no mail import, no application work", () => {
    const setup = fn("db_setup");
    expect(setup).toContain('"$here/deploy/db/setup.sh" "$ENV_FILE"');
    expect(setup).not.toMatch(/mail-import|node |units|nginx/);
    // The full installation asks the same database questions.
    expect(fn("ask_everything")).toContain("db_questions");
  });

  it("takes --answers more than once", () => {
    expect(install).toContain('--answers) answers+=("${2:?--answers needs a file}"); shift ;;');
    expect(install).toMatch(/for file in "\$\{answers\[@\]\}"; do/);
  });

  /** db_setup_only of install.sh with the real ask.sh and answers.sh; db_setup only says what it was given. */
  function dbSetup(t: { dir: string }, env: Record<string, string> = {}) {
    const script = `
      set -euo pipefail
      fail() { echo "fail $*" >&2; exit 1; }
      . '${repo}deploy/lib.sh'
      . '${repo}deploy/answers.sh'
      eval "orig_$(declare -f answer)"
      eval "orig_$(declare -f maybe)"
      answer() { echo "ask $1"; orig_answer "$@"; }
      maybe() { echo "ask $1"; orig_maybe "$@"; }
      db_questions() { . '${repo}deploy/db/ask.sh'; db_client() { :; }; db_questions; }
      db_setup() { echo "setup $DB_HOST:$DB_PORT/$DB_NAME $DB_SSLMODE ca=$DB_SSL_CA_FILE admin=$DB_ADMIN_USER role=$PORTAL_DB_ROLE"; }
      ${fn("db_defaults")}
      ${fn("db_setup_only")}
      db_setup_only
    `;
    const r = spawnSync(bash, ["-c", script], {
      encoding: "utf8",
      env: {
        ...process.env,
        MSYS_NO_PATHCONV: "1",
        CONFIG_DIR: `${t.dir}/admin`,
        PORTAL_ENV: `${t.dir}/api.env`,
        ACADEMY_PORTAL_DB_ENV: `${t.dir}/portal-database.env`,
        ACADEMY_ANSWERS_FILE: `${t.dir}/answers.env`,
        ACADEMY_KEYS_DIR: `${t.dir}/keys`,
        ...env,
      },
    });
    return {
      status: r.status,
      asked: r.stdout.split("\n").filter((l) => l.startsWith("ask ")),
      setup: r.stdout.split("\n").find((l) => l.startsWith("setup ")) ?? "",
      out: `${r.stdout}${r.stderr}`,
    };
  }

  function machine() {
    const dir = posix(mkdtempSync(join(tmpdir(), "db-setup-")));
    mkdirSync(`${dir}/admin`);
    writeFileSync(
      `${dir}/admin/admin.env`,
      `DATABASE_URL=postgres://academy_admin:pw@10.0.0.5:6432/acad?sslmode=require\nCORE_DATABASE_URL=postgres://academy_admin_core:pw@10.0.0.5:6432/acad?sslmode=require\nDATABASE_SSL_CA_FILE=${dir}/ca.pem\n`,
    );
    writeFileSync(`${dir}/ca.pem`, "CA");
    writeFileSync(`${dir}/api.env`, "DATABASE_URL=postgres://portal_owner:pw@10.0.0.99:5432/other\n");
    return { dir };
  }

  it("asks only the database questions, with the console's own settings as the defaults", () => {
    const t = machine();
    const r = dbSetup(t);
    expect(r.status, r.out).toBe(0);
    expect(r.asked).toEqual([
      "ask DB_HOST",
      "ask DB_PORT",
      "ask DB_NAME",
      "ask DB_SSLMODE",
      "ask DB_SSL_CA_FILE",
      "ask DB_ADMIN_USER",
    ]);
    // Its own DATABASE_URL first, not the portal's; the portal's role from the portal's DATABASE_URL, not asked.
    // Another machine with a CA: verify-full (portal ADR 0615).
    expect(r.setup).toBe(`setup 10.0.0.5:6432/acad verify-full ca=${t.dir}/ca.pem admin=postgres role=portal_owner`);
  });

  it("gets a second run's defaults from the answers file, whichever installer wrote it", () => {
    const t = machine();
    let r = dbSetup(t, { DB_HOST: "10.9.9.9", DB_NAME: "academy", DB_ADMIN_USER: "dbadmin" });
    expect(r.status, r.out).toBe(0);
    const answers = readFileSync(`${t.dir}/answers.env`, "utf8");
    expect(answers).toContain("DB_HOST=10.9.9.9\n");
    expect(answers).toContain("DB_ADMIN_USER=dbadmin\n");
    // Nothing secret in it.
    expect(answers).not.toMatch(/PASSWORD|KEY|pw@/);
    r = dbSetup(t);
    expect(r.status, r.out).toBe(0);
    expect(r.setup).toBe(`setup 10.9.9.9:6432/academy verify-full ca=${t.dir}/ca.pem admin=dbadmin role=portal_owner`);
  });

  it("falls back on the portal's database settings, and keeps verify-full where a CA came with them", () => {
    const t = machine();
    writeFileSync(`${t.dir}/admin/admin.env`, "ADMIN_DATA_KEY=x\n");
    writeFileSync(`${t.dir}/ca.pem`, "CA");
    writeFileSync(
      `${t.dir}/portal-database.env`,
      "DATABASE_URL=postgres://academy_portal:pw@10.0.0.7:5433/academy?sslmode=require\n",
    );
    writeFileSync(
      `${t.dir}/api.env`,
      `DATABASE_URL=postgres://academy_portal:pw@10.0.0.7:5433/academy\nDATABASE_SSL_CA_FILE=${t.dir}/ca.pem\n`,
    );
    const r = dbSetup(t);
    expect(r.status, r.out).toBe(0);
    expect(r.setup).toBe(
      `setup 10.0.0.7:5433/academy verify-full ca=${t.dir}/ca.pem admin=postgres role=academy_portal`,
    );
    // PORTAL_DB_ROLE from the environment or an answers file still counts.
    expect(dbSetup(t, { PORTAL_DB_ROLE: "their_role" }).setup).toContain("role=their_role");
  });

  it("deploy/db/setup.sh asks the same password text everywhere and takes DB_SSLMODE as given", () => {
    const setup = read("deploy/db/setup.sh");
    expect(setup).toContain(`read -r -s -p "The admin user's password (hidden, kept nowhere): " admin_password`);
    // No verify-full because a CA file is there.
    expect(setup).not.toMatch(/PGSSLMODE=verify-full/);
    expect(setup).toContain('[ "$DB_SSLMODE" = verify-full ] || DB_SSL_CA_FILE=""');
  });
});

describe("install.sh: the platform's time zone (portal ADR 0535)", () => {
  const install = shellText("install.sh");
  const ask = /^ask_platform_zone\(\) \{\n[\s\S]*?\n\}\n/m.exec(install)?.[0] ?? "";

  /** ask_platform_zone with the real answers.sh, unattended; prints the zone it took. */
  function zone(dir: string, env: Record<string, string> = {}) {
    const script = `
      set -euo pipefail
      fail() { echo "fail $*" >&2; exit 1; }
      . '${repo}deploy/lib.sh'
      . '${repo}deploy/answers.sh'
      unset PLATFORM_TIME_ZONE
      ${Object.entries(env)
        .map(([k, v]) => `${k}=${v}`)
        .join("\n")}
      ${ask}
      ask_platform_zone
      echo "zone=$PLATFORM_TIME_ZONE"
    `;
    const r = spawnSync(bash, ["-c", script], {
      encoding: "utf8",
      input: "",
      env: { ...process.env, MSYS_NO_PATHCONV: "1", ACADEMY_ANSWERS_FILE: `${dir}/answers.env`, PORTAL_ENV: "" },
    });
    return { status: r.status, zone: /zone=(.*)/.exec(r.stdout)?.[1], out: `${r.stdout}${r.stderr}` };
  }

  it("takes the portal's zone on this machine, else Europe/Paris", () => {
    expect(ask).toContain("answer PLATFORM_TIME_ZONE");
    const dir = posix(mkdtempSync(join(tmpdir(), "platform-zone-")));
    expect(zone(dir).zone).toBe("Europe/Paris");
    const fresh = posix(mkdtempSync(join(tmpdir(), "platform-zone-")));
    writeFileSync(`${fresh}/api.env`, "PLATFORM_TIME_ZONE=America/New_York\n");
    const r = zone(fresh, { PORTAL_ENV: `${fresh}/api.env` });
    expect(r.status, r.out).toBe(0);
    expect(r.zone).toBe("America/New_York");
  });

  it("keeps the answer as the next run's default (deploy/answers.sh)", () => {
    const dir = posix(mkdtempSync(join(tmpdir(), "platform-zone-")));
    const first = zone(dir, { PLATFORM_TIME_ZONE: "Asia/Tokyo" });
    expect(first.status, first.out).toBe(0);
    expect(readFileSync(`${dir}/answers.env`, "utf8")).toContain("PLATFORM_TIME_ZONE=Asia/Tokyo\n");
    // A second run without an answer: the first one's zone, not Europe/Paris.
    const second = zone(dir);
    expect(second.status, second.out).toBe(0);
    expect(second.zone).toBe("Asia/Tokyo");
  });
});
