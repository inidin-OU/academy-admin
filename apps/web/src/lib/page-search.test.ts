// Covers the pages the search reads and the header's search.
import { describe, expect, it } from "vitest";
import { t, type MessageKey } from "./i18n";
import en from "./i18n/en";
import { GROUPS, OWN_PAGES } from "./menu";
import { fold, searchPages, type SearchItem } from "./page-search";

/** All pages as the search sees them for someone who opens every area (the shell builds the same from the menu). */
function items(): SearchItem[] {
  const out: SearchItem[] = [];
  for (const g of GROUPS) {
    const area = t(`menu.${g.group}` as MessageKey);
    for (const p of g.pages) {
      const parent = g.pages.find((q) => q.href === p.under);
      const trail = parent ? [area, t(`pages.${parent.key}` as MessageKey)] : [area];
      const keywords = (en.search.keywords as Record<string, string>)[p.key] ?? "";
      out.push({ href: p.href, title: t(`pages.${p.key}` as MessageKey), trail, keywords, about: t(p.about) });
      for (const k of p.tabs?.keys ?? [])
        out.push({
          href: `${p.href}#${k}`,
          title: t(`${p.tabs!.of}.${k}` as MessageKey),
          trail: [...trail, t(`pages.${p.key}` as MessageKey)],
          keywords: "",
          about: "",
        });
    }
  }
  for (const p of OWN_PAGES)
    out.push({
      href: p.href,
      title: t(`shell.${p.key}`),
      trail: [],
      keywords: en.search.keywords[p.key],
      about: t(p.about),
    });
  return out;
}
const first = (q: string) => searchPages(items(), q)[0]?.item.href;
const hrefs = (q: string) => searchPages(items(), q).map((h) => h.item.href);

describe("the pages the search reads", () => {
  it("each has its name and the text under its title", () => {
    const pages = [...GROUPS.flatMap((g) => g.pages), ...OWN_PAGES];
    for (const p of pages) expect(t(p.about), p.href).not.toBe(p.about);
    for (const p of GROUPS.flatMap((g) => g.pages))
      expect(t(`pages.${p.key}` as MessageKey), p.href).not.toBe(`pages.${p.key}`);
  });

  it("keeps words only for pages there are, and a label for every tab", () => {
    const keys = new Set<string>([...GROUPS.flatMap((g) => g.pages.map((p) => p.key)), ...OWN_PAGES.map((p) => p.key)]);
    expect(Object.keys(en.search.keywords).filter((k) => !keys.has(k))).toEqual([]);
    for (const p of GROUPS.flatMap((g) => g.pages))
      for (const k of p.tabs?.keys ?? []) expect(t(`${p.tabs!.of}.${k}` as MessageKey)).not.toBe(`${p.tabs!.of}.${k}`);
  });

  it("has each address once", () => {
    const all = items().map((i) => i.href);
    expect(all.filter((h, i) => all.indexOf(h) !== i)).toEqual([]);
  });
});

describe("the header's search", () => {
  it("finds a page by its name first", () => {
    expect(first("tax rates")).toBe("/finance/marketplace/tax-rates");
    expect(first("tick")).toBe("/tickets");
    expect(first("Vouchers")).toBe("/finance/vouchers");
  });

  it("finds a page by its words and its area", () => {
    expect(first("backup")).toBe("/server");
    expect(first("vat")).toBe("/finance/marketplace/tax-rates");
    expect(first("passkey")).toBe("/account");
    expect(hrefs("dsa")).toEqual(expect.arrayContaining(["/dsa/orders", "/dsa/recipients", "/moderation"]));
  });

  it("finds a page's tab and opens it by its hash", () => {
    expect(first("refunds and disputes")).toBe("/finance/marketplace#refunds");
    expect(hrefs("statements of reasons")).toContain("/moderation#statements");
    // The server page's tabs too.
    expect(first("restore checks")).toBe("/server#restore");
  });

  it("wants every word found, and ignores case and accents", () => {
    expect(first("marketplace tax")).toBe("/finance/marketplace/tax-rates");
    expect(hrefs("payments zebra")).toEqual([]);
    expect(first("PÁYMENTS")).toBe("/finance/payments");
    expect(fold("Löschung")).toBe("loschung");
  });

  it("shows where in the text under the title a word was found", () => {
    const hit = searchPages(items(), "mojeek").find((h) => h.item.href === "/web-search");
    expect(hit).toBeDefined();
    // "mojeek" is one of the page's words, so the text needs no snippet; a word only in the text gets one.
    const onlyText = searchPages(
      [
        {
          href: "/x",
          title: "X",
          trail: [],
          keywords: "",
          about: "The accounts the course factory searches the web with, Mojeek first.",
        },
      ],
      "factory",
    )[0];
    expect(onlyText?.snippet).toEqual({
      before: "The accounts the course ",
      match: "factory",
      after: " searches the web with, Mojeek first.",
    });
  });

  it("finds nothing for nothing", () => {
    expect(searchPages(items(), "  ")).toEqual([]);
    expect(searchPages(items(), "—")).toEqual([]);
  });
});
