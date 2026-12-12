/**
 * The host probe's node_exporter and its ML-DSA certificate (ADR 0034; the portal's ADR 0625, post-quantum 3a-3).
 * deploy/host-probe/install.sh installs the pinned upstream release (a Go 1.27 build) only from an archive whose SHA-256
 * is the pinned one; its own unit keeps the package's name. probe-cert.sh moves a probe to ML-DSA-65 only while its
 * node_exporter is a Go 1.27 build, and writes the key seed-only (the one form Go reads). The console's probe client
 * certificate stays EC: Go 1.27 can't check an ML-DSA client certificate. Stand-ins for curl, uname, chown and
 * systemctl; real sha256sum, tar and openssl (the ML-DSA parts only where openssl knows ML-DSA-65).
 */
import { spawnSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { keySha256 } from "../src/server-probes/pins.js";

const bash =
  process.platform === "win32" && existsSync("C:/Program Files/Git/bin/bash.exe")
    ? "C:/Program Files/Git/bin/bash.exe"
    : "bash";
const root = resolve(import.meta.dirname, "../../..").replace(/\\/g, "/");
const install = `${root}/deploy/host-probe/install.sh`;
const probeCert = `${root}/deploy/host-probe/probe-cert.sh`;
const sh = (script: string) =>
  spawnSync(bash, ["-c", script], { encoding: "utf8", env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
const folder = () => mkdtempSync(join(tmpdir(), "probe-exporter-")).replace(/\\/g, "/");
// ML-DSA-65 in the seed-only form needs OpenSSL 3.5 (-provparam ml-dsa.output_formats).
const mldsa =
  sh("openssl genpkey -algorithm ML-DSA-65 -provparam ml-dsa.output_formats=seed-only -out /dev/null").status === 0;
const stubs = 'chown() { :; }; systemctl() { echo "systemctl $*"; }; hostname() { echo test; }; id() { echo 0; }';

/** A stand-in node_exporter that tells its Go version like the real one does. */
function fakeExporter(dir: string, go: string): string {
  const bin = `${dir}/node_exporter`;
  writeFileSync(
    bin,
    `#!/bin/sh\necho "node_exporter, version 1.13.0 (branch: HEAD, revision: c8a8fa9)"\necho "  build user: root"\necho "  go version: ${go}"\n`,
  );
  sh(`chmod 0755 "${bin}"`);
  return bin;
}

describe("the probe's node_exporter", () => {
  const text = readFileSync(install, "utf8");

  it("is the pinned upstream release, with a SHA-256 for each architecture, never Debian's package", () => {
    expect(text).toMatch(/^NODE_EXPORTER_VERSION=\d+\.\d+\.\d+$/m);
    expect(text).toMatch(/^NODE_EXPORTER_SHA256_AMD64=[0-9a-f]{64}$/m);
    expect(text).toMatch(/^NODE_EXPORTER_SHA256_ARM64=[0-9a-f]{64}$/m);
    expect(text).not.toMatch(/apt-get install[^\n]*prometheus-node-exporter/);
    // The archive is checked before anything of it is unpacked.
    const body = text.slice(text.indexOf("install_exporter() {"));
    expect(body.indexOf("sha256sum -c")).toBeGreaterThan(0);
    expect(body.indexOf("sha256sum -c")).toBeLessThan(body.indexOf("tar -xzf"));
    // versions.json names the same release (the versions bench).
    const versions = JSON.parse(readFileSync(`${root}/versions.json`, "utf8")) as {
      pins: Record<string, { file: string; value: string }>;
    };
    const pinned = Object.values(versions.pins).filter((p) => p.file === "deploy/host-probe/install.sh");
    expect(pinned.map((p) => p.value).sort()).toEqual(
      [
        /^NODE_EXPORTER_VERSION=(.+)$/m.exec(text)![1],
        /^NODE_EXPORTER_SHA256_AMD64=(.+)$/m.exec(text)![1],
        /^NODE_EXPORTER_SHA256_ARM64=(.+)$/m.exec(text)![1],
      ].sort(),
    );
  });

  /** install_exporter with an archive of a stand-in binary that curl "downloads"; $1: the SHA-256 the script pins. */
  function installWith(pin: (real: string) => string) {
    const d = folder();
    const name = "node_exporter-1.13.0.linux-amd64";
    mkdirSync(`${d}/src/${name}`, { recursive: true });
    fakeExporter(`${d}/src/${name}`, "go1.27.4");
    // Relative: Git Bash's tar takes "D:" for a remote host.
    sh(`cd "${d}/src" && tar -czf ../archive.tar.gz ${name}`);
    const real = createHash("sha256")
      .update(readFileSync(`${d}/archive.tar.gz`))
      .digest("hex");
    const r = sh(
      [
        `. "${install}"`,
        `uname() { echo x86_64; }`,
        `curl() { while [ $# -gt 0 ]; do [ "$1" = -o ] && cp "${d}/archive.tar.gz" "$2"; shift; done; }`,
        `NODE_EXPORTER_SHA256_AMD64=${pin(real)}`,
        `BIN="${d}/lib/node_exporter"`,
        `install_exporter; echo "rc $?"`,
      ].join("\n"),
    );
    return { d, r };
  }

  it("installs the binary only from an archive whose SHA-256 is the pinned one", () => {
    const good = installWith((real) => real);
    expect(good.r.stdout, good.r.stderr).toContain("node_exporter 1.13.0 (go1.27.4)");
    expect(good.r.stdout).toContain("rc 0");
    expect(readFileSync(`${good.d}/lib/node_exporter.release`, "utf8")).toMatch(/^1\.13\.0 [0-9a-f]{64}\n$/);

    const bad = installWith(() => "0".repeat(64));
    expect(bad.r.stderr).toContain("the archive's SHA-256 is not the pinned one");
    expect(bad.r.stdout).not.toContain("rc 0");
    expect(existsSync(`${bad.d}/lib/node_exporter`)).toBe(false);
  }, 60_000);

  it("runs as its own unit under the package's name, as prometheus, with the arguments of the defaults file", () => {
    const d = folder();
    const r = sh(
      `. "${install}"; SYSTEMD_DIR="${d}"; BIN=/usr/local/lib/academy-host-probe/node_exporter; exporter_unit; cat "${d}/prometheus-node-exporter.service"`,
    );
    expect(r.stdout).toContain("User=prometheus");
    expect(r.stdout).toContain("EnvironmentFile=/etc/default/prometheus-node-exporter");
    expect(r.stdout).toContain("ExecStart=/usr/local/lib/academy-host-probe/node_exporter $ARGS");
    expect(r.stdout).toContain("NoNewPrivileges=yes");
  });
});

describe("the probe's move to ML-DSA-65", () => {
  it("knows a node_exporter built with Go 1.27 or later from an older one", () => {
    const d = folder();
    const check = (go: string | null) => {
      const bin = go ? fakeExporter(d, go) : `${d}/missing`;
      return sh(`. "${probeCert}"; BIN="${bin}"; exporter_reads_mldsa && echo yes || echo no`).stdout.trim();
    };
    expect(check("go1.26.10")).toBe("no");
    expect(check("go1.24.4")).toBe("no");
    expect(check("go1.27.4")).toBe("yes");
    expect(check("go1.28.0")).toBe("yes");
    expect(check(null)).toBe("no");
  });

  /** A probe with an EC certificate for 10.0.0.5, the update helper's settings, and a node_exporter of Go `go`. */
  function ecProbe(go: string) {
    const d = folder();
    for (const sub of ["conf", "spool", "text", "tmp"]) mkdirSync(`${d}/${sub}`);
    sh(
      `cd "${d}/conf" && openssl req -x509 -new -nodes -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -days 300 -keyout server.key -out server.crt -subj "/CN=probe" -addext "subjectAltName=IP:10.0.0.5" -addext "extendedKeyUsage=serverAuth" 2>/dev/null && cp server.crt client-ca.crt && echo 'CONSOLE=10.0.0.1' > host-update.env`,
    );
    const bin = fakeExporter(d, go);
    const rotate = () =>
      sh(
        `${stubs}; export -f chown systemctl hostname id; TMPDIR="${d}/tmp" HOST_PROBE_BIN="${bin}" HOST_PROBE_CONF="${d}/conf" HOST_PROBE_CERT_SPOOL="${d}/spool" HOST_PROBE_TEXTFILE="${d}/text" bash "${probeCert}" rotate; echo "rc $?"`,
      );
    return { d, rotate };
  }

  it("keeps an EC key while node_exporter is an older Go build: no next key it couldn't show", () => {
    const { d, rotate } = ecProbe("go1.26.10");
    const r = rotate();
    expect(r.stdout, r.stderr).not.toContain("a next key");
    expect(existsSync(`${d}/conf/next.crt`)).toBe(false);
  }, 60_000);

  it.skipIf(!mldsa)(
    "makes the next key ML-DSA-65, seed-only, once node_exporter is a Go 1.27 build",
    () => {
      const { d, rotate } = ecProbe("go1.27.4");
      const r = rotate();
      expect(r.stdout, r.stderr).toContain("a next key (ml-dsa-65) waits until the console took it");
      // Seed-only: 54 bytes of PKCS#8 (go1.27 refuses OpenSSL's default with the expanded key).
      const pem = readFileSync(`${d}/conf/next.key`, "utf8");
      expect(Buffer.from(pem.replace(/-----[^-]+-----|\s/g, ""), "base64").length).toBe(54);
      const next = new X509Certificate(readFileSync(`${d}/conf/next.crt`));
      expect(next.publicKey.asymmetricKeyType).toBe("ml-dsa-65");
      expect(next.checkIP("10.0.0.5")).toBe("10.0.0.5");
      // The console pins it by its key like any other.
      expect(keySha256(next)).toMatch(/^[0-9a-f]{64}$/);
      // The current certificate stays until the console took the announcement.
      expect(new X509Certificate(readFileSync(`${d}/conf/server.crt`)).publicKey.asymmetricKeyType).toBe("ec");
    },
    60_000,
  );

  it.skipIf(!mldsa)("gives a new probe an ML-DSA-65 key in the seed-only form", () => {
    const d = folder();
    const r = sh(`. "${install}"; new_probe_key "${d}/k.pem" && echo made`);
    expect(r.stdout, r.stderr).toContain("made");
    const pem = readFileSync(`${d}/k.pem`, "utf8");
    expect(Buffer.from(pem.replace(/-----[^-]+-----|\s/g, ""), "base64").length).toBe(54);
  });
});

describe("the console's probe client certificate", () => {
  it("refuses ML-DSA-65 while node_exporter (Go 1.27) can't check an ML-DSA client certificate", () => {
    const d = folder();
    const r = sh(`PROBE_CLIENT_KEY_ALG=ml-dsa-65 bash "${root}/deploy/probe-client-cert.sh" "${d}"; echo "rc $?"`);
    expect(r.stderr).toContain("PROBE_CLIENT_KEY_ALG=ml-dsa-65 waits");
    expect(r.stdout).not.toContain("rc 0");
    expect(existsSync(`${d}/client.key`)).toBe(false);
  });
});
