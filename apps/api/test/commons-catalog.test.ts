// Covers the source catalogue with an address that isn't one, including the case “takes it as a general article on no host”.
import { describe, expect, it } from "vitest";
import { kindOf, onHosts, trustOf } from "../src/commons-catalog.js";

/** A stored address that isn't a URL (an old or hand-made row) gets the plain answer; it never stops the list. */
describe("the source catalogue with an address that isn't one", () => {
  it("takes it as a general article on no host", () => {
    for (const url of ["", "not a url", "openstax.org/books", "http://"]) {
      expect(trustOf([], url), url).toBe("general");
      expect(kindOf([], url), url).toBe("article");
      expect(onHosts(url, ["openstax.org", ".gov.uk"]), url).toBe(false);
    }
  });

  it("still reads a real one", () => {
    expect(trustOf([], "https://www.openstax.org/books/x")).toBe("expert");
    expect(kindOf([], "https://example.org/blog/post")).toBe("blog");
    expect(onHosts("https://gov.example/x", [".gov.uk"])).toBe(false);
    expect(onHosts("https://service.gov.uk/x", [".gov.uk"])).toBe(true);
  });
});
