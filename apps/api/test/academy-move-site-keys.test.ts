// academy-move carries the website's assistant keys to the new server: the X25519 seal key, the secret and the
// ML-KEM-768 seal key (ADR 0030), without which the v2 sealed provider keys no longer open. Its own file: the
// move's main test file is at its size limit. The fixture (stand-ins for psql, systemctl, …) is academy-move-setup.ts.
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { posix, setUp } from "./academy-move-setup.js";

describe("academy-move: the website's assistant keys", { timeout: 120_000 }, () => {
  it("export and import-web carry ASSISTANT_SEAL_KEY_PQ with the other site keys", () => {
    const t = setUp();
    writeFileSync(
      t.p("old/etc/site.env"),
      "ASSISTANT_SEAL_KEY=old-seal\nASSISTANT_SECRET=old-assistant\nASSISTANT_SEAL_KEY_PQ=old-seal-pq\n",
    );
    writeFileSync(t.p("state/locked"), "yes\n");
    const e = t.move("old", "export", "--out", t.out);
    expect(e.status, e.out).toBe(0);
    expect(e.out).not.toContain("old-seal-pq");
    writeFileSync(t.p("new/etc/site.env"), "SITE_URL=https://academy.test\n");
    const r = t.move("new", "import-web", t.out, "--key", posix(t.p("export.key")));
    expect(r.status, r.out).toBe(0);
    const site = readFileSync(t.p("new/etc/site.env"), "utf8");
    expect(site).toContain("ASSISTANT_SEAL_KEY=old-seal\n");
    expect(site).toContain("ASSISTANT_SEAL_KEY_PQ=old-seal-pq\n");
    expect(r.out).not.toContain("old-seal-pq");
  });
});
