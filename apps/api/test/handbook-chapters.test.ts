// Verify that splitting a handbook source preserves its rendered headings and page ownership.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { handbookFiles, readHandbookSource } from "../src/handbook-source.js";

it("assembles each handbook page from its own adjacent chapters", () => {
  const dir = mkdtempSync(join(tmpdir(), "handbook-chapters-"));
  try {
    writeFileSync(join(dir, "billing.md"), "Billing\n\n[Invoices](billing.invoices.section.md)\n");
    writeFileSync(join(dir, "billing.invoices.section.md"), "## Invoices\n\nRead a statement.\n");
    expect(handbookFiles(dir)).toEqual(["billing.md"]);
    expect(readHandbookSource(dir, "billing.md")).toBe("Billing\n\n## Invoices\n\nRead a statement.\n");
    writeFileSync(join(dir, "billing.md"), "[Invoices](support.invoices.section.md)\n");
    expect(() => readHandbookSource(dir, "billing.md")).toThrow("belongs to another page");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
