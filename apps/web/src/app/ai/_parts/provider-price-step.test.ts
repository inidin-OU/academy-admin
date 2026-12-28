/** Guards the provider form against stored prices the browser rejects in the closed "Prices" section. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { openToInvalid } from "./common";
import { PRICE_STEP } from "./model-fields";
import { PriceFields } from "./provider-form-parts";
import type { ProviderFields } from "./use-provider-form";

/** Whether the browser's step check accepts the value (its base is min=0). */
const fitsStep = (value: string, step: string) => {
  const scale = 10 ** (step.split(".")[1]?.length ?? 0);
  const units = Number(value) * scale;
  return Math.abs(units - Math.round(units)) < 1e-6 && Math.round(units) % Math.round(Number(step) * scale) === 0;
};

it("renders every price field with a step that takes the four decimals the database stores", () => {
  const stored = { input: "0.1500", output: "0.6000", cacheRead: "0.0375", cacheWrite: "0.1875" };
  const f = {
    chosen: ["standard"],
    models: { standard: "lesson-model" },
    prices: { standard: stored },
    setPrices: () => undefined,
  } as unknown as ProviderFields;
  const html = renderToStaticMarkup(createElement(PriceFields, { f }));
  const steps = [...html.matchAll(/step="([^"]+)"/g)].map((m) => m[1]!);
  expect(steps).toHaveLength(4);
  for (const step of steps) {
    expect(step).toBe(PRICE_STEP);
    for (const value of Object.values(stored)) expect(fitsStep(value, step)).toBe(true);
  }
});

it("opens every closed section around an invalid field, so the browser can show it", () => {
  const outer = { open: false, parentElement: null as unknown };
  const inner = { open: false, parentElement: { closest: () => outer } };
  outer.parentElement = { closest: () => null };
  openToInvalid({ target: { closest: () => inner } as unknown as EventTarget });
  expect([inner.open, outer.open]).toEqual([true, true]);
});

it("leaves a field outside any section alone", () => {
  expect(() => openToInvalid({ target: { closest: () => null } as unknown as EventTarget })).not.toThrow();
  expect(() => openToInvalid({ target: null })).not.toThrow();
});
