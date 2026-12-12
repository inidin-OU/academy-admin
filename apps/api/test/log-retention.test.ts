/**
 * Server and access logs 30 days (ADR 0324): the deploy's own function, run in bash with a stand-in
 * for systemctl. It sets the journal to 30 days and a file a day, and nginx's logrotate file to daily
 * rotation with 30 kept and none older; running again changes nothing.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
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

// The files the distributions ship (RHEL-like and Debian), as they are.
const RHEL = `/var/log/nginx/*log {
    create 0664 nginx root
    daily
    rotate 10
    missingok
    notifempty
    compress
    sharedscripts
    postrotate
        /bin/kill -USR1 \`cat /run/nginx.pid 2>/dev/null\` 2>/dev/null || true
    endscript
}
`;
const DEBIAN = `/var/log/nginx/*.log {
\tweekly
\tmissingok
\trotate 52
\tcompress
\tdelaycompress
\tnotifempty
\tcreate 0640 www-data adm
\tsharedscripts
\tpostrotate
\t\tinvoke-rc.d nginx rotate >/dev/null 2>&1
\tendscript
}
`;

function setUp(nginx: string | null) {
  const dir = posix(mkdtempSync(join(tmpdir(), "log-retention-")));
  if (nginx !== null) writeFileSync(`${dir}/nginx`, nginx);
  const run = (env = "") => {
    const script = [
      uiSource(),
      fn("log_retention"),
      `log() { printf '== %s\\n' "$*"; }`,
      `systemctl() { echo "systemctl $*" >> ${dir}/calls; }`,
      `ACADEMY_JOURNALD_DIR=${dir}/journald.conf.d ACADEMY_NGINX_LOGROTATE=${dir}/nginx ${env}`,
      `log_retention`,
      `echo "rc=$?"`,
    ].join("\n");
    const r = spawnSync(bash, ["-c", script], { encoding: "utf8" });
    return { out: `${r.stdout}${r.stderr}`, rc: /rc=(\d+)/.exec(r.stdout)?.[1] };
  };
  const read = (f: string) => (existsSync(`${dir}/${f}`) ? readFileSync(`${dir}/${f}`, "utf8") : null);
  return { run, read };
}

describe("log retention (the console's deploy/update.sh, ADR 0007)", () => {
  it("keeps the journal 30 days and restarts it only when that changes", () => {
    const s = setUp(RHEL);
    expect(s.run().rc).toBe("0");
    expect(s.read("journald.conf.d/academy-retention.conf")).toBe(
      "[Journal]\nMaxRetentionSec=30day\nMaxFileSec=1day\n",
    );
    expect(s.read("calls")).toBe("systemctl restart systemd-journald\n");
    s.run();
    expect(s.read("calls")).toBe("systemctl restart systemd-journald\n");
  });

  it("rotates nginx's logs daily with 30 kept, on RHEL-like systems and on Debian, once", () => {
    for (const shipped of [RHEL, DEBIAN]) {
      const s = setUp(shipped);
      s.run();
      const once = s.read("nginx")!;
      expect(once).toMatch(/^\s*daily$/m);
      expect(once).not.toMatch(/weekly/);
      expect(once).toMatch(/^\s*rotate 30$/m);
      expect(once).toMatch(/^\s*maxage 30$/m);
      expect(once.match(/maxage/g)).toHaveLength(1);
      expect(once.match(/daily/g)).toHaveLength(1);
      // The rest stays as it was.
      expect(once).toContain("sharedscripts");
      expect(once.trim().endsWith("}")).toBe(true);
      s.run();
      expect(s.read("nginx")).toBe(once);
    }
  });

  it("takes other days, or leaves the logs alone when told", () => {
    const s = setUp(DEBIAN);
    s.run("ACADEMY_LOG_DAYS=14");
    expect(s.read("journald.conf.d/academy-retention.conf")).toContain("MaxRetentionSec=14day");
    expect(s.read("nginx")).toMatch(/^\s*rotate 14$/m);
    const off = setUp(DEBIAN);
    expect(off.run("ACADEMY_LOG_RETENTION=no").out).toContain("left to you");
    expect(off.read("journald.conf.d/academy-retention.conf")).toBeNull();
    expect(off.read("nginx")).toBe(DEBIAN);
    expect(setUp(null).run("ACADEMY_LOG_DAYS=thirty").out).toContain("not a number");
  });
});
