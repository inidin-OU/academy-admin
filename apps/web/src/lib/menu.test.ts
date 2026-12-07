// Covers the menu of an installation without the website, including the case “leaves the website assistant out when the site's schema is missing”.
import { describe, expect, it } from "vitest";
import { GROUPS, present, type Need } from "./menu";

const pages = GROUPS.flatMap((g) => g.pages);
const assistant = pages.find((p) => p.href === "/ai/website-assistant")!;

describe("the menu of an installation without the website", () => {
  it("leaves the website assistant out when the site's schema is missing", () => {
    expect(assistant.needs).toBe("site");
    expect(present(assistant, new Set<Need>(["site"]))).toBe(false);
    expect(present(assistant, new Set<Need>())).toBe(true);
  });

  it("keeps every other page", () => {
    const lacks = new Set<Need>(["site"]);
    expect(pages.filter((p) => !present(p, lacks)).map((p) => p.href)).toEqual(["/ai/website-assistant"]);
  });
});
