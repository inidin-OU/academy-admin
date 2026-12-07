/**
 * Every button, field, tab and menu entry of the console is explained in the platform handbook (the
 * portal's ADR 0489): a label the handbook never names is a function nobody can look up. The labels
 * that weren't explained when this check began are listed in handbook-coverage-baseline.json, which may
 * only shrink: explain a label and its entry goes. Only a person lets a new one through, by adding it
 * there in the PR.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { handbookFiles, readHandbookSource } from "../../../api/src/handbook-source";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { helpText, isLabel, normalise, unexplained } from "./handbook-coverage";

const DIR = fileURLToPath(new URL("../../../../docs/handbooks/platform/en/", import.meta.url));
const BASELINE_FILE = fileURLToPath(new URL("./handbook-coverage-baseline.json", import.meta.url));

let help: string;
beforeAll(() => {
  help = helpText(
    handbookFiles(DIR)
      .map((f) => readHandbookSource(DIR, f))
      .join("\n"),
  );
});

const readBaseline = (): Record<string, string> => JSON.parse(readFileSync(BASELINE_FILE, "utf8"));

describe("the handbook explains every function of the console", () => {
  it("takes short texts as labels, and leaves out sentences, placeholders and progress", () => {
    expect(isLabel("labNodes.pair", "Pair a node")).toBe(true);
    expect(isLabel("ai.loading", "Loading…")).toBe(false);
    expect(isLabel("ai.saved", "Everything saved.")).toBe(false);
    expect(isLabel("lab.lastSeen", "Last seen {time}")).toBe(false);
    expect(isLabel("errors.network", "No connection")).toBe(false);
    expect(isLabel("search.keywords.overview", "Home, dashboard")).toBe(false);
    expect(isLabel("operator.namePlaceholder", "Example Ltd")).toBe(false);
    expect(normalise("Send an e-mail")).toBe(normalise("Send an email"));
    expect(normalise("Browse…")).toBe("browse");
    expect(helpText("Click **Pair a node** under [Lab nodes](/lab/nodes).")).toBe("click pair a node under lab nodes.");
  });

  it("names every label in the handbook, but those listed when the check began (the baseline)", () => {
    const baseline = readBaseline();
    const missing = unexplained(help).filter(([key]) => !(key in baseline));
    expect(
      missing.map(([key, text]) => `${key}: “${text}”`),
      "Explain these in docs/handbooks/platform/en/…: what the button or field does, where it is, what to " +
        "choose. Only a person lets one through, in apps/web/src/lib/handbook-coverage-baseline.json.",
    ).toEqual([]);
  });

  it("lists in the baseline only labels still unexplained (UPDATE_HANDBOOK_COVERAGE=1 takes the others out)", () => {
    const baseline = readBaseline();
    const still = new Set(unexplained(help).map(([key]) => key));
    const done = Object.keys(baseline).filter((key) => !still.has(key));
    if (process.env.UPDATE_HANDBOOK_COVERAGE) {
      const kept = Object.fromEntries(Object.entries(baseline).filter(([key]) => still.has(key)));
      writeFileSync(BASELINE_FILE, `${JSON.stringify(kept, null, 2)}\n`);
      return;
    }
    expect(done, "explained now, or gone: run UPDATE_HANDBOOK_COVERAGE=1 to take them out of the baseline").toEqual([]);
  });
});
