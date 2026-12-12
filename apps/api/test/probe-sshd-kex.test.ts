/**
 * Whether a server's sshd offers a post-quantum key exchange (the post-quantum overview): the host probe's
 * deploy/host-probe/probe-cert.sh writes academy_sshd_kex_mlkem 1|0 into its facts from `sshd -T`, and nothing
 * where sshd isn't. A stand-in sshd prints the key exchanges.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const bash =
  process.platform === "win32" && existsSync("C:/Program Files/Git/bin/bash.exe")
    ? "C:/Program Files/Git/bin/bash.exe"
    : "bash";
const root = resolve(import.meta.dirname, "../../..").replace(/\\/g, "/");

/** Runs the probe's sshd facts with a stand-in sshd printing `kex` (none: no sshd); the facts file or null. */
function facts(kex: string | null): string | null {
  const d = mkdtempSync(join(tmpdir(), "probe-sshd-")).replace(/\\/g, "/");
  const sshd = `${d}/sshd`;
  if (kex !== null) writeFileSync(sshd, `#!/bin/sh\necho "port 22"\necho "kexalgorithms ${kex}"\n`, { mode: 0o755 });
  writeFileSync(`${d}/academy-sshd.prom`, "academy_sshd_kex_mlkem 1\n");
  const r = spawnSync(
    bash,
    [
      "-c",
      `HOST_PROBE_SSHD="${sshd}" HOST_PROBE_TEXTFILE="${d}" . "${root}/deploy/host-probe/probe-cert.sh" && sshd_facts`,
    ],
    { encoding: "utf8" },
  );
  expect(r.status, r.stderr).toBe(0);
  const out = `${d}/academy-sshd.prom`;
  return existsSync(out) ? readFileSync(out, "utf8") : null;
}

describe("the probe's sshd key exchange fact", () => {
  it("is 1 for the hybrid ML-KEM or sntrup761 exchange, 0 for classic ones only", () => {
    expect(facts("mlkem768x25519-sha256,curve25519-sha256")).toContain("\nacademy_sshd_kex_mlkem 1\n");
    expect(facts("sntrup761x25519-sha512@openssh.com,curve25519-sha256")).toContain("\nacademy_sshd_kex_mlkem 1\n");
    expect(facts("curve25519-sha256,ecdh-sha2-nistp256")).toContain("\nacademy_sshd_kex_mlkem 0\n");
    expect(facts("curve25519-sha256")).toMatch(
      /^# HELP academy_sshd_kex_mlkem .*\n# TYPE academy_sshd_kex_mlkem gauge\n/,
    );
  }, 120_000);

  it("is left out where there is no sshd, and one of before goes", () => {
    expect(facts(null)).toBeNull();
  }, 60_000);
});
