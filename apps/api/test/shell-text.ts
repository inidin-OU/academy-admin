// The text of a deploy script as it was when it was one file, for the tests that read the scripts as text (and the
// ones that take a function out of them and run it in bash). install.sh, deploy/update.sh and deploy/maintenance.sh
// read their parts (deploy/install/*.sh, …) from their own place before main runs: each part follows a
// `# shellcheck source=<part>` line and a `. "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/…"` line. Here both
// lines give way to the part's code (what follows its header and the blank line after it), so a test finds every
// function and every line where it was before the split.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const read = (file: string) => readFileSync(`${root}${file}`, "utf8").replace(/\r\n/g, "\n");

/**
 * The script at `file` (relative to the repository's root) with the parts it sources from its own place inlined,
 * line endings as LF. A script without parts comes back as it is.
 */
export function shellText(file: string): string {
  const lines = read(file).split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const part = /^\s*# shellcheck source=(\S+)$/.exec(lines[i] ?? "")?.[1];
    if (part && lines[i + 1]?.trimStart().startsWith('. "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/')) {
      const text = read(part).split("\n");
      out.push(...text.slice(text.indexOf("") + 1, -1));
      i++;
      continue;
    }
    out.push(lines[i] ?? "");
  }
  return out.join("\n");
}

/**
 * A line that sources deploy/ui.sh (ADR 0626), for a test that runs a function taken out of a script: the function
 * says what it does with ok, warn, err and fail, which the script itself has from ui.sh.
 */
export function uiSource(): string {
  return `. '${root.replace(/\\/g, "/")}deploy/ui.sh'`;
}
