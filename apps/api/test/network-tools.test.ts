/**
 * The installation-wide tools the console brings since it is installed first (the portal's ADR 0449):
 * the host probe's installer (deploy/host-probe/install.sh, ADR 0001), the firewall (deploy/academy-network,
 * the same file as the portal's deploy/release/academy-network) and roles.env (deploy/lib.sh).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { shellText } from "./shell-text.js";

const bash =
  process.platform === "win32" && existsSync("C:/Program Files/Git/bin/bash.exe")
    ? "C:/Program Files/Git/bin/bash.exe"
    : "bash";
const root = resolve(import.meta.dirname, "../../..");
const posix = (p: string) => p.replace(/\\/g, "/").replace(/^([A-Za-z]):/, (_, d: string) => `/${d.toLowerCase()}`);
const probeScript = join(root, "deploy/host-probe/install.sh");
const run = (script: string, env: NodeJS.ProcessEnv = {}) => {
  const r = spawnSync(bash, ["-c", script], {
    encoding: "utf8",
    env: { ...process.env, MSYS_NO_PATHCONV: "1", ...env },
  });
  return { status: r.status, out: r.stdout, err: r.stderr };
};

describe("the probe's installer", () => {
  const sourced = (body: string) => run(`. '${posix(probeScript)}'\n${body}`);

  it("listens only on a private address, never on all of them or a public one", () => {
    const r = sourced(
      `for a in 10.20.30.20 192.168.1.5 172.20.0.1 127.0.0.1 0.0.0.0 8.8.8.8 172.32.0.1 10.10.10; do private_addr "$a" && echo "$a yes" || echo "$a no"; done`,
    );
    expect(r.out.trim().split("\n")).toEqual([
      "10.20.30.20 yes",
      "192.168.1.5 yes",
      "172.20.0.1 yes",
      "127.0.0.1 yes",
      "0.0.0.0 no",
      "8.8.8.8 no",
      "172.32.0.1 no",
      "10.10.10 no",
    ]);
  });

  it("asks for the client certificate and TLS 1.3, and runs only the collectors it needs", () => {
    const r = sourced(`CONF=/etc/prometheus/academy-probe; web_yml; echo ---; args 10.20.30.20 9100`);
    expect(r.out).toContain("client_auth_type: RequireAndVerifyClientCert");
    expect(r.out).toContain("client_ca_file: /etc/prometheus/academy-probe/client-ca.crt");
    expect(r.out).toContain("min_version: TLS13");
    const args = r.out.split("---\n")[1]!;
    expect(args).toMatch(/^--web\.listen-address=10\.20\.30\.20:9100 /);
    expect(args).toContain("--collector.disable-defaults");
    for (const c of ["cpu", "loadavg", "meminfo", "filesystem", "uname", "time", "stat", "systemd", "textfile"])
      expect(args).toContain(`--collector.${c} `);
    // systemd splits ARGS at spaces and takes no quotes or backslashes: none in a single argument.
    expect(args).not.toMatch(/["'\\]/);
    expect(args).toContain(
      "--collector.systemd.unit-include=(academy-.+|Academy.*|postgresql@.+|redis-server|nginx|livekit|",
    );
  });

  // Git Bash's ln -s copies instead of linking: on Linux (CI) only.
  it.skipIf(process.platform === "win32")("writes only well-formed commits of /opt/academy into its facts", () => {
    const d = posix(mkdtempSync(join(tmpdir(), "probe-facts-")));
    const r = run(
      [
        `. '${posix(probeScript)}'`,
        `TEXTFILE='${d}/text'; mkdir -p "$TEXTFILE"`,
        `facts_script | sed "s#/opt/academy#${d}/opt#" > '${d}/facts.sh'`,
        `mkdir -p '${d}/opt/portal/releases/0123456789abcdef0123456789abcdef01234567' '${d}/opt/BAD/releases/abc1234' '${d}/opt/admin/releases/not-a-commit'`,
        `ln -s releases/0123456789abcdef0123456789abcdef01234567 '${d}/opt/portal/current'`,
        `ln -s releases/abc1234 '${d}/opt/BAD/current'; ln -s releases/not-a-commit '${d}/opt/admin/current'`,
        `sh '${d}/facts.sh' && cat "$TEXTFILE/academy.prom"`,
      ].join("\n"),
    );
    expect(r.err).toBe("");
    expect(r.out.split("\n").filter((l) => l.startsWith("academy_"))).toEqual([
      'academy_release_info{repo="portal",commit="0123456789abcdef0123456789abcdef01234567"} 1',
    ]);
  });

  it("writes the installed packages, the updates waiting and the components, well-formed only (ADR 0027)", () => {
    const raw = mkdtempSync(join(tmpdir(), "probe-packages-"));
    const d = posix(raw);
    mkdirSync(join(raw, "bin"));
    // Stand-ins for dpkg-query and apt-get: printf reads the \t and \n itself.
    writeFileSync(
      join(raw, "bin/dpkg-query"),
      String.raw`#!/bin/sh
case "$*" in
  *db:Status-Abbrev*) printf 'ii \topenssl\t3.5.1-1\nii \topenssl\t3.5.1-1\nrc \told\t1.0\nii \tbad"name\t1\n' ;;
  *'${"$"}{Package}'*) printf 'libssl3t64\topenssl\n' ;;
  *docker-ce*) printf '5:27.3.1-1~debian.13~trixie' ;;
  *) exit 1 ;;
esac
`,
    );
    writeFileSync(
      join(raw, "bin/apt-get"),
      `#!/bin/sh
echo 'NOTE: This is only a simulation!'
echo 'Inst libssl3t64 [3.5.1-1] (3.5.4-1~deb13u1 Debian-Security:13/stable-security [amd64])'
echo 'Inst newdep (2.0 Debian:13.3/stable [amd64]) []'
echo 'Conf libssl3t64 (3.5.4-1~deb13u1 Debian-Security:13/stable-security [amd64])'
`,
    );
    const r = run(
      [
        `. '${posix(probeScript)}'`,
        `chmod +x '${d}/bin/'*`,
        `packages_script > '${d}/packages.sh'`,
        `PATH='${d}/bin':"$PATH" sh '${d}/packages.sh' '${d}/out.prom' && cat '${d}/out.prom'`,
      ].join("\n"),
    );
    expect(r.err).toBe("");
    const lines = r.out
      .split("\n")
      .filter((l) => l.startsWith("academy_") && !l.startsWith("academy_host_packages_timestamp"));
    expect(lines).toEqual([
      'academy_host_package_info{name="openssl",version="3.5.1-1"} 1',
      'academy_host_update_info{package="libssl3t64",source="openssl",installed="3.5.1-1",candidate="3.5.4-1~deb13u1",origin="Debian-Security:13/stable-security",security="1"} 1',
      'academy_host_update_info{package="newdep",source="newdep",installed="",candidate="2.0",origin="Debian:13.3/stable",security="0"} 1',
      'academy_host_updates_pending{kind="all"} 2',
      'academy_host_updates_pending{kind="security"} 1',
      "academy_host_reboot_required 0",
      'academy_host_component_info{name="docker",version="27.3.1"} 1',
    ]);
    expect(r.out).toMatch(/^academy_host_packages_timestamp_seconds \d+$/m);
  });

  it("takes the console's client certificate by a file or by the CLIENT_CERT_B64 line of a copy", () => {
    expect(readFileSync(probeScript, "utf8")).toMatch(/^CLIENT_CERT_B64=""$/m);
    expect(readFileSync(probeScript, "utf8")).toContain("--client-cert) cert_file=");
  });
});

describe("the firewall", () => {
  it("opens the probe's port to the console's servers only", () => {
    const d = mkdtempSync(join(tmpdir(), "probe-net-"));
    mkdirSync(join(d, "bin"));
    writeFileSync(join(d, "bin", "nft"), "#!/usr/bin/env bash\nexit 0\n", { mode: 0o755 });
    const check = (roles: string) => {
      writeFileSync(join(d, "roles.env"), roles);
      return run(
        `PATH='${posix(join(d, "bin"))}':"$PATH" bash '${posix(join(root, "deploy/academy-network"))}' check`,
        {
          ACADEMY_RELEASE_NOT_ROOT: "test",
          ACADEMY_ROLES_FILE: posix(join(d, "roles.env")),
          ACADEMY_NETWORK_DIR: posix(join(d, "net")),
        },
      );
    };
    const lab = check(
      'ACADEMY_ROLES="lab"\nTHIS_ADDR=10.20.30.30\nPORTAL_ADDRS="10.20.30.10"\nLAB_ADDRS="10.20.30.30"\n',
    );
    expect(lab.err).toBe("");
    expect(lab.out).toContain("ip saddr { 10.20.30.10 } tcp dport 9100 accept");
    expect(lab.out.match(/dport 9100/g)).toHaveLength(1);
    expect(lab.out).toContain("ip saddr { 10.20.30.10 } tcp dport 7071 accept");
    const own = check('ACADEMY_ROLES="lab"\nTHIS_ADDR=10.20.30.30\nPORTAL_ADDRS="10.20.30.10"\nHOST_PROBE_PORT=9200\n');
    expect(own.out).toContain("tcp dport 9200 accept");
    // The console on a machine of its own: only from there.
    const apart = check(
      'ACADEMY_ROLES="lab"\nTHIS_ADDR=10.20.30.30\nPORTAL_ADDRS="10.20.30.10"\nADMIN_ADDRS="10.20.30.11"\n',
    );
    expect(apart.out).toContain("ip saddr { 10.20.30.11 } tcp dport 9100 accept");
    expect(apart.out.match(/dport 9100/g)).toHaveLength(1);
    // The dispatch port for the portal's API and for the console, which pairs new nodes there.
    expect(apart.out).toContain("ip saddr { 10.20.30.10, 10.20.30.11 } tcp dport 7071 accept");
  });

  it("opens LiveKit's media ports on a media server or beside the portal, the role rtc (the portal's ADR 0480)", () => {
    const d = mkdtempSync(join(tmpdir(), "rtc-net-"));
    mkdirSync(join(d, "bin"));
    writeFileSync(join(d, "bin", "nft"), "#!/usr/bin/env bash\nexit 0\n", { mode: 0o755 });
    const check = (roles: string) => {
      writeFileSync(join(d, "roles.env"), roles);
      return run(
        `PATH='${posix(join(d, "bin"))}':"$PATH" bash '${posix(join(root, "deploy/academy-network"))}' check`,
        {
          ACADEMY_RELEASE_NOT_ROOT: "test",
          ACADEMY_ROLES_FILE: posix(join(d, "roles.env")),
          ACADEMY_NETWORK_DIR: posix(join(d, "net")),
        },
      );
    };
    const machine = 'THIS_ADDR=10.20.30.10\nPORTAL_ADDRS="10.20.30.10"\n';
    const web = check(`ACADEMY_ROLES="portal admin web rtc"\n${machine}`);
    expect(web.err).toBe("");
    expect(web.out).toContain("tcp dport { 7881 } accept");
    expect(web.out).toContain("udp dport { 3478, 50000-60000, 30000-40000 } accept");
    expect(check(`ACADEMY_ROLES="portal admin web"\n${machine}`).out).not.toContain("udp dport");
    // Our TURN server (the portal's ADR 0484): certbot's 80, TURN, TURN over TLS and the relays.
    const turn = check(`ACADEMY_ROLES="turn"\nTHIS_ADDR=10.20.30.50\nPORTAL_ADDRS="10.20.30.10"\n`);
    expect(turn.out).toContain("tcp dport { 80, 3478, 5349 } accept");
    expect(turn.out).toContain("udp dport { 3478, 49152-65535 } accept");
    expect(turn.out).not.toContain("443");
  });

  it("forwards only what containers send out, the answers and Docker's published ports", () => {
    const d = mkdtempSync(join(tmpdir(), "fwd-net-"));
    mkdirSync(join(d, "bin"));
    writeFileSync(join(d, "bin", "nft"), "#!/usr/bin/env bash\nexit 0\n", { mode: 0o755 });
    writeFileSync(
      join(d, "roles.env"),
      'ACADEMY_ROLES="portal admin web"\nTHIS_ADDR=10.20.30.10\nDB_ADDRS="10.20.30.20"\n',
    );
    const r = run(
      `PATH='${posix(join(d, "bin"))}':"$PATH" bash '${posix(join(root, "deploy/academy-network"))}' check`,
      {
        ACADEMY_RELEASE_NOT_ROOT: "test",
        ACADEMY_ROLES_FILE: posix(join(d, "roles.env")),
        ACADEMY_NETWORK_DIR: posix(join(d, "net")),
        ACADEMY_SYSTEM_NFT: posix(join(d, "none.conf")),
      },
    );
    expect(r.err).toBe("");
    const forward = r.out.slice(r.out.indexOf("chain forward"));
    expect(forward).toContain("type filter hook forward priority filter; policy drop;");
    expect(forward).toContain("ct state established,related accept");
    expect(forward).toContain('iifname "docker0" accept');
    expect(forward).toContain('iifname "br-*" accept');
    expect(forward).toContain("ct status dnat accept");
  });

  describe("is the machine's only firewall: confirm takes /etc/nftables.conf over, off gives it back", () => {
    const setUp = (system: string) => {
      const d = mkdtempSync(join(tmpdir(), "own-net-"));
      mkdirSync(join(d, "bin"));
      mkdirSync(join(d, "net"));
      mkdirSync(join(d, "systemd"));
      const log = posix(join(d, "calls.log"));
      for (const tool of ["nft", "systemctl"])
        writeFileSync(join(d, "bin", tool), `#!/usr/bin/env bash\necho "${tool} $*" >> '${log}'\nexit 0\n`, {
          mode: 0o755,
        });
      writeFileSync(join(d, "roles.env"), 'ACADEMY_ROLES="portal admin web"\nTHIS_ADDR=10.20.30.10\n');
      writeFileSync(join(d, "net", "academy.nft"), "table inet academy {}\n");
      writeFileSync(join(d, "nftables.conf"), system);
      const tool = (cmd: string) =>
        run(`PATH='${posix(join(d, "bin"))}':"$PATH" bash '${posix(join(root, "deploy/academy-network"))}' ${cmd}`, {
          ACADEMY_RELEASE_NOT_ROOT: "test",
          ACADEMY_ROLES_FILE: posix(join(d, "roles.env")),
          ACADEMY_NETWORK_DIR: posix(join(d, "net")),
          ACADEMY_SYSTEM_NFT: posix(join(d, "nftables.conf")),
          SYSTEMD_DIR: posix(join(d, "systemd")),
        });
      const calls = () => (existsSync(join(d, "calls.log")) ? readFileSync(join(d, "calls.log"), "utf8") : "");
      return { d, tool, calls };
    };
    const dropping =
      "#!/usr/sbin/nft -f\nflush ruleset\ntable inet filter {\n  chain input {\n    type filter hook input priority filter; policy drop;\n    tcp dport 22 accept\n  }\n  chain forward {\n    type filter hook forward priority filter; policy drop;\n  }\n}\n";

    it("keeps the file, leaves a stub, switches nftables.service off and deletes its tables; check says so first", () => {
      const t = setUp(dropping);
      expect(t.tool("check").out).toContain("confirm takes over");
      const r = t.tool("confirm");
      expect(r.status, r.err).toBe(0);
      expect(readFileSync(join(t.d, "net", "nftables.conf.before"), "utf8")).toBe(dropping);
      const stub = readFileSync(join(t.d, "nftables.conf"), "utf8");
      expect(stub).toContain("# academy-network owns this machine's firewall");
      expect(stub).not.toMatch(/^\s*(table|flush)\b/m);
      expect(t.calls()).toContain("systemctl disable nftables.service");
      expect(t.calls()).toContain("nft delete table inet filter");
      expect(r.out).toContain("Took over");
      // A second confirm finds the stub: nothing more taken, the kept file stays the first one.
      const again = t.tool("confirm");
      expect(again.out).not.toContain("Took over");
      expect(readFileSync(join(t.d, "net", "nftables.conf.before"), "utf8")).toBe(dropping);
      // off: the file back as it was, the service on again.
      const off = t.tool("off");
      expect(off.status, off.err).toBe(0);
      expect(readFileSync(join(t.d, "nftables.conf"), "utf8")).toBe(dropping);
      expect(existsSync(join(t.d, "net", "nftables.conf.before"))).toBe(false);
      expect(t.calls()).toContain("systemctl enable nftables.service");
    }, 60_000);

    it("leaves a file that drops nothing, and never deletes iptables' (Docker's) table names", () => {
      const open =
        "#!/usr/sbin/nft -f\ntable inet filter {\n  chain input {\n    type filter hook input priority filter;\n  }\n}\n";
      const t = setUp(open);
      expect(t.tool("confirm").status).toBe(0);
      expect(readFileSync(join(t.d, "nftables.conf"), "utf8")).toBe(open);
      expect(t.calls()).not.toContain("nftables.service");
      const ipt = setUp(
        "table ip filter {\n  chain INPUT {\n    type filter hook input priority 0; policy drop;\n  }\n}\n",
      );
      const r = ipt.tool("confirm");
      expect(r.status, r.err).toBe(0);
      expect(r.out).toContain("left the table ip filter");
      expect(ipt.calls()).not.toContain("nft delete table ip filter");
    }, 60_000);

    it("loads after nftables.service, so a kept file's flush ruleset can't clear the rules at boot", () => {
      const t = setUp("");
      expect(t.tool("confirm").status).toBe(0);
      const unit = readFileSync(join(t.d, "systemd", "academy-network.service"), "utf8");
      expect(unit).toMatch(/^After=nftables\.service$/m);
      expect(unit).toMatch(/^Before=network-pre\.target$/m);
    }, 60_000);
  });

  describe("status: whether it is the machine's only firewall", () => {
    // nft as the machine has it: the tables loaded now (list ruleset), academy's among them or not.
    const setUp = (ruleset: string, unit: string | null) => {
      const d = mkdtempSync(join(tmpdir(), "status-net-"));
      mkdirSync(join(d, "bin"));
      mkdirSync(join(d, "systemd"));
      writeFileSync(join(d, "ruleset"), ruleset);
      writeFileSync(
        join(d, "bin", "nft"),
        `#!/usr/bin/env bash\nr='${posix(join(d, "ruleset"))}'\ncase "$*" in\n  "list ruleset") cat "$r" ;;\n  "list table inet academy") grep -q '^table inet academy' "$r" ;;\nesac\n`,
        { mode: 0o755 },
      );
      writeFileSync(join(d, "roles.env"), 'ACADEMY_ROLES="lab"\nTHIS_ADDR=10.20.30.30\nPORTAL_ADDRS="10.20.30.10"\n');
      if (unit !== null) writeFileSync(join(d, "systemd", "academy-network.service"), unit);
      return run(
        `PATH='${posix(join(d, "bin"))}':"$PATH" bash '${posix(join(root, "deploy/academy-network"))}' status`,
        {
          ACADEMY_RELEASE_NOT_ROOT: "test",
          ACADEMY_ROLES_FILE: posix(join(d, "roles.env")),
          ACADEMY_NETWORK_DIR: posix(join(d, "net")),
          ACADEMY_SYSTEM_NFT: posix(join(d, "none.conf")),
          SYSTEMD_DIR: posix(join(d, "systemd")),
        },
      );
    };
    const academy =
      'table inet academy {\n\tchain forward {\n\t\ttype filter hook forward priority filter; policy drop;\n\t\tiifname "docker0" accept\n\t}\n}\n';
    // Docker's own table (iptables-nft): its FORWARD drops by default and lets its containers out itself.
    const docker =
      "table ip filter {\n\tchain FORWARD {\n\t\ttype filter hook forward priority filter; policy drop;\n\t}\n}\n";
    const unitNow = "[Unit]\nBefore=network-pre.target\nAfter=nftables.service\n";

    it("is content with academy's rules confirmed and only Docker's tables beside them", () => {
      const r = setUp(academy + docker, unitNow);
      expect(r.status, r.out + r.err).toBe(0);
      expect(r.out).toContain("academy-network is the machine's only firewall");
    }, 60_000);

    it("names a second table that drops forwarded packets: it stops containers", () => {
      const other =
        'table inet filter {\n\tchain forward {\n\t\ttype filter hook forward priority filter; policy drop;\n\t\tiifname "docker0" accept\n\t}\n}\n';
      const r = setUp(academy + docker + other, unitNow);
      expect(r.status).toBe(1);
      expect(r.out).toContain("a second firewall drops forwarded packets: inet filter.");
    }, 60_000);

    it("says what is to do when the rules aren't loaded, not confirmed, or confirmed by an older version", () => {
      const none = setUp(docker, null);
      expect(none.status).toBe(1);
      expect(none.out).toContain("the rules aren't loaded");
      expect(none.out).toContain("not confirmed");
      const older = setUp(academy, "[Unit]\nBefore=network-pre.target\n");
      expect(older.status).toBe(1);
      expect(older.out).toContain("confirm once more");
    }, 60_000);
  });
});

describe("roles.env and the firewall tool", () => {
  // Many short shell processes in a row: Git Bash on Windows starts each slowly (local runs took 23-29 s,
  // over the 15 s of a developer machine), so 60 s, as the firewall cases above.
  it("keeps what the file has, adds this machine's role, and lets what is set now win", { timeout: 60_000 }, () => {
    const d = mkdtempSync(join(tmpdir(), "roles-env-"));
    const file = posix(join(d, "roles.env"));
    writeFileSync(
      join(d, "roles.env"),
      [
        'ACADEMY_ROLES="portal"',
        "THIS_ADDR=10.20.30.10",
        'PORTAL_ADDRS="10.20.30.10"',
        'LAB_ADDRS="10.20.30.30"',
        "SSH_PORT=2222",
        // The portal's installer writes the media servers' keys (its ADR 0480): they stay too.
        'RTC_ADDRS="10.20.30.40"',
        "RTC_REDIS_PORT=6381",
        'TURN_UDP_PORTS="3478 40000-49999"',
        "",
      ].join("\n"),
    );
    const r = run(
      `. '${posix(join(root, "deploy/lib.sh"))}'; DB_ADDRS=10.20.30.20 write_roles_env '${file}' admin && cat '${file}'`,
    );
    expect(r.err).toBe("");
    expect(r.out).toContain('ACADEMY_ROLES="portal admin"');
    expect(r.out).toContain('LAB_ADDRS="10.20.30.30"');
    expect(r.out).toContain('DB_ADDRS="10.20.30.20"');
    expect(r.out).toContain("SSH_PORT=2222");
    expect(r.out).toContain('RTC_ADDRS="10.20.30.40"');
    expect(r.out).toContain("RTC_REDIS_PORT=6381");
    expect(r.out).toContain('TURN_UDP_PORTS="3478 40000-49999"');
    const again = run(
      `. '${posix(join(root, "deploy/lib.sh"))}'; write_roles_env '${file}' admin && grep ACADEMY_ROLES '${file}'`,
    );
    expect(again.out.trim()).toBe('ACADEMY_ROLES="portal admin"');
  });

  it("has a version, so the newer copy of the console's and the portal's stays", () => {
    const r = run(`bash '${posix(join(root, "deploy/academy-network"))}' version`);
    expect(r.out.trim()).toMatch(/^[0-9]+$/);
    expect(readFileSync(join(root, "deploy/lib.sh"), "utf8")).toContain('if [ "$want" -gt "$have" ]; then');
  });

  it("shows the update what the firewall needs, never failing it (network_status)", () => {
    const d = mkdtempSync(join(tmpdir(), "net-status-"));
    const tool = join(d, "academy-network");
    writeFileSync(
      tool,
      '#!/usr/bin/env bash\ncase $1 in version) echo 6 ;; status) echo "!! a second firewall drops forwarded packets: inet filter."; exit 1 ;; esac\n',
      { mode: 0o755 },
    );
    const r = run(`. '${posix(join(root, "deploy/lib.sh"))}'; set -euo pipefail; network_status; echo after`, {
      ACADEMY_NETWORK_TOOL: posix(tool),
    });
    expect(r.out).toContain("firewall: !! a second firewall drops forwarded packets: inet filter.");
    expect(r.out).toContain("after");
    expect(shellText("deploy/update.sh")).toMatch(/network_tool "\$dir\/deploy\/academy-network"\n\s+network_status/);
  });

  it("says it exists in the portal too (lab nodes have no console), like the other shared files", () => {
    expect(readFileSync(join(root, "deploy/academy-network"), "utf8")).toContain(
      "This file exists in both repositories, byte for byte",
    );
  });
});

describe("the console's installer and systemd-oomd", () => {
  it("installs it before the limits are set, so provision.sh finds it (Debian ships it apart from systemd)", () => {
    const install = shellText("install.sh");
    expect(install).toMatch(/apt-get install -y -qq systemd-oomd >\/dev\/null 2>&1 \|\| true/);
    expect(install.indexOf("\n  limits\n")).toBeGreaterThan(install.indexOf("debian | ubuntu) packages_apt ;;"));
  });
});
