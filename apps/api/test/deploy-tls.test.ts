/**
 * TLS 1.3 and the post-quantum key exchange at the edge (ADR 0030): deploy/nginx-tls.conf, the function that
 * puts it in place of certbot's include in the console's files (admin_pq_tls), the Docker Caddy's site, the
 * OpenSSL check of update.sh and the native install, and the guard that every TLS option goes through the
 * pq-tls helper (scripts/tls-check.mjs). Run in bash with stand-ins for nginx and systemctl.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// @ts-expect-error: a plain script without types
import { isHelper, isTest, problems } from "../../../scripts/tls-check.mjs";
import { shellText, uiSource } from "./shell-text.js";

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
const repo = (path: string) => readFileSync(`${checkout}/${path}`, "utf8").replace(/\r\n/g, "\n");
const template = repo("deploy/nginx-tls.conf");
const certbot = "    include /etc/letsencrypt/options-ssl-nginx.conf; # managed by Certbot\n";

describe("the edge's TLS settings", () => {
  it("nginx: TLS 1.3 only, the hybrid first, none of certbot's directives twice", () => {
    const directives = template
      .split("\n")
      .filter((l) => l.trim() && !l.startsWith("#"))
      .map((l) => l.split(/\s+/)[0]);
    expect(template).toMatch(/^ssl_protocols TLSv1\.3;$/m);
    expect(template).toMatch(/^ssl_ecdh_curve X25519MLKEM768:X25519:secp256r1:secp384r1;$/m);
    expect(template).not.toMatch(/TLSv1\.2|TLSv1\.1|prime256v1/);
    expect(new Set(directives).size).toBe(directives.length);
    // In certbot's place, never beside it: each of these is in certbot's options-ssl-nginx.conf as well.
    for (const d of ["ssl_session_cache", "ssl_session_timeout", "ssl_session_tickets", "ssl_protocols"])
      expect(directives).toContain(d);
  });

  it("Caddy (Docker): TLS 1.3 only with the hybrid first for ADMIN_HOST", () => {
    expect(repo("docker/site.caddy")).toMatch(
      /\{\$ADMIN_HOST\} \{\n(?:\t#.*\n)*\ttls \{\n\t\tprotocols tls1\.3\n\t\tcurves x25519mlkem768 x25519 secp256r1 secp384r1\n\t\}/,
    );
  });
});

describe("admin_pq_tls", () => {
  function run(nginxOk: boolean, legacy = "", openssl = "3.5.1") {
    const dir = posix(mkdtempSync(join(tmpdir(), "admin-tls-")));
    const sh = dir.replace(/^([A-Za-z]):/, (_, d: string) => `/${d.toLowerCase()}`);
    mkdirSync(`${dir}/nginx/sites-available`, { recursive: true });
    const block = (h: string) => `server {\n    server_name ${h};\n    listen 443 ssl;\n${certbot}}\n`;
    for (const h of ["console.example.test", "old.example.test", "other.example.test"])
      writeFileSync(`${dir}/nginx/sites-available/${h}`, block(h));
    const script = [
      uiSource(),
      `openssl_version() { echo "${openssl}"; }`,
      fn("openssl_pq"),
      fn("nginx_tls_file"),
      fn("admin_pq_tls"),
      `nginx() { ${nginxOk ? "return 0" : "return 1"}; }`,
      `systemctl() { echo "systemctl $*"; }`,
      `dir="${checkout}" ACADEMY_NGINX_DIR="${sh}/nginx" ACADEMY_LEGACY_HOSTS="${legacy}"`,
      `admin_pq_tls console.example.test`,
      `echo "rc=$?"`,
    ].join("\n");
    const r = spawnSync(bash, ["-c", script], { encoding: "utf8" });
    const read = (h: string) => readFileSync(`${dir}/nginx/sites-available/${h}`, "utf8");
    return { out: `${r.stdout}${r.stderr}`, read, snippet: `${dir}/nginx/academy-tls/admin.conf` };
  }

  it("puts the settings in place of certbot's include in the console's files and its old names', nowhere else", () => {
    const r = run(true, "old.example.test=console.example.test");
    expect(r.out).toContain("rc=0");
    expect(r.out).toContain("systemctl reload nginx");
    for (const h of ["console.example.test", "old.example.test"]) {
      expect(r.read(h)).not.toContain("options-ssl-nginx.conf");
      expect(r.read(h)).toMatch(/include .+\/academy-tls\/admin\.conf;/);
    }
    expect(r.read("other.example.test")).toContain("options-ssl-nginx.conf");
    expect(readFileSync(r.snippet, "utf8")).toBe(template);
  }, 60_000);

  it("leaves the hybrid out on an OpenSSL older than 3.5, which nginx would refuse", () => {
    const r = run(true, "", "3.0.13");
    expect(r.out).toContain("rc=0");
    expect(readFileSync(r.snippet, "utf8")).toMatch(
      /^ssl_protocols TLSv1\.3;\nssl_ecdh_curve X25519:secp256r1:secp384r1;$/m,
    );
  }, 60_000);

  it("puts the files back when nginx refuses the settings", () => {
    const r = run(false);
    expect(r.out).toContain("nginx refused TLS 1.3");
    expect(r.read("console.example.test")).toContain("options-ssl-nginx.conf");
    expect(r.out).not.toContain("systemctl reload");
  }, 60_000);

  it("runs after nginx_site and legacy_nginx on both paths of main", () => {
    expect(
      fn("main")
        .split('legacy_nginx "$ADMIN_HOST"\n')
        .map((s, i) => i > 0 && s.trimStart()),
    ).toEqual([
      false,
      expect.stringMatching(/^admin_pq_tls "\$ADMIN_HOST"\n/),
      expect.stringMatching(/^admin_pq_tls "\$ADMIN_HOST"\n/),
    ]);
  });
});

describe("the OpenSSL check (update.sh, the native install)", () => {
  it("knows 3.5 and newer, warns before and goes on", () => {
    const check = (v: string) =>
      spawnSync(bash, ["-c", `${fn("openssl_pq")}openssl_pq "${v}" && echo yes || echo no`], {
        encoding: "utf8",
      }).stdout.trim();
    for (const v of ["3.5.0", "3.5.9", "3.6.1", "4.0.0"]) expect(check(v), v).toBe("yes");
    for (const v of ["3.4.1", "3.2.4", "3.0.13", "1.1.1w", ""]) expect(check(v), v).toBe("no");
    expect(fn("openssl_pq_notice")).toMatch(/openssl_pq "\$\(openssl_version\)" \|\| warn/);
    // main runs it right after taking the deploy lock, before anything changes.
    expect(update).toMatch(/flock -n 9 \|\| fail .*\n(?: {2}#.*\n)* {2}openssl_pq_notice\n/);
    expect(repo("deploy/install/native.sh")).toContain("is older than 3.5");
  }, 60_000);
});

describe("the TLS guard (scripts/tls-check.mjs)", () => {
  it("refuses TLS options that don't come from the pq-tls helper", () => {
    expect(problems(`tls.connect({ host, minVersion: "TLSv1.2" });`)).toHaveLength(2);
    expect(problems(`const o = { ca, rejectUnauthorized: true };`)[0]).toMatch(/built by hand/);
    expect(problems(`https.request({ host });`)[0]).toMatch(/without the pq-tls helper/);
    expect(problems(`tls.DEFAULT_ECDH_CURVE = "X25519";`)).toHaveLength(1);
    expect(problems(`createServer({ cert, key, rejectUnauthorized: false });`)).toHaveLength(1);
  });

  it("takes options from the helper, comments and the helper itself", () => {
    expect(problems(`tls.connect(ownPeerTls({ host, rejectUnauthorized: false }));`)).toEqual([]);
    expect(
      problems(`const o = serverTls({\n  cert,\n  key,\n  requestCert: true,\n  rejectUnauthorized: false,\n});`),
    ).toEqual([]);
    expect(problems(`// minVersion: "TLSv1.2" was the old way\n/* ecdhCurve: x */`)).toEqual([]);
    expect(isHelper("apps/api/src/pq-tls.ts")).toBe(true);
    expect(isTest("apps/api/test/pq-tls.test.ts")).toBe(true);
    expect(isTest("apps/api/src/mail-send.ts")).toBe(false);
  });
});
