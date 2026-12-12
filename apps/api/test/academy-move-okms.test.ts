// academy-move with the portal's data keys or file key in OVHcloud's KMS (portal ADRs 0618, 0448): the export carries
// the KMS settings and the access files, import-web puts them in place, undo-web takes them away again.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { posix, setUp } from "./academy-move-setup.js";

const KEY_ID = "11111111-2222-4333-8444-555555555555";

/** An old server whose portal wraps its data keys in the KMS with an access certificate; exported. */
function exportedWithOkms() {
  const t = setUp();
  mkdirSync(t.p("okms"), { recursive: true });
  const cert = posix(t.p("okms/tenant.crt"));
  const key = posix(t.p("okms/tenant.key"));
  writeFileSync(t.p("okms/tenant.crt"), "CERT");
  writeFileSync(t.p("okms/tenant.key"), "KEY");
  appendFileSync(
    t.p("old/etc/api.env"),
    `TENANT_KEY_SOURCE=okms\nTENANT_OKMS_KEY_ID=${KEY_ID}\nFILES_OKMS_ENDPOINT=https://eu-west-rbx.okms.ovh.net\nFILES_OKMS_ID=o-1\nFILES_OKMS_CLIENT_CERT=${cert}\nFILES_OKMS_CLIENT_KEY=${key}\n`,
  );
  writeFileSync(t.p("state/locked"), "yes\n");
  const r = t.move("old", "export", "--out", t.out);
  expect(r.status, r.out).toBe(0);
  return t;
}

describe("academy-move and OVHcloud's KMS", { timeout: 120_000 }, () => {
  it("carries the KMS settings and access files over, and undo-web takes them away", () => {
    const t = exportedWithOkms();
    // The files are gone here: the new server gets them from the export only.
    rmSync(t.p("okms"), { recursive: true });
    const before = readFileSync(t.p("new/etc/api.env"), "utf8");
    let r = t.move("new", "import-web", t.out, "--key", posix(t.p("export.key")));
    expect(r.status, r.out).toBe(0);
    const api = readFileSync(t.p("new/etc/api.env"), "utf8");
    expect(api).toContain("TENANT_KEY_SOURCE=okms\n");
    expect(api).toContain(`TENANT_OKMS_KEY_ID=${KEY_ID}\n`);
    expect(api).toContain("FILES_OKMS_ID=o-1\n");
    // Unset on the old server, not written here.
    expect(api).not.toMatch(/^FILES_OKMS_TOKEN_FILE=/m);
    expect(readFileSync(t.p("okms/tenant.crt"), "utf8")).toBe("CERT");
    expect(readFileSync(t.p("okms/tenant.key"), "utf8")).toBe("KEY");
    if (process.platform !== "win32") expect(statSync(t.p("okms/tenant.key")).mode & 0o777).toBe(0o640);

    const id = /undo: academy-move undo-web ([0-9TZ]+)/.exec(r.out)?.[1] ?? "";
    r = t.move("new", "undo-web", id);
    expect(r.status, r.out).toBe(0);
    expect(readFileSync(t.p("new/etc/api.env"), "utf8")).toBe(before);
    expect(existsSync(t.p("okms/tenant.key"))).toBe(false);
  });

  it("refuses an export whose settings name an access file that isn't there", () => {
    const t = setUp();
    appendFileSync(t.p("old/etc/api.env"), `TENANT_KEY_SOURCE=okms\nFILES_OKMS_TOKEN_FILE=${posix(t.p("nowhere"))}\n`);
    writeFileSync(t.p("state/locked"), "yes\n");
    const r = t.move("old", "export", "--out", t.out);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("the KMS access's files");
  });
});
