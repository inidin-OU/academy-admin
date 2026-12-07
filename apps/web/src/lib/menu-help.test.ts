// Verify that every console menu entry opens exactly one matching handbook section.
import { fileURLToPath } from "node:url";
import { handbookFiles, readHandbookSource } from "../../../api/src/handbook-source";
import { describe, expect, it } from "vitest";
import { helpFor, menuPages, slug } from "./menu";

/** The headings `##` of every handbook page, by their ids. */
const DIR = fileURLToPath(new URL("../../../../docs/handbooks/platform/en/", import.meta.url));
const sections = () =>
  handbookFiles(DIR).flatMap((f) =>
    [...readHandbookSource(DIR, f).matchAll(/^## (.+?)\s*$/gm)].map((m) => ({ page: f, id: slug(m[1]!) })),
  );

describe("the header's Help opens the open page's part of the handbook", () => {
  it("goes to the section named like the page, or the one it lies under", () => {
    expect(helpFor("/lab/nodes")).toBe("/help#nodes");
    expect(helpFor("/kits/3f1c")).toBe("/help#topic-kits");
    expect(helpFor("/kits/jobs")).toBe("/help#factory-jobs");
    expect(helpFor("/finance/marketplace/runs")).toBe("/help#payout-runs");
    expect(helpFor("/")).toBe("/help#overview");
    expect(helpFor("/help")).toBe("/help");
    expect(helpFor("/no-such-page")).toBe("/help");
  });

  it("finds exactly one section for every page of the menu", () => {
    const all = sections();
    const missing: string[] = [];
    const twice: string[] = [];
    for (const p of menuPages()) {
      if (p.href === "/help") continue;
      const found = all.filter((s) => s.id === slug(p.label));
      if (!found.length) missing.push(`${p.href}: "## ${p.label}"`);
      if (found.length > 1) twice.push(`${p.href}: ${found.map((s) => s.page).join(", ")}`);
    }
    expect(missing, "give each page a section headed with its name in the menu").toEqual([]);
    expect(twice, "a page's name heads only its own section").toEqual([]);
  });
});
