/**
 * The servers' update helper (deploy/host-probe/host-update.sh, ADR 0029) with stand-ins for apt-get, dpkg-query,
 * dpkg, systemctl and shutdown: it runs exactly what an order names and refuses every other input (a package not
 * installed, another version than apt's, a removal, a downgrade, a plan other than the preview's, a service not on
 * the probe's list, an order twice or after it expired, a malformed one), and it drops a link instead of reading it.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const bash =
  process.platform === "win32" && existsSync("C:/Program Files/Git/bin/bash.exe")
    ? "C:/Program Files/Git/bin/bash.exe"
    : "bash";
const root = resolve(import.meta.dirname, "../../..");
const posix = (p: string) => p.replace(/\\/g, "/").replace(/^([A-Za-z]):/, (_, d: string) => `/${d.toLowerCase()}`);
const helper = posix(join(root, "deploy/host-probe/host-update.sh"));

/** A server in a folder: installed packages, apt's plan, loaded services; the stand-ins log what they were asked. */
function server(plan: string[], installed = "openssl 3.5.1-1\nlibssl3t64 3.5.1-1\nnginx 1.26.3-3\n") {
  const raw = mkdtempSync(join(tmpdir(), "host-update-"));
  const d = posix(raw);
  for (const sub of ["bin", "spool/in", "spool/out", "spool/work", "spool/done"])
    mkdirSync(join(raw, sub), { recursive: true });
  writeFileSync(join(raw, "installed"), installed);
  writeFileSync(join(raw, "plan"), plan.join("\n") + "\n");
  writeFileSync(join(raw, "units"), "nginx.service\nredis-server.service\n");
  const tool = (name: string, body: string) => writeFileSync(join(raw, "bin", name), `#!/bin/sh\nF='${d}'\n${body}`);
  tool(
    "dpkg-query",
    `name=$(eval echo "\\\${$#}")
case "$*" in
  *Status-Abbrev*) grep -q "^$name " "$F/installed" && printf 'ii ' ;;
  *Version*) sed -n "s/^$name //p" "$F/installed" ;;
esac
`,
  );
  tool(
    "apt-get",
    `case " $* " in
  *" -s "*) cat "$F/plan" ;;
  *) echo "apt-get $*" >> "$F/calls"
     sed -nE 's/^Inst ([^ ]+) (\\[[^]]+\\] )?\\(([^ ]+) .*/\\1 \\3/p' "$F/plan" | while read -r n v; do
       grep -v "^$n " "$F/installed" > "$F/i2" || true; echo "$n $v" >> "$F/i2"; mv "$F/i2" "$F/installed"; done
     echo "Setting up the packages" ;;
esac
`,
  );
  tool(
    "dpkg",
    `[ "$1" = --compare-versions ] && [ "$3" = gt ] || exit 2
[ "$2" != "$4" ] && [ "$(printf '%s\\n%s\\n' "$2" "$4" | sort -V | tail -1)" = "$2" ]
`,
  );
  tool(
    "systemctl",
    `case $1 in
  show) u=$(eval echo "\\\${$#}"); grep -qx "$u" "$F/units" && echo loaded || echo not-found ;;
  restart) echo "systemctl $*" >> "$F/calls" ;;
  is-active) echo active ;;
esac
`,
  );
  tool("shutdown", `echo "shutdown $*" >> "$F/calls"\n`);
  tool("chown", "exit 0\n");
  return { raw, d };
}

const ID = (n: number) => `0f8c1d2e-3a4b-4c5d-8e6f-0011223344${String(n).padStart(2, "0")}`;
const later = () => Math.floor(Date.now() / 1000) + 1800;
const order = (id: string, lines: string[], expires = later()) =>
  ["academy-host-update 1", `id ${id}`, ...lines, `expires ${expires}`, ""].join("\n");

/** Puts the orders into in/ and lets the helper handle each; returns the results by id and the stand-ins' calls. */
function handle(s: { raw: string; d: string }, orders: [string, string][]) {
  for (const [id, text] of orders) writeFileSync(join(s.raw, "spool/in", `${id}.order`), text);
  const script = [
    `export PATH='${s.d}/bin':"$PATH"`,
    `chmod +x '${s.d}/bin/'*`,
    `export HOST_UPDATE_SPOOL='${s.d}/spool' HOST_UPDATE_LOG='${s.d}/log'; . '${helper}'`,
    `PROBE_USER=$(stat -c %U '${s.d}/installed')`,
    ...orders.map(([id]) => `handle '${s.d}/spool/in/${id}.order'`),
  ].join("\n");
  const r = spawnSync(bash, ["-c", script], { encoding: "utf8", env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
  const out = (id: string) => {
    const f = join(s.raw, "spool/out", `${id}.result`);
    return existsSync(f) ? readFileSync(f, "utf8") : null;
  };
  const calls = existsSync(join(s.raw, "calls")) ? readFileSync(join(s.raw, "calls"), "utf8") : "";
  return { err: r.stderr, out, calls };
}

const head = (text: string | null) => (text ?? "").split("\n--- output\n")[0];
const SEC = "Inst libssl3t64 [3.5.1-1] (3.5.4-1~deb13u1 Debian-Security:13/stable-security [amd64])";
const SEC2 = "Inst openssl [3.5.1-1] (3.5.4-1~deb13u1 Debian-Security:13/stable-security [amd64])";

describe("the update helper", () => {
  it("shows apt's plan for the chosen packages, and installs exactly the plan the preview showed", () => {
    const s = server(["NOTE: This is only a simulation!", SEC, SEC2, "Conf openssl (3.5.4-1~deb13u1)"]);
    const r = handle(s, [
      [ID(1), order(ID(1), ["action simulate", "pkg openssl=3.5.4-1~deb13u1"])],
      [
        ID(2),
        order(ID(2), [
          "action upgrade",
          "pkg openssl=3.5.4-1~deb13u1",
          "expect openssl=3.5.4-1~deb13u1",
          "expect libssl3t64=3.5.4-1~deb13u1",
        ]),
      ],
    ]);
    expect(r.err).toBe("");
    expect(head(r.out(ID(1)))).toBe(
      [
        "academy-host-update-result 1",
        `id ${ID(1)}`,
        "status done",
        "reason ",
        "change libssl3t64\t3.5.1-1\t3.5.4-1~deb13u1\tDebian-Security:13/stable-security",
        "change openssl\t3.5.1-1\t3.5.4-1~deb13u1\tDebian-Security:13/stable-security",
      ].join("\n"),
    );
    expect(head(r.out(ID(2)))).toContain("status done");
    expect(r.calls).toMatch(/^apt-get install -y -q --only-upgrade .* -- openssl=3\.5\.4-1~deb13u1$/m);
    expect(readFileSync(join(s.raw, "installed"), "utf8")).toContain("openssl 3.5.4-1~deb13u1");
    expect(readFileSync(join(s.raw, "log"), "utf8")).toMatch(new RegExp(`${ID(2)} upgrade done`));
  });

  it("refuses a plan other than the preview's, a package not installed, a removal and a downgrade", () => {
    const upgrade = (id: string, pkg: string, expect: string[]) =>
      order(id, ["action upgrade", `pkg ${pkg}`, ...expect.map((e) => `expect ${e}`)]);
    const other = handle(server([SEC, SEC2]), [
      [ID(3), upgrade(ID(3), "openssl=3.5.4-1~deb13u1", ["openssl=3.5.4-1~deb13u1"])],
    ]);
    expect(head(other.out(ID(3)))).toContain("status refused\nreason apt's plan is no longer the preview's");
    expect(other.calls).toBe("");
    const missing = handle(server([SEC]), [[ID(4), order(ID(4), ["action simulate", "pkg curl=8.14.1-2"])]]);
    expect(head(missing.out(ID(4)))).toContain("reason curl is not installed");
    const removal = handle(server([SEC2, "Remv nginx [1.26.3-3]"]), [
      [ID(5), order(ID(5), ["action simulate", "pkg openssl=3.5.4-1~deb13u1"])],
    ]);
    expect(head(removal.out(ID(5)))).toContain("reason apt would remove packages");
    const down = handle(server(["Inst openssl [3.5.1-1] (3.4.0-1 Debian:13/stable [amd64])"]), [
      [ID(6), order(ID(6), ["action simulate", "pkg openssl=3.4.0-1"])],
    ]);
    expect(head(down.out(ID(6)))).toContain("reason openssl would go down from 3.5.1-1 to 3.4.0-1");
    const elsewhere = handle(server([SEC2]), [[ID(7), order(ID(7), ["action simulate", "pkg openssl=3.6.0-1"])]]);
    expect(head(elsewhere.out(ID(7)))).toContain("reason openssl would not come in at 3.6.0-1");
  });

  it("restarts only services on the probe's list that exist here, and restarts the server only by order", () => {
    const s = server([]);
    const r = handle(s, [
      [ID(8), order(ID(8), ["action restart", "unit nginx.service"])],
      [ID(9), order(ID(9), ["action restart", "unit postgresql@17-main.service"])],
      [ID(10), order(ID(10), ["action restart", "unit evil.service"])],
      [ID(11), order(ID(11), ["action reboot"])],
    ]);
    expect(head(r.out(ID(8)))).toContain("status done\nreason \nunit nginx.service active");
    expect(head(r.out(ID(9)))).toContain("status refused\nreason postgresql@17-main.service doesn't exist here");
    expect(head(r.out(ID(10)))).toContain("status refused\nreason the order is not well-formed");
    expect(head(r.out(ID(11)))).toContain("status done\nreason restarting in a minute");
    expect(r.calls).toBe(`systemctl restart -- nginx.service\nshutdown -r +1 academy-host-update order ${ID(11)}\n`);
  });

  it("runs an order once, never after it expired, and nothing malformed", () => {
    const s = server([]);
    const first = handle(s, [[ID(12), order(ID(12), ["action reboot"])]]);
    expect(head(first.out(ID(12)))).toContain("status done");
    const again = handle(s, [[ID(12), order(ID(12), ["action reboot"])]]);
    expect(head(again.out(ID(12)))).toContain("status refused\nreason this order ran already");
    const late = handle(s, [[ID(13), order(ID(13), ["action reboot"], Math.floor(Date.now() / 1000) - 60)]]);
    expect(head(late.out(ID(13)))).toContain("reason the order expired");
    const bad = [
      order(ID(14), ["action reboot", "pkg openssl=1; rm -rf /"]),
      order(ID(14), ["action reboot", "command rm -rf /"]),
      order(ID(14), ["action install", "pkg openssl=3.5.4-1"]),
      order(ID(14), ["action upgrade", "pkg openssl=3.5.4-1"]),
      order(ID(14), ["action reboot", "action restart"]),
      order(ID(15), ["action reboot"]),
    ];
    for (const text of bad) {
      const r = handle(server([]), [[ID(14), text]]);
      expect(head(r.out(ID(14))), text).toMatch(
        /status refused\nreason (the order is not well-formed|the order's id is not its file's)/,
      );
      expect(r.calls, text).toBe("");
    }
    expect(readFileSync(join(s.raw, "calls"), "utf8").match(/shutdown/g)).toHaveLength(1);
  });

  it("drops a link in the spool instead of reading what it points to", () => {
    const s = server([]);
    writeFileSync(join(s.raw, "secret"), "academy-host-update 1\n");
    try {
      symlinkSync(join(s.raw, "secret"), join(s.raw, "spool/in", `${ID(16)}.order`));
    } catch {
      return; // no symbolic links for this user (Windows without the right): Linux CI runs it
    }
    const script = [
      `export PATH='${s.d}/bin':"$PATH"`,
      `export HOST_UPDATE_SPOOL='${s.d}/spool' HOST_UPDATE_LOG='${s.d}/log'; . '${helper}'`,
      `PROBE_USER=$(stat -c %U '${s.d}/installed')`,
      `handle '${s.d}/spool/in/${ID(16)}.order'`,
    ].join("\n");
    spawnSync(bash, ["-c", script], { encoding: "utf8", env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
    expect(existsSync(join(s.raw, "spool/out", `${ID(16)}.result`))).toBe(false);
    expect(readFileSync(join(s.raw, "secret"), "utf8")).toBe("academy-host-update 1\n");
  });
});
