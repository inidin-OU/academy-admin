// Covers the portal's price calculation and an add-on's margin.
import { describe, expect, it } from "vitest";
import {
  calculateAddon,
  calculateLearner,
  calculatePlan,
  centsOf,
  costPerRequest,
  euro,
  euroPerPoint,
  money,
  type PricingCosts,
} from "./finance";

// The portal's own test numbers (its packages/contracts/src/pricing.test.ts).
const costs: PricingCosts = {
  aiInputPerMillion: 0.4,
  aiOutputPerMillion: 2,
  requestInputTokens: 4000,
  requestOutputTokens: 600,
  companionRequestsPerLearner: 40,
  learnerRequestsHeavy: 300,
  deeplPerMillionChars: 20,
  translationCheckPerMillionChars: 3,
  languageAdaptPerMillionChars: 12,
  charsPerTranslation: 800,
  translationsPerLearner: 30,
  serverBase: 300,
  storagePerGb: 0.02,
  deliveryPerGb: 0.005,
  livePerHour: 0.01,
  knowledgePerPage: 0.0005,
  supportPerHour: 40,
  paymentPercent: 2.7,
  paymentFixed: 0.25,
  vatPercent: 21,
  proFeaturesPerLearner: 0.3,
  proSupportPerLearner: 0.5,
  buffer: 3,
  targetMargin: 50,
};
const business = {
  monthlyCents: 44900,
  learners: 300,
  supportMinutes: 60,
  baseShareCents: 500,
  quotas: {
    knowledgeSources: 10,
    knowledgeDocuments: 10000,
    knowledgeMb: 10240,
    knowledgePages: 10000,
    mediaGb: 100,
    deliveryGb: 1000,
    liveHours: 500,
    liveRoomSize: 100,
    creativeRooms: 50,
    labPlaces: 25,
    labStorageGb: 50,
  },
};

describe("the portal's price calculation", () => {
  it("prices one companion request from tokens and model prices", () => {
    expect(costPerRequest(costs)).toBeCloseTo(0.0028, 6);
  });
  it("keeps the business plan above the target margin at three times the costs", () => {
    const r = calculatePlan(business, costs);
    expect(r.ai).toBeCloseTo(33.6, 1);
    expect(r.infra).toBeCloseTo(23.2, 1);
    expect(r.margin!).toBeGreaterThan(75);
    expect(r.marginBuffered!).toBeGreaterThanOrEqual(50);
    expect(r.minPrice).toBeLessThanOrEqual(449);
    expect(calculatePlan(business, { ...costs, aiOutputPerMillion: 4 }).marginBuffered!).toBeLessThan(
      r.marginBuffered!,
    );
  });
  it("has no margin for a free plan and a positive one for Pro learners (VAT taken out)", () => {
    expect(calculatePlan({ ...business, monthlyCents: 0 }, costs).margin).toBeNull();
    const pro = calculateLearner(1889, 1, costs);
    expect(pro.margin!).toBeGreaterThan(75);
    expect(pro.marginBuffered!).toBeGreaterThan(50);
  });
});

describe("an add-on's margin", () => {
  it("is net per month for a recurring add-on, also paid yearly, and per unit for one paid once", () => {
    // The lab node of the price report: 249 € a month or 2,490 € a year, 87 € direct cost a month.
    const node = calculateAddon(
      { kind: "recurring", monthlyCents: 24900, yearlyCents: 249000, onceCents: null, costCents: 8700 },
      costs,
    );
    expect(node.payment).toBeCloseTo(249 * 0.027 + 0.25, 4);
    expect(node.margin).toBe(Math.round(((249 - 87 - node.payment) / 249) * 1000) / 10);
    expect(node.marginYearly!).toBeLessThan(node.margin!);
    expect(node.minPrice).toBeCloseTo(Math.ceil(((87 + 0.25) / (1 - 0.027 - 0.5)) * 100) / 100, 2);
    const runs = calculateAddon(
      { kind: "one_time", monthlyCents: null, yearlyCents: null, onceCents: 5900, costCents: 1000 },
      costs,
    );
    expect(runs.margin!).toBeGreaterThan(75);
    expect(runs.marginYearly).toBeNull();
    // Quoted without a price: no margin to show.
    expect(
      calculateAddon(
        { kind: "on_request", monthlyCents: null, yearlyCents: null, onceCents: null, costCents: 0 },
        costs,
      ).margin,
    ).toBeNull();
  });
});

describe("money", () => {
  it("shows cents as euros and reads typed euros back as whole cents", () => {
    expect(money(2490)).toBe("€24.90");
    // A course point for orientation: Pro's 24.90 a month for 40 points.
    expect(euro(euroPerPoint(2490, 40)!)).toBe("€0.62");
    expect(euroPerPoint(2490, 0)).toBeNull();
    expect(centsOf("24,90")).toBe(2490);
    expect(centsOf("0.1")).toBe(10);
    expect(centsOf("")).toBeNull();
    expect(centsOf("-1")).toBeNull();
  });
});
