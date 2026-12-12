// academy-move never writes a plain dump (ADR 0032; portal ADR 0623, the owner's decision of 11.12.2026): the
// export seals each schema with age for a post-quantum recipient made for it, import-db opens them only with the
// export's .key and seals the fresh schemas' backups the same way. Its own file: the move's main test file is at its
// size limit. The fixture (stand-ins for psql, age, systemctl, …) is academy-move-setup.ts.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bash, posix, setUp } from "./academy-move-setup.js";

/** An export in a locked window, with what the script answered; `before` changes the set-up first. */
function exportNow(before?: (t: ReturnType<typeof setUp>) => void) {
  const t = setUp();
  writeFileSync(t.p("state/locked"), "yes\n");
  before?.(t);
  const r = t.move("old", "export", "--out", t.out);
  return { t, r };
}

describe("academy-move: sealed dumps only", { timeout: 120_000 }, () => {
  it("refuses to export without an age that makes post-quantum keys, and writes no dump", () => {
    const { t, r } = exportNow((u) => writeFileSync(u.p("state/age-old"), ""));
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("age 1.3 or newer is needed");
    expect(t.calls()).not.toContain("pg_dump ");
    expect(readdirSync(t.p("export")).filter((f) => f.includes(".dump"))).toEqual([]);
  });

  it("stops the export when a seal fails, leaving no dump of that schema", () => {
    const { t, r } = exportNow((u) => writeFileSync(u.p("state/age-fails"), ""));
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("the dump of public failed (nothing unsealed was written)");
    expect(readdirSync(t.p("export")).filter((f) => f.includes(".dump"))).toEqual([]);
  });

  it("import-db needs the export's .key, and refuses one without its age key before anything changes", () => {
    const { t, r } = exportNow();
    expect(r.status, r.out).toBe(0);
    writeFileSync(t.p("state/calls"), "");
    let i = t.move("new", "import-db", t.out);
    expect(i.status).not.toBe(0);
    expect(i.out).toContain("usage: academy-move import-db <dir> --key <file>");
    writeFileSync(t.p("other.key"), "a password line only\n");
    i = t.move("new", "import-db", t.out, "--key", posix(t.p("other.key")));
    expect(i.status).not.toBe(0);
    expect(i.out).toContain("holds no post-quantum age key");
    expect(t.calls()).not.toMatch(/pg_dump|systemctl stop|psql replay/);
    expect(readdirSync(t.p("new/move")).filter((f) => f.startsWith("open-"))).toEqual([]);
  });

  it("refuses a format 2 export, whose dumps were plain", () => {
    const { t, r } = exportNow();
    expect(r.status, r.out).toBe(0);
    const manifest = t.p("export/manifest.env");
    writeFileSync(manifest, readFileSync(manifest, "utf8").replace("FORMAT=3", "FORMAT=2"));
    // The checksums made again, so only the format speaks.
    const sums = spawnSync(bash, [
      "-c",
      'cd "$1" && find . -maxdepth 1 -type f ! -name SHA256SUMS -printf "%f\\n" | sort | xargs sha256sum > SHA256SUMS',
      "fixture",
      t.out,
    ]);
    expect(sums.status).toBe(0);
    const v = t.move("new", "verify", t.out);
    expect(v.status).not.toBe(0);
    expect(v.out).toContain("format 2 export: its dumps aren't sealed");
  });

  it("stops before any schema changes when the backup of a fresh schema can't be sealed", () => {
    const { t, r } = exportNow();
    expect(r.status, r.out).toBe(0);
    writeFileSync(t.p("state/age-fails"), "");
    const i = t.move("new", "import-db", t.out, "--key", posix(t.p("export.key")));
    expect(i.status).not.toBe(0);
    expect(i.out).toContain("the backup of public failed: every schema is as before");
    expect(t.calls()).not.toMatch(/psql replay/);
    expect(readdirSync(t.p("new/move/db"))).toEqual([]);
  });
});
