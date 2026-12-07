/** Verifies that the provider editor shares price warnings, review colours and effort names through its public exports. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { effortName, ListPrices } from "./body";
import { ListPriceLine, ListPriceNote } from "./prices";
import { STATUS_TONE } from "./provider-card";

const list = new Map([["lesson-model", { input: 8, output: 32 }]]);

function priceNote(model: string, input: number, output: number) {
  return renderToStaticMarkup(
    createElement(ListPrices.Provider, { value: list }, createElement(ListPriceNote, { model, input, output })),
  );
}

it.each([
  { input: 3.99, output: 32 },
  { input: 8, output: 15.99 },
])("shows the list prices when either entered price is below half ($input in, $output out)", ({ input, output }) => {
  const html = priceNote("lesson-model-2026", input, output);
  expect(html).toContain("€8.00 in, €32.00 out per million tokens");
  expect(html).toContain("Are these its cache prices?");
});

it("leaves a regular price, the exact threshold and an unknown model unmarked", () => {
  expect(priceNote("lesson-model", 8, 32)).toBe("");
  expect(priceNote("lesson-model", 4, 16)).toBe("");
  expect(priceNote("unlisted", 1, 1)).toBe("");
});

it("renders the provider card's review colour beside its status and keeps the effort label available", () => {
  const html = renderToStaticMarkup(
    createElement(ListPriceLine, {
      price: {
        status: "below_list",
        sources: { openrouter: null, litellm: null },
        confident: null,
        appliedAt: null,
        checkedAt: "2026-12-01",
      },
      busy: false,
      onApply: vi.fn(),
    }),
  );
  expect(html).toContain(`${STATUS_TONE.below_list}">far below the list</span>`);
  expect(effortName("xhigh")).toBe("extra high");
});
