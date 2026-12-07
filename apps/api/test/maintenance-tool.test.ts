/*
 * The maintenance command as a server has it (deploy/update.sh maintenance_tool, the console's ADR 0005): in the
 * checkout deploy/maintenance.sh reads its parts (deploy/maintenance/*.sh), but /usr/local/sbin/academy-maintenance
 * is one file, the script with each part in place of the lines that read it: the same file as before the split.
 * Run in bash, `install` without its owner flags (no root here).
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { shellText } from "./shell-text.js";

const root = fileURLToPath(new URL("../../../", import.meta.url)).replace(/\\/g, "/");
const bash =
  process.platform === "win32" && existsSync("C:/Program Files/Git/bin/bash.exe")
    ? "C:/Program Files/Git/bin/bash.exe"
    : "bash";
const update = shellText("deploy/update.sh");
const fn = (name: string) => new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, "m").exec(update)?.[0] ?? "";
const noOwner =
  'install() { local a=(); while [ $# -gt 0 ]; do case $1 in -o|-g) shift 2; continue ;; esac; a+=("$1"); shift; done; command install "${a[@]}"; }';

/** Runs maintenance_tool on the script in `checkout` (a repository root), into `dest`; its exit code. */
function tool(checkout: string, dest: string) {
  const r = spawnSync(
    bash,
    [
      "-c",
      [
        noOwner,
        fn("maintenance_assemble"),
        fn("maintenance_tool"),
        `maintenance_tool "${checkout}deploy/maintenance.sh"`,
      ].join("\n"),
    ],
    { encoding: "utf8", env: { ...process.env, ACADEMY_MAINTENANCE_TOOL: dest } },
  );
  return r.status;
}

describe("the maintenance command, one file again (deploy/update.sh maintenance_tool)", () => {
  it("installs the script with its parts in place, so the command reads nothing beside itself", () => {
    const dest = `${mkdtempSync(join(tmpdir(), "maintenance-tool-")).replace(/\\/g, "/")}/sbin/academy-maintenance`;
    expect(tool(root, dest)).toBe(0);
    const installed = readFileSync(dest, "utf8");
    expect(installed).toBe(shellText("deploy/maintenance.sh"));
    expect(installed).not.toMatch(/^\s*\. .*\/maintenance\/[a-z-]+\.sh"$/m);
    expect(installed).toMatch(/^maintenance_restore\(\) \{$/m);
  });

  it("leaves the installed command as it is when a part is missing", () => {
    const dir = mkdtempSync(join(tmpdir(), "maintenance-tool-")).replace(/\\/g, "/");
    cpSync(`${root}deploy`, `${dir}/deploy`, { recursive: true });
    renameSync(`${dir}/deploy/maintenance/restore.sh`, `${dir}/deploy/maintenance/restore.sh.away`);
    writeFileSync(`${dir}/academy-maintenance`, "the one before\n");
    expect(tool(`${dir}/`, `${dir}/academy-maintenance`)).toBe(1);
    expect(readFileSync(`${dir}/academy-maintenance`, "utf8")).toBe("the one before\n");
  });

  it("installs nothing half put together: a source line it doesn't take, or a part without its header's end", () => {
    for (const spoil of ["source line", "part"]) {
      const dir = mkdtempSync(join(tmpdir(), "maintenance-tool-")).replace(/\\/g, "/");
      cpSync(`${root}deploy`, `${dir}/deploy`, { recursive: true });
      const file = spoil === "part" ? `${dir}/deploy/maintenance/restore.sh` : `${dir}/deploy/maintenance.sh`;
      const text = readFileSync(file, "utf8");
      writeFileSync(
        file,
        spoil === "part"
          ? text.replace(/^\n/gm, "")
          : text.replace("source=deploy/maintenance/restore.sh", "source=deploy/maintenance/Restore.sh"),
      );
      writeFileSync(`${dir}/academy-maintenance`, "the one before\n");
      expect(tool(`${dir}/`, `${dir}/academy-maintenance`), spoil).toBe(1);
      expect(readFileSync(`${dir}/academy-maintenance`, "utf8"), spoil).toBe("the one before\n");
    }
  });
});
