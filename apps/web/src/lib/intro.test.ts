// Covers an intro's first sentence, including the case “splits after the first sentence”.
import { describe, expect, it } from "vitest";
import { splitIntro } from "./intro";

describe("an intro's first sentence", () => {
  it("splits after the first sentence", () => {
    expect(splitIntro("One thing. Two things here.")).toEqual(["One thing.", "Two things here."]);
  });
  it("keeps a single sentence whole", () => {
    expect(splitIntro("Only one sentence.")).toEqual(["Only one sentence.", ""]);
    expect(splitIntro("No stop at all")).toEqual(["No stop at all", ""]);
  });
  it("does not cut at numbers or abbreviations", () => {
    expect(splitIntro("Files up to 1.5 MB, e.g. Pictures go here. Then more.")).toEqual([
      "Files up to 1.5 MB, e.g. Pictures go here.",
      "Then more.",
    ]);
    expect(splitIntro("Under Art. 18 the authority asks. Answer in time.")).toEqual([
      "Under Art. 18 the authority asks.",
      "Answer in time.",
    ]);
  });
  it("cuts at a colon that opens a sentence", () => {
    expect(splitIntro("Two rules: Never share keys. Rotate yearly.")).toEqual([
      "Two rules:",
      "Never share keys. Rotate yearly.",
    ]);
  });
});
