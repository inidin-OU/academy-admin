/**
 * The console's old names (ACADEMY_LEGACY_HOSTS in the deploy settings, the portal's setting): each is sent to the same path on ADMIN_HOST for
 * good, 301 for the web app and 308 for its API, with a certificate of its own (deploy/update.sh legacy_nginx, run
 * in bash with stand-ins for nginx, systemctl and certbot).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { shellText, uiSource } from "./shell-text.js";

const repo = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), "utf8").replace(/\r\n/g, "\n");
const template = repo("deploy/nginx-legacy.conf");
const update = shellText("deploy/update.sh");
const fn = (name: string) => {
  const m = new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, "m").exec(update);
  if (!m) throw new Error(`${name} not in update.sh`);
  return m[0];
};
const bash =
  process.platform === "win32" && existsSync("C:/Program Files/Git/bin/bash.exe")
    ? "C:/Program Files/Git/bin/bash.exe"
    : "bash";
const posix = (p: string) => p.replace(/\\/g, "/");
const checkout = posix(fileURLToPath(new URL("../../../", import.meta.url))).replace(/\/$/, "");

describe("deploy/nginx-legacy.conf", () => {
  it("sends the API with 308 and everything else with 301, path and query kept, from locations only", () => {
    expect(template).toMatch(/server_name old-admin\.academy\.example\.com;/);
    expect(template).toMatch(
      /location \/api\/ \{\s*return 308 https:\/\/admin\.academy\.example\.com\$request_uri;\s*\}/,
    );
    expect(template).toMatch(/location \/ \{\s*return 301 https:\/\/admin\.academy\.example\.com\$request_uri;\s*\}/);
    // A return on the server would answer certbot's challenge too.
    expect(template).not.toMatch(/^\treturn /m);
  });

  it("is kept on every deploy, after the console's own site", () => {
    const main = fn("main");
    expect(main.split('nginx_site "$ADMIN_HOST" "$ADMIN_WEB_PORT" "$ADMIN_API_PORT"\n').length - 1).toBe(2);
    expect(main.split('legacy_nginx "$ADMIN_HOST"').length - 1).toBe(2);
  });
});

describe("legacy_nginx (deploy/update.sh)", () => {
  function run(legacy: string, setUp?: (etc: string) => void) {
    const dir = posix(mkdtempSync(join(tmpdir(), "console-legacy-")));
    mkdirSync(`${dir}/nginx/conf.d`, { recursive: true });
    setUp?.(`${dir}/nginx`);
    const script = [
      "set -euo pipefail",
      uiSource(),
      fn("legacy_nginx"),
      `nginx() { echo "nginx $*" >> "${dir}/calls"; }`,
      `systemctl() { echo "systemctl $*" >> "${dir}/calls"; }`,
      `certbot() { echo "certbot $*" >> "${dir}/calls"; }`,
      `dir="${checkout}" ACADEMY_NGINX_DIR="${dir}/nginx" ACADEMY_LEGACY_HOSTS="${legacy}" CERT_EMAIL=ops@example.test`,
      "legacy_nginx admin.academy.example.test",
      'echo "rc=$?"',
    ].join("\n");
    const r = spawnSync(bash, ["-c", script], { encoding: "utf8" });
    const read = (path: string) => (existsSync(`${dir}/${path}`) ? readFileSync(`${dir}/${path}`, "utf8") : "");
    return { out: r.stdout + r.stderr, calls: read("calls"), read };
  }

  it("does nothing without ACADEMY_LEGACY_HOSTS", () => {
    const { out, calls } = run("");
    expect(out.trim()).toBe("rc=0");
    expect(calls).toBe("");
  });

  it("writes a redirect per old name and gets it a certificate, without a redirect of certbot's own", () => {
    const { out, calls, read } = run("admin.old.example.test console.old.example.test=admin.academy.example.test");
    expect(out).toContain("rc=0");
    const conf = read("nginx/conf.d/admin.old.example.test.conf");
    expect(conf).toMatch(/server_name admin\.old\.example\.test;/);
    expect(conf).toMatch(/return 308 https:\/\/admin\.academy\.example\.test\$request_uri;/);
    expect(conf).toMatch(/return 301 https:\/\/admin\.academy\.example\.test\$request_uri;/);
    // The comments name the placeholders; the server block itself has none left.
    expect(conf.replace(/^#.*\n/gm, "")).not.toContain("example.com");
    expect(read("nginx/conf.d/console.old.example.test.conf")).toMatch(/server_name console\.old\.example\.test;/);
    expect(calls).toContain(
      "certbot --nginx -d admin.old.example.test --non-interactive --no-redirect --keep-until-expiring --agree-tos -m ops@example.test",
    );
    expect(calls).toContain("certbot --nginx -d console.old.example.test");
  });

  it("leaves a name nginx serves already, the console's own name and what isn't a host name alone", () => {
    const { out, calls, read } = run(
      "admin.old.example.test admin.academy.example.test bad_name x.example.test=y.example.test",
      (etc) => writeFileSync(`${etc}/conf.d/by-hand.conf`, "server {\n\tserver_name admin.old.example.test;\n}\n"),
    );
    expect(out).toContain("rc=0");
    expect(out).toContain("nginx serves admin.old.example.test already");
    expect(out).toContain("admin.academy.example.test is ADMIN_HOST itself");
    expect(out).toContain('"bad_name" isn\'t a host name');
    expect(out).toContain('"x.example.test=y.example.test" doesn\'t go to ADMIN_HOST');
    expect(read("nginx/conf.d/admin.old.example.test.conf")).toBe("");
    expect(calls).not.toContain("certbot");
  });

  it("leaves a file that has a certificate as it is", () => {
    const kept = "server {\n\tserver_name admin.old.example.test;\n\tssl_certificate /x;\n}\n";
    const { calls, read } = run("admin.old.example.test", (etc) =>
      writeFileSync(`${etc}/conf.d/admin.old.example.test.conf`, kept),
    );
    expect(read("nginx/conf.d/admin.old.example.test.conf")).toBe(kept);
    expect(calls).toBe("");
  });
});
