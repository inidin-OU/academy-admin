// Serve the platform handbook and its illustrations according to the reader's console roles.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import { AREAS, can, watches, type Area } from "./access.js";
import type { Role } from "./auth.js";
import { guard, reviewReaders } from "./guard.js";
import { handbookFiles, readHandbookSource } from "./handbook-source.js";

/**
 * The platform handbook (portal ADR 0274): docs/handbooks/platform/en/<page>.md, one page per area of
 * the console. It is internal: each team member gets only the pages of the areas their roles open, as
 * the menu shows them. Read once; a deploy restarts the API.
 */
export interface HandbookPage {
  id: string;
  title: string;
  area: string;
  order: number;
  markdown: string;
}

// In a release next to the build (dist/handbook, copied by tsup.config.ts: a release holds no docs/);
// run from source, the repository's docs/. Without the copy the help answers with an error.
const DIR =
  ["./handbook/", "../../../docs/handbooks/platform/en/"]
    .map((rel) => fileURLToPath(new URL(rel, import.meta.url)))
    .find((dir) => existsSync(dir)) ?? fileURLToPath(new URL("./handbook/", import.meta.url));

/** A page's front matter (title, area, order) and its Markdown. */
export function parsePage(id: string, source: string): HandbookPage {
  const text = source.replace(/\r\n/g, "\n");
  const front = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!front) throw new Error(`handbook page ${id} has no front matter`);
  const value = (key: string) => {
    const m = new RegExp(`^${key}:\\s*(.+)$`, "m").exec(front[1]!);
    if (!m) return null;
    const raw = m[1]!.trim();
    return raw.startsWith('"') ? (JSON.parse(raw) as string) : raw;
  };
  const title = value("title");
  const area = value("area");
  if (!title || !area) throw new Error(`handbook page ${id} needs a title and an area`);
  return { id, title, area, order: Number(value("order") ?? 99), markdown: text.slice(front[0].length).trim() };
}

let pages: HandbookPage[] | null = null;
/** Read the published pages in handbook order and cache the deployed directory until restart. */
export function handbookPages(dir = DIR): HandbookPage[] {
  if (pages && dir === DIR) return pages;
  const read = handbookFiles(dir)
    .map((name) => parsePage(name.slice(0, -3), readHandbookSource(dir, name)))
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  if (dir === DIR) pages = read;
  return read;
}

/** Whether someone's roles open a page's area, as the menu decides (shell.tsx there). */
export function opens(roles: readonly Role[], area: string): boolean {
  if (area === "overview") return true;
  if (area === "watch") return watches(roles);
  if (area === "kits") return roles.some((r) => (reviewReaders as readonly Role[]).includes(r));
  return (AREAS as readonly string[]).includes(area) && can(roles, area as Area);
}

/** A picture's file name as pages name it (`![…](images/<name>)`): no paths, only these kinds. */
export const PICTURE = /^[a-z0-9][a-z0-9-]*\.(jpg|png)$/;
const PICTURE_TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png" };

/** Register the staff-only handbook index and vetted illustration endpoints. */
export function handbookRoutes(app: FastifyInstance) {
  app.get("/api/handbook", { preHandler: guard("overview", "read") }, async (req) => ({
    pages: handbookPages().filter((p) => opens(req.staff!.roles, p.area)),
  }));
  // The pages' pictures (images/ beside them), for everyone who reads the handbook: they show the
  // console's own pages with made-up data (apps/api/scripts/handbook-seed), nothing of an installation.
  app.get<{ Params: { file: string } }>(
    "/api/handbook/images/:file",
    { preHandler: guard("overview", "read") },
    async (req, reply) => {
      const file = req.params.file;
      const path = `${DIR}images/${file}`;
      if (!PICTURE.test(file) || !existsSync(path)) return reply.code(404).send({ error: "not_found" });
      return reply
        .header("content-type", PICTURE_TYPES[file.split(".").pop()!]!)
        .header("cache-control", "private, max-age=3600")
        .send(readFileSync(path));
    },
  );
}
