// Covers the platform handbook, including the case “reads a page's front matter”.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ROLES } from "../src/auth.js";
import { handbookPages, opens, parsePage, PICTURE } from "../src/handbook.js";

/** The platform handbook (docs/handbooks/platform, portal ADR 0274): pages by the areas one's roles open. */
const app = fileURLToPath(new URL("../../web/src/app/", import.meta.url));

describe("the platform handbook", () => {
  it("reads a page's front matter", () => {
    const page = parsePage(
      "watch",
      '---\r\ntitle: "Watching the platform"\r\narea: watch\r\norder: 2\r\n---\r\n\r\nText.\r\n',
    );
    expect(page).toEqual({ id: "watch", title: "Watching the platform", area: "watch", order: 2, markdown: "Text." });
    expect(() => parsePage("x", "No front matter")).toThrow(/front matter/);
    expect(() => parsePage("x", "---\ntitle: X\n---\n")).toThrow(/area/);
  });

  it("goes with the build: a release holds no docs/, so the help would answer with an error", () => {
    const build = readFileSync(fileURLToPath(new URL("../tsup.config.ts", import.meta.url)), "utf8");
    expect(build).toContain('cpSync("../../docs/handbooks/platform/en", "dist/handbook"');
    expect(readFileSync(fileURLToPath(new URL("../src/handbook.ts", import.meta.url)), "utf8")).toContain(
      '"./handbook/"',
    );
  });

  it("gives each role the pages of its areas, as the menu does", () => {
    expect(opens(["auditor"], "finance")).toBe(true);
    expect(opens(["support"], "finance")).toBe(false);
    expect(opens(["support"], "watch")).toBe(true);
    expect(opens(["accounting"], "watch")).toBe(false);
    expect(opens(["reviewer"], "kits")).toBe(true);
    expect(opens(["reviewer"], "courses")).toBe(false);
    expect(opens(["reviewer"], "overview")).toBe(true);
    expect(opens(["admin"], "no-such-area")).toBe(false);
  });

  it("shows only pictures it has, has no picture no page shows, and names them as the API serves them", () => {
    const dir = fileURLToPath(new URL("../../../docs/handbooks/platform/en/images/", import.meta.url));
    const files = existsSync(dir) ? readdirSync(dir) : [];
    const shown = new Set<string>();
    for (const p of handbookPages())
      for (const [, name] of p.markdown.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)) {
        const file = name!.replace(/^images\//, "");
        expect(name, `${p.id} shows ${name}: pictures are images/<name>`).toMatch(/^images\//);
        expect(PICTURE.test(file), `${p.id} shows ${name}: lower case, digits and dashes, .jpg or .png`).toBe(true);
        expect(files, `${p.id} shows ${name}, which isn't in images/`).toContain(file);
        shown.add(file);
      }
    expect(
      files.filter((f) => !shown.has(f)),
      "pictures no page shows",
    ).toEqual([]);
    expect(PICTURE.test("../admin.env")).toBe(false);
    expect(PICTURE.test("lab-nodes.jpg")).toBe(true);
  });

  it("has pages that parse, each for an area someone opens, linking only to the console's pages", () => {
    const pages = handbookPages();
    expect(pages.length).toBeGreaterThanOrEqual(9);
    expect(new Set(pages.map((p) => p.id)).size).toBe(pages.length);
    for (const p of pages) {
      expect(
        ROLES.some((r) => opens([r], p.area)),
        `${p.id}: area ${p.area}`,
      ).toBe(true);
      expect(p.markdown, p.id).toMatch(/^## /m);
      // Links, not pictures (`![…](images/…)`, checked above).
      for (const [, path] of p.markdown.matchAll(/(?<!!\[[^\]]*)\]\(([^)\s]+)\)/g)) {
        expect(path, `${p.id} links ${path}`).toMatch(/^\/[a-z0-9/-]*(#[a-z0-9-]+)?$/);
        const route = path!.split("#")[0]!.replace(/^\/|\/$/g, "");
        expect(
          existsSync(`${app}${route ? `${route}/` : ""}page.tsx`),
          `${p.id} links ${path}, which isn't a page of the console`,
        ).toBe(true);
      }
    }
  });
});
