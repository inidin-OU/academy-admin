// Read the console handbook's published pages and expand the adjacent chapters in editorial order.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** List the pages carrying a title, area and order. Each chapter belongs to its parent page. */
export function handbookFiles(dir: string): string[] {
  return readdirSync(dir).filter((file) => /^[a-z0-9-]+\.md$/.test(file));
}

/** Resolve chapter links in the local source page while preserving its full public Markdown and anchors. */
export function readHandbookSource(dir: string, file: string): string {
  if (!/^[a-z0-9-]+\.md$/.test(file)) throw new Error("Invalid handbook page name");
  const prefix = file.slice(0, -3) + ".";
  const page = readFileSync(join(dir, file), "utf8").replace(/\r\n/g, "\n");
  return page.replace(/^\[[^\]\n]+\]\(([a-z0-9-]+\.[a-z0-9-]+\.section\.md)\)$/gm, (_, chapter: string) => {
    if (!chapter.startsWith(prefix)) throw new Error(`Chapter ${chapter} belongs to another page`);
    return readFileSync(join(dir, chapter), "utf8").replace(/\r\n/g, "\n").replace(/\n$/, "");
  });
}
