// Covers a handbook page in sections, including the case “splits at ## and keeps the text before it as the opening”.
import { describe, expect, it } from "vitest";
import { LABELLED } from "./handbook";
import { splitSections, summaryOf } from "./handbook-page";

describe("a handbook page in sections", () => {
  it("splits at ## and keeps the text before it as the opening", () => {
    const { intro, sections } = splitSections("Opening.\n\n## First part\n\nText.\n\n### Inner\n\n## Second\n\nMore.");
    expect(intro).toBe("Opening.\n");
    expect(sections.map((s) => [s.id, s.anchors])).toEqual([
      ["first-part", ["inner"]],
      ["second", []],
    ]);
  });

  it("folds a section to its headings, else its first sentence across wrapped lines", () => {
    expect(summaryOf("\n### One\n\ntext\n\n### Two\n")).toBe("One · Two");
    expect(summaryOf("**Where:** A → B\n\n![x](images/a.jpg)\n\nThe first one\nwraps here. The second.")).toBe(
      "The first one wraps here.",
    );
    expect(summaryOf(":::tip\nNot this.\n:::\n\nThis.")).toBe("This.");
  });

  it("names the list a sentence with a colon announces", () => {
    expect(
      summaryOf("Two kinds come together here:\n\n- **Attention**: what needs someone.\n- **Server**: the servers."),
    ).toBe("Two kinds come together here: Attention, Server");
  });

  it("knows a field list item by its bold name and colon", () => {
    expect(LABELLED.test("**Pairing code:** the code")).toBe(true);
    expect(LABELLED.test("**Pool**: shared or own")).toBe(true);
    expect(LABELLED.test("plain item with **bold** inside")).toBe(false);
  });
});
