// Covers the console's log query, including the case “sends only what is set”.
import { describe, expect, it } from "vitest";
import { t, type MessageKey } from "./i18n";
import { LOG_KINDS, logQuery, ROLES } from "./logs";

describe("the console's log query", () => {
  it("sends only what is set", () => {
    expect(logQuery({ kind: "all" })).toBe("");
    expect(logQuery({ kind: "sign-ins", person: "", q: "  " })).toBe("?kind=sign-ins");
    expect(logQuery({ kind: "all", person: "p1", q: " x_100% ", before: "42" })).toBe(
      "?person=p1&q=x_100%25&before=42",
    );
  });

  it("has a title and a label for every kind, and a name and hint for every role", () => {
    for (const k of LOG_KINDS) expect(t(`logs.pages.${k}.title` as MessageKey)).not.toBe(`logs.pages.${k}.title`);
    for (const k of LOG_KINDS.filter((k) => k !== "all"))
      expect(t(`logs.kinds.${k}` as MessageKey)).not.toBe(`logs.kinds.${k}`);
    for (const r of ROLES) {
      expect(t(`roles.${r}` as MessageKey)).not.toBe(`roles.${r}`);
      expect(t(`roleHints.${r}` as MessageKey)).not.toBe(`roleHints.${r}`);
    }
  });
});
