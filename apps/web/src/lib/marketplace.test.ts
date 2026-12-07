// Covers the marketplace's form helpers, including the case “turns euros and percent into cents and basis points as the portal's page does”.
import { describe, expect, it } from "vitest";
import { bps, cents, euros, percent, runTotal, sumQuarters } from "./marketplace";

describe("the marketplace's form helpers", () => {
  it("turns euros and percent into cents and basis points as the portal's page does", () => {
    expect(cents("12,50")).toBe(1250);
    expect(cents("0.5")).toBe(50);
    expect(cents("-3")).toBe(0);
    expect(cents("abc")).toBe(0);
    expect(euros(550)).toBe("5.50");
    expect(bps("12,5")).toBe(1250);
    expect(bps("150")).toBe(10000);
    expect(percent(1250)).toBe("12.5");
  });

  it("adds up a seller's quarters and what a run pays out", () => {
    const q = { grossCents: 2450, considerationCents: 1725, feesCents: 275, taxCents: 450, activities: 1 };
    const zero = { grossCents: 0, considerationCents: 0, feesCents: 0, taxCents: 0, activities: 0 };
    expect(sumQuarters([q, zero, q, zero])).toEqual({
      grossCents: 4900,
      considerationCents: 3450,
      feesCents: 550,
      taxCents: 900,
      activities: 2,
    });
    const p = (amountCents: number, status: "prepared" | "withheld" | "cancelled" | "paid") => ({
      amountCents,
      status,
    });
    expect(
      runTotal({ payouts: [p(4500, "prepared"), p(4500, "withheld"), p(100, "cancelled"), p(700, "paid")] as never }),
    ).toBe(5200);
  });
});
