// Covers the editor's plain text for the operator's legal texts, including the case “keeps headings, paragraphs and line breaks both ways”.
import { describe, expect, it } from "vitest";
import { blocksToMarkdown, blocksToText, textToBlocks, withdrawalStart } from "./legal-blocks";
import { withdrawalTemplate } from "./withdrawal-templates";

describe("the editor's plain text for the operator's legal texts", () => {
  it("keeps headings, paragraphs and line breaks both ways", () => {
    const text =
      "Intro line\n\n## Widerrufsrecht\nSie haben das Recht.\n\nUm es auszuüben,\n{company}, {address}\n\n## Muster\n– An {company}";
    const blocks = textToBlocks(text);
    expect(blocks).toEqual([
      { paragraphs: [["Intro line"]] },
      {
        heading: "Widerrufsrecht",
        paragraphs: [["Sie haben das Recht."], ["Um es auszuüben,", "{company}, {address}"]],
      },
      { heading: "Muster", paragraphs: [["– An {company}"]] },
    ]);
    expect(textToBlocks(blocksToText(blocks))).toEqual(blocks);
  });

  it("drops empty headings and blank lines, and reads Windows line ends", () => {
    expect(textToBlocks("## Empty\n\n\n\n## Real\r\nText\r\n")).toEqual([{ heading: "Real", paragraphs: [["Text"]] }]);
  });

  it("round-trips the portal's template in each of its languages", () => {
    for (const language of ["de", "en", "et"]) {
      const { blocks } = withdrawalTemplate(language);
      expect(textToBlocks(blocksToText(blocks))).toEqual(blocks);
    }
  });

  it("gives the template in the language being written, else the English one (portal ADR 0563)", () => {
    expect(withdrawalTemplate("de").title).toBe("Widerrufsbelehrung");
    expect(withdrawalTemplate("et").title).toBe("Taganemisõigus");
    expect(withdrawalTemplate("fr")).toBe(withdrawalTemplate("en"));
    // Each has the four parts: the right, its effects, when it ends early, the model form.
    for (const language of ["de", "en", "et"]) expect(withdrawalTemplate(language).blocks).toHaveLength(4);
    // The editor's start: the template as Markdown, a title already typed kept.
    expect(withdrawalStart("et", "")).toMatchObject({ title: "Taganemisõigus" });
    expect(withdrawalStart("et", "").markdown).toContain("## Taganemisõiguse ennetähtaegne lõppemine");
    expect(withdrawalStart("en", "Own title").title).toBe("Own title");
  });

  it("escapes the marks Markdown would read, so the form's (*) stays as it is", () => {
    expect(blocksToMarkdown([{ heading: "# 1", paragraphs: [["a_b (*)", "c"]] }], "Stand *now*")).toBe(
      "*Stand \\*now\\**\n\n## \\# 1\n\na\\_b (\\*)  \nc",
    );
    expect(blocksToMarkdown(withdrawalTemplate("de").blocks)).toContain("(\\*) Unzutreffendes streichen.");
  });
});
