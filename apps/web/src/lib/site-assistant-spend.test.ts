// Covers the website assistant's spend on the page, including the case “writes euros, and an amount under a cent as such”.
import { describe, expect, it } from "vitest";
import {
  budgetPercent,
  budgetState,
  euroText,
  niceCeiling,
  shortDay,
  spendSummary,
  untilReset,
  type SpendDay,
} from "./site-assistant-spend";

const day = (d: string, cents: number, conversations = 0): SpendDay => ({
  day: d,
  cents,
  answers: conversations * 2,
  audioSeconds: 0,
  characters: 0,
  conversations,
});

describe("the website assistant's spend on the page", () => {
  it("writes euros, and an amount under a cent as such", () => {
    expect(euroText(0)).toBe("0.00 €");
    expect(euroText(0.4)).toBe("< 0.01 €");
    expect(euroText(1)).toBe("0.01 €");
    expect(euroText(1234.5)).toBe("12.35 €");
  });

  it("places today against the budget", () => {
    expect(budgetState(10, 0)).toBe("none");
    expect(budgetState(0, 500)).toBe("ok");
    expect(budgetState(399, 500)).toBe("ok");
    expect(budgetState(400, 500)).toBe("near");
    expect(budgetState(500, 500)).toBe("used");
    expect(budgetPercent(512, 500)).toBe(102);
    expect(budgetPercent(5, 0)).toBe(0);
  });

  it("says how long until the budget starts anew", () => {
    const now = Date.parse("2026-11-26T20:47:30Z");
    expect(untilReset("2026-11-27T00:00:00.000Z", now)).toBe("3 h 13 min");
    expect(untilReset("2026-11-26T21:00:00.000Z", now)).toBe("13 min");
    expect(untilReset("2026-11-26T20:00:00.000Z", now)).toBe("0 min");
  });

  it("sums a range: total, average per day, the peak and the days at the budget", () => {
    const s = spendSummary(
      [day("2026-11-24", 0), day("2026-11-25", 520, 9), day("2026-11-26", 80, 3), day("2026-11-27", 0)],
      500,
    );
    expect(s).toMatchObject({ totalCents: 600, averageCents: 150, activeDays: 2, daysAtBudget: 1, conversations: 12 });
    expect(s.peak?.day).toBe("2026-11-25");
    expect(spendSummary([day("2026-11-24", 0)], 500).peak).toBeNull();
    expect(spendSummary([], 0).averageCents).toBe(0);
  });

  it("rounds the chart's top up to a round step close above", () => {
    expect(niceCeiling(0)).toBe(1);
    expect(niceCeiling(3.2)).toBe(4);
    expect(niceCeiling(540)).toBe(600);
    expect(niceCeiling(500)).toBe(500);
    expect(niceCeiling(501)).toBe(600);
    expect(niceCeiling(810)).toBe(1000);
    expect(niceCeiling(0.07)).toBe(0.08);
  });

  it("shows the site's UTC day as it is", () => {
    expect(shortDay("2026-11-26")).toBe("26 Nov");
  });
});
