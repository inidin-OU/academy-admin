/**
 * The host probes' certificates as they rotate (ADR 0031, post-quantum stage 2). The console's probe client
 * certificate (deploy/probe-client-cert.sh): a year at most, the next one 90 days before the end in client-ca.crt,
 * the switch 30 days later. A server's probe (deploy/host-probe/probe-cert.sh): its own certificate renewed with the
 * same key (the console pins the key), the console's certificates taken only when they are client CAs and one has a
 * key the probe trusts now, and the certificates' ends in the probe's facts. Real openssl; stand-ins for chown and
 * systemctl; the time is moved by the certificates' lifetimes, not by the clock.
 */
import { spawnSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { certEndsOf, clientBundle } from "../src/server-probes/cert-ends.js";
import { keySha256, pinMatches } from "../src/server-probes/pins.js";

const bash =
  process.platform === "win32" && existsSync("C:/Program Files/Git/bin/bash.exe")
    ? "C:/Program Files/Git/bin/bash.exe"
    : "bash";
const root = resolve(import.meta.dirname, "../../..").replace(/\\/g, "/");
// Git Bash would make openssl's -subj "/CN=…" a Windows path; drive-letter paths need no conversion.
const sh = (script: string) =>
  spawnSync(bash, ["-c", script], { encoding: "utf8", env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
const openssl = sh("openssl version").status === 0;
const stubs = 'chown() { :; }; systemctl() { echo "systemctl $*"; }; hostname() { echo test; }';
const folder = () => mkdtempSync(join(tmpdir(), "probe-certs-")).replace(/\\/g, "/");
const count = (file: string) => (readFileSync(file, "utf8").match(/BEGIN CERTIFICATE/g) ?? []).length;

describe.skipIf(!openssl)("the console's probe client certificate", () => {
  const run = (d: string, vars = "") =>
    sh(`${stubs}; export -f chown; ${vars} bash "${root}/deploy/probe-client-cert.sh" "${d}"; echo "rc $?"`);

  it("makes it for a year, then the next one 90 days before the end, and switches 30 days later or before the end", () => {
    const d = folder();
    // A year's one: made, nothing more to do.
    let r = run(d);
    expect(r.stdout, r.stderr).toContain("new probe client certificate");
    expect(r.stdout).not.toContain("the next one is made");
    expect(count(`${d}/client-ca.crt`)).toBe(1);
    expect(run(d).stdout).toBe("rc 0\n");
    // One with 80 days left: the next one comes into client-ca.crt, the current one stays in use.
    const f = folder();
    r = run(f, "PROBE_CLIENT_DAYS=80");
    expect(r.stdout).toContain("the next one is made");
    expect(r.stdout).not.toContain("switched");
    expect(count(`${f}/client-ca.crt`)).toBe(2);
    const first = readFileSync(`${f}/client.crt`, "utf8");
    expect(run(f).stdout).toBe("rc 0\n");
    expect(readFileSync(`${f}/client.crt`, "utf8")).toBe(first);
    // A current one with 20 days left: switched at once.
    const e = folder();
    run(e, "PROBE_CLIENT_DAYS=20");
    r = run(e);
    expect(r.stdout).toContain("switched to the next one");
    expect(count(`${e}/client-ca.crt`)).toBe(1);
    const cert = new X509Certificate(readFileSync(`${e}/client.crt`));
    expect(new Date(cert.validTo).getTime() - Date.now()).toBeLessThanOrEqual(366 * 86_400_000);
    expect(cert.ca).toBe(true);
  }, 180_000);
});

describe.skipIf(!openssl)("a server's probe certificates", () => {
  /** A probe's folder: its certificate for 10.0.0.5 (days), the console's certificate it trusts. */
  function probe(days: number) {
    const d = folder();
    for (const sub of ["conf", "spool", "text", "tmp"]) mkdirSync(`${d}/${sub}`);
    sh(
      `cd "${d}/conf" && openssl req -x509 -new -nodes -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -days ${days} -keyout server.key -out server.crt -subj "/CN=probe" -addext "subjectAltName=IP:10.0.0.5" -addext "extendedKeyUsage=serverAuth" 2>/dev/null`,
    );
    const console = (name: string, dir = `${d}/conf`) =>
      sh(
        `cd "${dir}" && openssl req -x509 -new -nodes -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -days 30 -keyout ${name}.key -out ${name}.crt -subj "/CN=${name}" -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,digitalSignature,keyCertSign" -addext "extendedKeyUsage=clientAuth" 2>/dev/null`,
      );
    console("console");
    sh(`cp "${d}/conf/console.crt" "${d}/conf/client-ca.crt"`);
    const rotate = () =>
      sh(
        `${stubs}; id() { echo 0; }; export -f chown systemctl hostname id; TMPDIR="${d}/tmp" HOST_PROBE_CONF="${d}/conf" HOST_PROBE_CERT_SPOOL="${d}/spool" HOST_PROBE_TEXTFILE="${d}/text" bash "${root}/deploy/host-probe/probe-cert.sh" rotate; echo "rc $?"`,
      );
    return { d, rotate, console };
  }

  it("renews its own certificate with the same key 60 days before the end: the console's pin holds", () => {
    const { d, rotate } = probe(30);
    const before = new X509Certificate(readFileSync(`${d}/conf/server.crt`));
    const r = rotate();
    expect(r.stdout, r.stderr).toContain("certificate renewed with its key");
    expect(r.stdout).toContain("systemctl restart prometheus-node-exporter");
    const after = new X509Certificate(readFileSync(`${d}/conf/server.crt`));
    expect(after.fingerprint256).not.toBe(before.fingerprint256);
    expect(keySha256(after)).toBe(keySha256(before));
    expect(after.checkIP("10.0.0.5")).toBe("10.0.0.5");
    const pin = { certSha256: before.fingerprint256, keySha256: keySha256(before), nextKeySha256: null };
    expect(pinMatches(pin, { cert: after.fingerprint256, key: keySha256(after) })).toBe(true);
    // A year at most, and nothing more to do now.
    expect(new Date(after.validTo).getTime() - Date.now()).toBeLessThanOrEqual(366 * 86_400_000);
    expect(rotate().stdout).toBe("rc 0\n");
    // Its end in the facts, for the console's warning.
    expect(readFileSync(`${d}/text/academy-certs.prom`, "utf8")).toMatch(
      /academy_cert_not_after_seconds\{cert="probe"\} \d{10}/,
    );
  }, 180_000);

  it("takes the console's next certificate only beside one it trusts, and only client CAs", () => {
    const { d, rotate, console } = probe(300);
    const other = folder();
    console("next", other);
    console("stranger", other);
    // The current one and the next one: taken.
    writeFileSync(
      `${d}/spool/client-ca.pem`,
      readFileSync(`${d}/conf/console.crt`, "utf8") + readFileSync(`${other}/next.crt`, "utf8"),
    );
    let r = rotate();
    expect(r.stdout, r.stderr).toContain("the console's probe certificates taken (2)");
    expect(count(`${d}/conf/client-ca.crt`)).toBe(2);
    expect(existsSync(`${d}/spool/client-ca.pem`)).toBe(false);
    // A certificate whose key the probe never trusted: refused, the client CA stays.
    writeFileSync(`${d}/spool/client-ca.pem`, readFileSync(`${other}/stranger.crt`, "utf8"));
    r = rotate();
    expect(r.stdout).toContain("were refused");
    expect(count(`${d}/conf/client-ca.crt`)).toBe(2);
    // A server's certificate (no client CA) among them: refused.
    writeFileSync(
      `${d}/spool/client-ca.pem`,
      readFileSync(`${d}/conf/console.crt`, "utf8") + readFileSync(`${d}/conf/server.crt`, "utf8"),
    );
    expect(rotate().stdout).toContain("were refused");
  }, 180_000);
});

describe.skipIf(!openssl)("a server's pull of the console's certificates", () => {
  // Its RETURN trap outlived pull: main's return found dir unset, set -u ended every run with 1 (11.12.2026).
  it("ends with 0 when the console can't be reached, and leaves no folder behind", () => {
    const d = folder();
    for (const sub of ["conf", "spool", "tmp"]) mkdirSync(`${d}/${sub}`);
    sh(
      `cd "${d}/conf" && openssl req -x509 -new -nodes -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -days 30 -keyout server.key -out server.crt -subj "/CN=probe" 2>/dev/null && cp server.crt client-ca.crt`,
    );
    writeFileSync(`${d}/conf/host-update.env`, "CONSOLE=127.0.0.1\nPORT=1\n");
    const r = sh(
      `TMPDIR="${d}/tmp" HOST_PROBE_CONF="${d}/conf" HOST_PROBE_CERT_SPOOL="${d}/spool" bash "${root}/deploy/host-probe/probe-cert.sh" pull; echo "rc $?"`,
    );
    expect(r.stderr).not.toContain("unbound variable");
    expect(r.stdout).toBe("rc 0\n");
    expect(readdirSync(`${d}/tmp`)).toEqual([]);
  }, 60_000);
});

describe("the console's pins by key", () => {
  it("counts the pinned key, the announced next one, and a pin of before by its certificate", () => {
    const pin = { certSha256: "AA", keySha256: "k1", nextKeySha256: "k2" };
    expect(pinMatches(pin, { cert: "BB", key: "k1" })).toBe(true);
    expect(pinMatches(pin, { cert: "BB", key: "k2" })).toBe(true);
    expect(pinMatches(pin, { cert: "AA", key: "k3" })).toBe(false);
    expect(pinMatches({ certSha256: "AA", keySha256: null, nextKeySha256: null }, { cert: "AA", key: "k3" })).toBe(
      true,
    );
  });
});

describe("the certificates' ends in the server status", () => {
  it("reads the probe's facts, skips odd names, and counts the console's bundle", () => {
    const at = Math.floor(Date.UTC(2027, 0, 1) / 1000);
    const ends = certEndsOf([
      { name: "academy_cert_not_after_seconds", labels: { cert: "probe" }, value: at },
      { name: "academy_cert_not_after_seconds", labels: { cert: "lab_ca" }, value: at },
      { name: "academy_cert_not_after_seconds", labels: { cert: "<b>" }, value: at },
      { name: "node_load1", labels: {}, value: 1 },
    ]);
    expect(ends).toEqual([
      { cert: "lab_ca", notAfter: "2027-01-01T00:00:00.000Z" },
      { cert: "probe", notAfter: "2027-01-01T00:00:00.000Z" },
    ]);
    const d = folder();
    expect(clientBundle(`${d}/client.crt`)).toBeNull();
    const pem = "-----BEGIN CERTIFICATE-----\nA\n-----END CERTIFICATE-----\n";
    writeFileSync(`${d}/client-ca.crt`, pem + pem);
    expect(clientBundle(`${d}/client.crt`)?.count).toBe(2);
  });
});
