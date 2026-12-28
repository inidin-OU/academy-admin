// Covers the console's texts and the API's error codes.
import { describe, expect, it } from "vitest";
import { apiErrorText, errorText, t } from "./index";

describe("the console's texts", () => {
  it("fills placeholders and falls back for unknown error codes", () => {
    expect(t("shell.signedInAs", { name: "Ada" })).toBe("Signed in as Ada");
    expect(errorText("wrong_code")).toMatch(/doesn't match/);
    expect(errorText("something_new")).toBe(t("errors.error"));
  });

  it("chooses plural forms instead of showing the raw ICU text", () => {
    expect(t("labImages.bases.last", { at: "today", images: 1 })).toBe("Last looked today at 1 image.");
    expect(t("labImages.bases.last", { at: "today", images: 3 })).toBe("Last looked today at 3 images.");
    expect(t("labImages.courses.projects", { count: 2 })).toBe("2 projects of their own on older versions");
    // A missing value leaves the part visible rather than guessing a number.
    expect(t("labImages.courses.projects")).toMatch(/^\{count, plural,/);
  });

  it("says what a provider answered, so an empty account and a wrong key can be told apart", () => {
    expect(apiErrorText({ code: "integration_no_credit", detail: "Mojeek: Access Denied: no credit" })).toBe(
      `${t("errors.integration_no_credit")} The provider said: Mojeek: Access Denied: no credit`,
    );
    expect(apiErrorText({ code: "integration_provider", detail: "Brave Search: 503" })).toMatch(
      /The provider said: Brave Search: 503$/,
    );
    // Other codes keep their own text: the API's message is for developers.
    expect(apiErrorText({ code: "validation_failed", detail: "check the fields" })).toBe(
      errorText("validation_failed"),
    );
    expect(apiErrorText(null)).toBe(t("errors.error"));
  });
});

describe("the API's error codes", () => {
  it("each has its own text", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const dir = new URL("../../../../api/src/", import.meta.url);
    const codes = new Set<string>();
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
      for (const m of readFileSync(new URL(file, dir), "utf8").matchAll(
        /(?:AuthError\(\d+, |bad\(|: \[\d{3}, )"([a-z_]+)"/g,
      ))
        codes.add(m[1]!);
    }
    expect(codes.size).toBeGreaterThan(20);
    expect([...codes].filter((c) => errorText(c) === t("errors.error"))).toEqual([]);
  });
});

describe("the script nonce", () => {
  it("renders every page for its request, so Next can put the nonce on its scripts", async () => {
    const { readFileSync } = await import("node:fs");
    expect(readFileSync(new URL("../../app/layout.tsx", import.meta.url), "utf8")).toMatch(/await connection\(\);/);
  });
});
