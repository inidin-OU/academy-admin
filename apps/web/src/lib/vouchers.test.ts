// Covers a voucher's body from the form, including the case “knows vouchers of points and no packs of points any more (the portal's ADR 0437)”.
import { describe, expect, it } from "vitest";
import { VOUCHER_KINDS, voucherBody } from "./vouchers";

const fields = (values: Record<string, string>) => (name: string) => values[name] ?? "";

describe("a voucher's body from the form", () => {
  it("knows vouchers of points and no packs of points any more (the portal's ADR 0437)", () => {
    expect(VOUCHER_KINDS).toEqual(["all", "premium", "organisation_plan", "course_request", "points"]);
  });

  it("gives a voucher of points its points and days, nothing off, once, and never an organisation", () => {
    const get = fields({
      points: "25",
      pointsDays: "60",
      percent: "10",
      months: "3",
      target: "acme",
      note: "Thank you",
    });
    expect(voucherBody(get, { kind: "points", off: "percent", duration: "months", who: "organisation" })).toEqual({
      points: 25,
      pointsDays: 60,
      appliesTo: "points",
      duration: "once",
      note: "Thank you",
    });
    expect(
      voucherBody(fields({ points: "5", pointsDays: "30", target: "lea@example.test" }), {
        kind: "points",
        off: "amount",
        duration: "once",
        who: "learner",
      }),
    ).toEqual({
      points: 5,
      pointsDays: 30,
      appliesTo: "points",
      learnerEmail: "lea@example.test",
      duration: "once",
      note: "",
    });
  });

  it("keeps a discount voucher as before", () => {
    expect(
      voucherBody(fields({ amount: "10,50", months: "3", target: "acme", max: "5" }), {
        kind: "organisation_plan",
        off: "amount",
        duration: "months",
        who: "organisation",
      }),
    ).toEqual({
      amountOffCents: 1050,
      currency: "eur",
      appliesTo: "organisation_plan",
      organisationSlug: "acme",
      duration: "months",
      durationMonths: 3,
      maxRedemptions: 5,
      note: "",
    });
    expect(
      voucherBody(fields({ code: "PRO-10", percent: "10" }), {
        kind: "premium",
        off: "percent",
        duration: "once",
        who: "anyone",
      }),
    ).toEqual({ code: "PRO-10", percentOff: 10, appliesTo: "premium", duration: "once", note: "" });
  });
});
