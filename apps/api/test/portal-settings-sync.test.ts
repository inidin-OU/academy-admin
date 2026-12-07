// Exercises “sync_portal_settings (deploy/lib.sh)” with temporary directories.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/*
 * deploy/lib.sh sync_portal_settings: what the console copies from the portal's settings on every
 * deploy. Here the lab's ways (the portal's ADR 0213 and its addendum): our nodes join through
 * the portal's door in the private network (its LAB_DOOR_URL with its lab CA), a self-hoster's through
 * its tunnel.
 */
const bash =
  process.platform === "win32" && existsSync("C:/Program Files/Git/bin/bash.exe")
    ? "C:/Program Files/Git/bin/bash.exe"
    : "bash";
const posix = (p: string) => p.replace(/\\/g, "/");
const lib = posix(fileURLToPath(new URL("../../../deploy/lib.sh", import.meta.url)));

function sync(
  portal: string,
  console = "PORT=4100\nPORTAL_LAB_DOOR_URL=https://10.0.0.9:4443\n",
  keyFile?: string,
): Record<string, string> {
  const dir = posix(mkdtempSync(join(tmpdir(), "console-sync-")));
  writeFileSync(`${dir}/portal.env`, portal);
  writeFileSync(`${dir}/console.env`, console);
  // The shared keys' folder of this machine (deploy/keys.sh): empty unless the case gives the console's key file.
  mkdirSync(`${dir}/keys`);
  if (keyFile) writeFileSync(`${dir}/keys/console-kms-key.env`, `CONSOLE_KMS_KEY=${keyFile}\n`);
  const r = spawnSync(bash, ["-c", `. "${lib}" && sync_portal_settings "${dir}/portal.env" "${dir}/console.env"`], {
    encoding: "utf8",
    env: { ...process.env, ACADEMY_KEYS_DIR: `${dir}/keys` },
  });
  expect(r.stderr).toBe("");
  const out = readFileSync(`${dir}/console.env`, "utf8");
  return Object.fromEntries(
    out
      .split("\n")
      .filter((l) => /^[A-Z_]+=/.test(l))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
  );
}

describe("sync_portal_settings (deploy/lib.sh)", () => {
  it("copies the portal's lab door with its CA, and drops an old one", () => {
    const door = sync(
      "PUBLIC_API_URL=https://api.academy.test\nLAB_DOOR_URL=https://10.20.30.10:4443\nLAB_DOOR_CA_FILE=/etc/academy/lab-ca.crt\n",
    );
    expect(door).toMatchObject({
      PORT: "4100",
      PORTAL_API_URL: "https://api.academy.test",
      PORTAL_LAB_DOOR_URL: "https://10.20.30.10:4443",
      PORTAL_LAB_TUNNEL: "false",
    });
  });

  it("copies no door without its CA, nor one that isn't https://<IPv4>:<port>", () => {
    expect(sync("LAB_DOOR_URL=https://10.20.30.10:4443\n")).not.toHaveProperty("PORTAL_LAB_DOOR_URL");
    expect(
      sync("LAB_DOOR_URL=https://lab.example.test:4443\nLAB_DOOR_CA_FILE=/etc/academy/lab-ca.crt\n"),
    ).not.toHaveProperty("PORTAL_LAB_DOOR_URL");
    expect(
      sync("LAB_DOOR_URL=https://10.20.30.10:4443;rm\nLAB_DOOR_CA_FILE=/etc/academy/lab-ca.crt\n"),
    ).not.toHaveProperty("PORTAL_LAB_DOOR_URL");
  });

  it("still says whether a self-hoster's tunnel is set up", () => {
    const tunnel = sync("LAB_TUNNEL_ENDPOINT=api.academy.test:51820\nLAB_TUNNEL_HUB_KEY=x\n");
    expect(tunnel).toMatchObject({ PORTAL_LAB_TUNNEL: "true" });
    expect(tunnel).not.toHaveProperty("PORTAL_LAB_DOOR_URL");
  });

  it("copies no mail switches any more, and drops those an older deploy copied (ADR 0002)", () => {
    const env = sync(
      "MAIL_RELAY_DIR=/etc/postfix/academy\nMAIL_REPLY_DOMAIN=academy.test\nMAIL_FROM=Academy <no-reply@academy.test>\n",
      "PORT=4100\n# Copied from the portal by every deploy (old): change them there.\nMAIL_RELAY_AVAILABLE=false\nMAIL_REPLY_DOMAIN=old.test\n",
    );
    expect(env).toMatchObject({ PORT: "4100", MAIL_FROM: "Academy <no-reply@academy.test>" });
    expect(env).not.toHaveProperty("MAIL_RELAY_AVAILABLE");
    expect(env).not.toHaveProperty("MAIL_REPLY_DOMAIN");
  });

  it("takes the portal's copy of the console's key only while the console has no key file, never the portal's master key (portal ADR 0442)", () => {
    const key = Buffer.alloc(32, 4).toString("base64");
    const env = sync(
      `KMS_MASTER_KEY=bWFzdGVy\nCONSOLE_KMS_KEY=${key}\n`,
      "PORT=4100\n# Copied from the portal by every deploy (old): change them there.\nKMS_MASTER_KEY=bWFzdGVy\n",
    );
    // Once, for install.sh and deploy/update.sh to take it into its file (deploy/lib.sh make_keys).
    expect(env).toMatchObject({ PORT: "4100", CONSOLE_KMS_KEY: key });
    expect(env).not.toHaveProperty("KMS_MASTER_KEY");
    expect(sync("KMS_MASTER_KEY=bWFzdGVy\n")).not.toHaveProperty("KMS_MASTER_KEY");
    // With the console's key file there, no copy comes into its settings again (one source per key).
    expect(sync(`CONSOLE_KMS_KEY=${key}\n`, "PORT=4100\n", Buffer.alloc(32, 6).toString("base64"))).not.toHaveProperty(
      "CONSOLE_KMS_KEY",
    );
  });
});
