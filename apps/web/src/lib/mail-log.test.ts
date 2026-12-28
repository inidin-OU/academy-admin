import { describe, expect, it } from "vitest";
import { isDomain, mailQuery, resultTone } from "./mail-log";

describe("the mail log", () => {
  it("asks only for the filters that are set", () => {
    expect(mailQuery({ days: 7 })).toBe("?days=7");
    expect(mailQuery({ days: 30, app: "site", kind: " ", domain: " example.com ", result: "failed" })).toBe(
      "?days=30&app=site&result=failed&domain=example.com",
    );
  });

  it("filters by a domain, never by an address", () => {
    expect(isDomain("Example.com")).toBe(true);
    expect(isDomain("mail.example.co.uk")).toBe(true);
    expect(isDomain("person@example.com")).toBe(false);
    expect(isDomain("-bad.example")).toBe(false);
  });

  it("shows failed mail louder than deferred, and that louder than sent", () => {
    expect(resultTone("failed")).toContain("red");
    expect(resultTone("deferred")).toContain("amber");
    expect(resultTone("sent")).toContain("emerald");
  });
});
