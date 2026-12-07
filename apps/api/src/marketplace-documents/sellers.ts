/**
 * Opening a seller's tax number and IBAN from the portal's copy for the console, for the documents
 * that print them (the SEPA file and the sellers' report).
 */
import { AuthError } from "../auth.js";
import type { Sql } from "../db.js";
import type { SellerRow } from "../marketplace-money.js";
import { openSecret } from "../org-audit.js";

// ── Sellers' tax numbers and IBANs: the console's copy (portal ADR 0442) ──

/** How the portal seals a value with the organisation's data key; the console can't open those. */
const PREFIX = "enc:v1:";

/**
 * One field of a seller: the portal's copy for the console, sealed with the console's own key
 * (CONSOLE_KMS_KEY), which the portal writes when the organisation saves it. A value stored before
 * encryption (no prefix) reads back as it is. The console never opens an organisation's data key:
 * without a copy (an organisation with a key service of its own, or keys destroyed) the document
 * can't be made, rather than leaving its IBAN out.
 */
export function openField(consoleKey: Buffer | null, copy: Buffer | null, value: string): string {
  if (!value.startsWith(PREFIX)) return value;
  if (!copy)
    throw new AuthError(
      409,
      "seller_copy_missing",
      "the portal keeps no copy of this seller's data for the console (an organisation with its own key service, or destroyed keys)",
    );
  if (!consoleKey)
    throw new AuthError(409, "no_console_key", "the console can't open sealed seller data (CONSOLE_KMS_KEY)");
  try {
    return openSecret(consoleKey, copy);
  } catch {
    throw new AuthError(409, "seller_copy_missing", "this seller's copy for the console can't be opened");
  }
}

/** Seller data of an organisation with tax number and IBAN opened (the portal's openSeller). */
export async function openSeller(sql: Sql, consoleKey: Buffer | null, tenantId: string): Promise<SellerRow | null> {
  const [row] = await sql<(SellerRow & { taxNumberPlatform: Buffer | null; ibanPlatform: Buffer | null })[]>`
    select * from marketplace_sellers where tenant_id = ${tenantId}`;
  if (!row) return null;
  const { taxNumberPlatform, ibanPlatform, ...seller } = row;
  return {
    ...seller,
    taxNumber: row.taxNumber ? openField(consoleKey, taxNumberPlatform, row.taxNumber) : null,
    iban: row.iban ? openField(consoleKey, ibanPlatform, row.iban) : null,
  };
}
