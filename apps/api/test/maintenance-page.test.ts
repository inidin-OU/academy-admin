/**
 * The maintenance page always works (ADR 0355 in the portal's repository): the console's copy of the
 * static page needs nothing, nginx shows it for the console's host, and the deploy's function
 * installs both (run in bash with stand-ins for nginx and systemctl).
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
const page = repo("deploy/maintenance/academy-maintenance.html");
const snippet = repo("deploy/maintenance/nginx.conf");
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

describe("the static maintenance page", () => {
  it("loads nothing from anywhere: no address, no outside file, no font", () => {
    expect(page).not.toMatch(/https?:\/\//i);
    expect(page).not.toMatch(/\s(src|href|action|srcset|poster|data)\s*=/i);
    expect(page).not.toMatch(/@import|url\(|<link|<iframe|<img|<object|<embed|<form/i);
    expect([...page.matchAll(/fetch\(\s*"([^"]+)"/g)].map((m) => m[1])).toEqual(["/academy-maintenance.json"]);
    expect(page).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
  });

  it("speaks six languages", () => {
    for (const lang of ["en", "de", "fr", "es", "it", "et"]) {
      expect(page).toMatch(
        new RegExp(`<section lang="${lang}">[\\s\\S]*?class="plain"[\\s\\S]*?class="planned"[\\s\\S]*?</section>`),
      );
      expect(page).toContain(`data-lang="${lang}"`);
    }
  });
});

describe("nginx's snippet", () => {
  it("shows the page to browsers and a JSON 503 to everyone else, from where the deploy puts the page", () => {
    expect(snippet).toContain("error_page 500 502 503 504 =503 $academy_unavailable;");
    expect(snippet).toMatch(
      /if \(\$http_accept ~\* "text\/html"\) \{\s*set \$academy_unavailable \/academy-maintenance\.html;/,
    );
    expect(snippet).toContain('return 503 \'{"error":"unavailable"');
    expect(snippet).not.toMatch(/proxy_intercept_errors\s+on/);
    expect(snippet).toMatch(
      /location = \/academy-maintenance\.html \{\s*root \/var\/www\/academy-maintenance\/console;\s*internal;/,
    );
    // The portal's server writes the state file.
    expect(snippet).toMatch(/location = \/academy-maintenance\.json \{\s*root \/var\/www\/academy-maintenance;/);
    expect(fn("maintenance_page_install")).toContain(
      "root=${ACADEMY_MAINTENANCE_WWW:-/var/www/academy-maintenance/console}",
    );
  });

  it("is installed from the commit about to run, before the switch, and on a run of the same commit", () => {
    const main = fn("main");
    expect(main.split('maintenance_page "$ADMIN_HOST"').length - 1).toBe(2);
    // From this checkout after its build and migration, before current points at it and the services restart.
    expect(main).toMatch(
      /migrate "\$commit"[^\n]*\n[\s\S]*?\n {2}maintenance_page "\$ADMIN_HOST"\n {2}if switch_to "\$commit"/,
    );
    // nginx_site, the old names' redirects (legacy_nginx), TLS 1.3 for both (admin_pq_tls, ADR 0030), then the page.
    expect(main).toMatch(
      /echo "already running and healthy"\n[^\n]*\n {4}legacy_nginx "\$ADMIN_HOST"\n {4}admin_pq_tls "\$ADMIN_HOST"\n {4}maintenance_page "\$ADMIN_HOST"\n/,
    );
  });
});

describe("maintenance_page (deploy/update.sh)", () => {
  function setUp() {
    const dir = posix(mkdtempSync(join(tmpdir(), "console-maintenance-")));
    // The same folder as bash names it (/c/… in Git Bash on Windows), so full paths nest under keep/.
    const sh = dir.replace(/^([A-Za-z]):/, (_, d: string) => `/${d.toLowerCase()}`);
    mkdirSync(`${dir}/nginx`, { recursive: true });
    writeFileSync(
      `${dir}/nginx/admin`,
      `server {
	server_name admin.academy.example.test; # managed by Certbot
	location /api/ { proxy_pass http://127.0.0.1:4100; }
	location / { proxy_pass http://127.0.0.1:3002; }
	listen 443 ssl;
}
server {
	if ($host = admin.academy.example.test) { return 301 https://$host$request_uri; }
	listen 80;
	server_name admin.academy.example.test;
	return 404;
}
`,
    );
    writeFileSync(
      `${dir}/nginx/portal`,
      "server {\n\tserver_name portal.academy.example.test;\n\tlocation / { proxy_pass http://127.0.0.1:3001; }\n}\n",
    );
    const run = (nginxOk = true, extra = "") => {
      const script = [
        // As in update.sh: the function must not stop the deploy under set -e.
        "set -euo pipefail",
        uiSource(),
        fn("maintenance_page"),
        fn("maintenance_page_install"),
        fn("maintenance_restore"),
        `nginx() { if [ "$1" = -T ]; then for f in ${sh}/nginx/*; do echo "# configuration file $f:"; cat "$f"; done; else ${nginxOk ? "return 0" : "return 1"}; fi; }`,
        `systemctl() { echo "systemctl $*"; }`,
        `restorecon() { :; }`,
        extra,
        `dir="${checkout}" ACADEMY_MAINTENANCE_WWW="${sh}/www" ACADEMY_MAINTENANCE_NGINX="${sh}/snippets" ACADEMY_MAINTENANCE_KEEP="${sh}/keep"`,
        `maintenance_page admin.academy.example.test`,
        `echo "rc=$?"`,
      ].join("\n");
      const r = spawnSync(bash, ["-c", script], { encoding: "utf8" });
      return { out: `${r.stdout}${r.stderr}`, rc: /rc=(\d+)/.exec(r.stdout)?.[1] };
    };
    const file = (name: string) => readFileSync(`${dir}/nginx/${name}`, "utf8");
    return { dir, sh, run, file, inc: `include ${sh}/snippets/console.conf;` };
  }

  it("copies the page and the snippet and includes it once in each of the host's server blocks", () => {
    const { dir, run, file, inc } = setUp();
    const r = run();
    expect(r.rc, r.out).toBe("0");
    expect(readFileSync(`${dir}/www/academy-maintenance.html`, "utf8").replace(/\r\n/g, "\n")).toBe(page);
    expect(readFileSync(`${dir}/snippets/console.conf`, "utf8").replace(/\r\n/g, "\n")).toBe(snippet);
    expect(file("admin").split(inc).length - 1).toBe(2);
    expect(file("admin")).toContain(`server_name admin.academy.example.test; # managed by Certbot\n\t${inc}`);
    expect(file("portal")).not.toContain(inc);
    expect(r.out).toContain("systemctl reload nginx");
    const before = file("admin");
    expect(run().out).not.toContain("systemctl reload nginx");
    expect(file("admin")).toBe(before);
  }, 30_000);

  it("puts the files back when nginx refuses the change", () => {
    const { run, file, inc } = setUp();
    const before = file("admin");
    const r = run(false);
    expect(r.out).toContain("!! nginx rejected the maintenance page; the files are as before");
    expect(file("admin")).toBe(before);
    expect(file("admin")).not.toContain(inc);
  }, 30_000);

  it("never stops the deploy: a failing step is logged and the files are put back", () => {
    const { dir, sh, run, file } = setUp();
    const before = file("admin");
    mkdirSync(`${dir}/snippets`, { recursive: true });
    writeFileSync(`${dir}/snippets/console.conf`, "# the snippet before\n");
    // nginx -T fails (e.g. the new snippet broke the configuration).
    const r = run(
      true,
      `nginx() { if [ "$1" = -T ]; then echo "# configuration file ${sh}/nginx/admin:"; cat ${sh}/nginx/admin; return 1; fi; return 0; }`,
    );
    expect(r.rc, r.out).toBe("0");
    expect(r.out).toContain("!! the maintenance page for admin.academy.example.test could not be set up");
    expect(readFileSync(`${dir}/snippets/console.conf`, "utf8")).toBe("# the snippet before\n");
    expect(file("admin")).toBe(before);
  }, 30_000);

  it("removes the page and the snippet it put there first when nginx refuses them", () => {
    const { dir, run } = setUp();
    const r = run(false);
    expect(r.rc, r.out).toBe("0");
    expect(existsSync(`${dir}/snippets/console.conf`)).toBe(false);
    expect(existsSync(`${dir}/www/academy-maintenance.html`)).toBe(false);
  }, 30_000);

  it("keeps the files before at their full path, so two files with one name don't overwrite each other", () => {
    const { dir, sh, run, inc } = setUp();
    mkdirSync(`${dir}/nginx2`, { recursive: true });
    const second = "server {\n\tserver_name admin.academy.example.test;\n\tlisten 8443;\n}\n";
    writeFileSync(`${dir}/nginx2/admin`, second);
    const first = readFileSync(`${dir}/nginx/admin`, "utf8");
    const both = `nginx() { if [ "$1" = -T ]; then for f in ${sh}/nginx/* ${sh}/nginx2/*; do echo "# configuration file $f:"; cat "$f"; done; else return 1; fi; }`;
    const r = run(false, both);
    expect(r.rc, r.out).toBe("0");
    expect(r.out).toContain("!! nginx rejected the maintenance page");
    expect(readFileSync(`${dir}/keep${sh}/nginx/admin`, "utf8")).toBe(first);
    expect(readFileSync(`${dir}/keep${sh}/nginx2/admin`, "utf8")).toBe(second);
    expect(readFileSync(`${dir}/nginx/admin`, "utf8")).toBe(first);
    expect(readFileSync(`${dir}/nginx2/admin`, "utf8")).toBe(second);
    expect(readFileSync(`${dir}/nginx2/admin`, "utf8")).not.toContain(inc);
  }, 30_000);
});
