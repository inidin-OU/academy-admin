// Covers the portal's warnings from /readyz, including the case “passes on what the portal warns about, while it stays ready”.
import { describe, expect, it } from "vitest";
import { portalWarnings } from "../src/portal-readiness.js";

const answer = (status: number, body: unknown) =>
  (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;

describe("the portal's warnings from /readyz", () => {
  it("passes on what the portal warns about, while it stays ready", async () => {
    const fetcher = answer(200, { status: "ready", warnings: ["platform_tables_in_both_schemas: beta_codes"] });
    expect(await portalWarnings("https://api.academy.test/readyz", fetcher)).toEqual([
      "platform_tables_in_both_schemas: beta_codes",
    ]);
  });

  it("is empty without an address, without warnings, on an error or an unexpected answer", async () => {
    expect(await portalWarnings(null, answer(200, { warnings: ["x"] }))).toEqual([]);
    expect(await portalWarnings("https://api.academy.test/readyz", answer(200, { status: "ready" }))).toEqual([]);
    expect(await portalWarnings("https://api.academy.test/readyz", answer(503, { warnings: ["x"] }))).toEqual([]);
    expect(await portalWarnings("https://api.academy.test/readyz", answer(200, { warnings: "x" }))).toEqual([]);
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    expect(await portalWarnings("https://api.academy.test/readyz", down)).toEqual([]);
  });

  it("keeps ten warnings at most, each cut, and only text", async () => {
    const many = [...Array.from({ length: 12 }, (_, i) => `w${i}`), 5, "", "a".repeat(400)];
    const got = await portalWarnings("https://api.academy.test/readyz", answer(200, { warnings: many }));
    expect(got).toHaveLength(10);
    expect(got.every((w) => typeof w === "string" && w.length <= 300)).toBe(true);
  });
});
