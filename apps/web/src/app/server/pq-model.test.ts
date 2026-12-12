// Covers the tab Post-quantum's model (ADR 0035): its sections in their order, warnings first, never a red tone.
import { describe, expect, it } from "vitest";
import { PQ_TONE, sectionRows, sectionsOf, type PqRow } from "./pq-model";

const row = (section: PqRow["section"], peer: string, status: PqRow["status"], component: string | null = null) => ({
  section,
  component,
  peer,
  group: null,
  status,
  reason: "hybrid",
  detail: null,
  lastSeen: null,
  browsers: false,
});

describe("the tab Post-quantum", () => {
  it("shows the sections that have rows, in the order Internal, External, Incoming", () => {
    expect(sectionsOf([row("incoming", "a", "pq"), row("internal", "b", "pq")])).toEqual(["internal", "incoming"]);
    expect(sectionsOf([])).toEqual([]);
  });

  it("lists warnings first, then unknown, then post-quantum, each by component and peer", () => {
    const rows = [
      row("external", "z.example", "pq", "api"),
      row("external", "b.example", "unknown"),
      row("external", "c.example", "warning", "relay"),
      row("external", "a.example", "warning", "api"),
      row("internal", "10.0.0.1", "warning"),
    ];
    expect(sectionRows(rows, "external").map((r) => r.peer)).toEqual([
      "a.example",
      "c.example",
      "b.example",
      "z.example",
    ]);
  });

  it("colours a warning amber and nothing red", () => {
    expect(PQ_TONE.warning.dot).toContain("amber");
    expect(Object.values(PQ_TONE).some((t) => `${t.dot} ${t.band}`.includes("red"))).toBe(false);
  });
});
