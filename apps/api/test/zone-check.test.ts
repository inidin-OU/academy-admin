// Covers the zone check, including the case “lets a place through that names its stage and why, on its line or up to three lines above”.
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain script without types
import { EXCLUDED, SOURCE, measure, placesOn, zonePlaces } from "../../../scripts/zone-check.mjs";

// The zone check (the portal's ADR 0535) finds calendar boundaries that name no zone; a place that is right on purpose names
// its stage. The patterns are written out here as the code has them.

describe("the zone check", () => {
  it.each([
    ["select * from t where valid_until < current_date", 1], // fixed clock: a pattern as text, no clock read
    ["update t set day = now()::date", 1],
    ["where created_at >= date_trunc('month', now())", 1], // fixed clock: a pattern as text, no clock read
    ["where created_at >= date_trunc('month', now(), ${zone})", 0],
    ["const month = from.toISOString().slice(0, 7);", 1], // fixed clock: a pattern as text, no clock read
    ["const day = at.toISOString().slice(0, 10);", 1], // fixed clock: a pattern as text, no clock read
    ["const stamp = at.toISOString().slice(0, 19);", 0],
    ["const y = new Date().getFullYear();", 1], // fixed clock: a pattern as text, no clock read
    ["const y = new Date().getUTCFullYear();", 0], // fixed clock: a pattern as text, no clock read
    ["d.setHours(0, 0, 0, 0);", 1],
    ["const start = new Date(year, month, 1);", 1],
    ["const start = new Date(Date.UTC(year, month, 1));", 0],
    ["const at = new Date(row.createdAt);", 0],
    ['const text = d.toLocaleDateString("de");', 1],
    ['const text = d.toLocaleDateString("de", { dateStyle: "long", timeZone: "UTC" });', 0],
    ["const n = list.length;", 0],
  ])("%s: %i", (line, n) => {
    expect(placesOn(line)).toBe(n);
  });

  it("lets a place through that names its stage and why, on its line or up to three lines above", () => {
    expect(zonePlaces("const y = d.getFullYear(); // zone: customer – the person's own year, d is local")).toBe(0); // fixed clock: a pattern as text, no clock read
    expect(zonePlaces("-- zone: operation – the platform's own day\nwhere day = current_date")).toBe(0); // fixed clock: a pattern as text, no clock read
    expect(zonePlaces("// zone: company\nconst y = d.getFullYear();")).toBe(1); // fixed clock: a pattern as text, no clock read
    expect(zonePlaces("// zone: whoever – why\nconst y = d.getFullYear();")).toBe(1); // fixed clock: a pattern as text, no clock read
    expect(zonePlaces("// zone: utc – far above\n\n\n\n\nconst y = d.getFullYear();")).toBe(1); // fixed clock: a pattern as text, no clock read
  });

  it("finds the pages' places too: a format without a zone, the browser's offset (addendum Z7)", () => {
    expect(placesOn('const f = new Intl.DateTimeFormat("en-GB", { dateStyle: "short" });')).toBe(1);
    expect(placesOn('const f = new Intl.DateTimeFormat("en-GB", { timeZone: zone });')).toBe(0);
    expect(placesOn("const local = d.getTime() - d.getTimezoneOffset() * 60_000;")).toBe(1);
    expect(placesOn('const text = (rate / 100).toLocaleString("en", { maximumFractionDigits: 2 });')).toBe(0);
    expect(placesOn("const text = total.toLocaleString();")).toBe(0);
    expect(zonePlaces("// zone: viewer – the browser's own zone on purpose\nconst o = d.getTimezoneOffset();")).toBe(0);
    expect(zonePlaces('new Intl.DateTimeFormat("en-GB", {\n  dateStyle: "short",\n  timeZone: zone,\n});')).toBe(0);
  });

  it("reads the console's pages and leaves out the two places that format", () => {
    const files = Object.keys(measure());
    expect(files.every((f: string) => /^apps\/(api|web)\//.test(f))).toBe(true);
    expect(SOURCE.test("apps/web/src/app/ai/page.tsx")).toBe(true);
    expect(SOURCE.test("apps/web/src/lib/dates.ts")).toBe(true);
    expect(EXCLUDED.test("apps/web/src/lib/dates.ts")).toBe(true);
    expect(EXCLUDED.test("apps/web/src/lib/time-zone.ts")).toBe(true);
    expect(EXCLUDED.test("apps/web/src/app/ai/page.tsx")).toBe(false);
  });

  it("takes a toLocale*String whose timeZone follows on the next lines", () => {
    expect(zonePlaces('d.toLocaleDateString(locale, {\n  dateStyle: "long",\n  timeZone: zone,\n});')).toBe(0);
    expect(zonePlaces('d.toLocaleDateString(locale, {\n  dateStyle: "long",\n});')).toBe(1);
  });
});
