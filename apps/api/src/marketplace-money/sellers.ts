/**
 * The sellers' data (the portal's marketplace-sellers.ts) as far as reading it needs no key: which
 * required fields an organisation still has to fill in and whether it agreed to self-billing.
 */
import type { Sql } from "../db.js";
import type { SellerField } from "./contracts.js";

// ── Sellers' data (marketplace-sellers.ts), without opening anything ──

/** An organisation's seller data as stored; tax number and IBAN may still be sealed. */
export interface SellerRow {
  tenantId: string;
  legalName: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  postalCode: string | null;
  city: string | null;
  country: string | null;
  taxNumber: string | null;
  taxNumberHint: string | null;
  vatNumber: string | null;
  registrationNumber: string | null;
  iban: string | null;
  ibanHint: string | null;
  vatNote: string | null;
  chargesVat: boolean;
  selfBillingAgreedAt: Date | null;
}

/** The required fields still empty. */
export function missingOf(
  row: Pick<
    SellerRow,
    | "legalName"
    | "addressLine1"
    | "postalCode"
    | "city"
    | "country"
    | "taxNumber"
    | "vatNumber"
    | "registrationNumber"
    | "iban"
  > | null,
  required: SellerField[],
): SellerField[] {
  const filled: Record<SellerField, boolean> = {
    legal_name: !!row?.legalName,
    address: !!(row?.addressLine1 && row.postalCode && row.city),
    country: !!row?.country,
    tax_number: !!row?.taxNumber,
    vat_number: !!row?.vatNumber,
    registration_number: !!row?.registrationNumber,
    iban: !!row?.iban,
  };
  return required.filter((f) => !filled[f]);
}

/** The required seller fields still empty, per organisation. */
export async function missingByTenant(
  sql: Sql,
  tenantIds: string[],
  required: SellerField[],
): Promise<Map<string, SellerField[]>> {
  const rows = tenantIds.length
    ? await sql<
        SellerRow[]
      >`select tenant_id, legal_name, address_line1, postal_code, city, country, tax_number, vat_number, registration_number, iban, self_billing_agreed_at
        from marketplace_sellers where tenant_id = any(${tenantIds}::uuid[])`
    : [];
  const byTenant = new Map(rows.map((r) => [r.tenantId, r]));
  return new Map(tenantIds.map((t) => [t, missingOf(byTenant.get(t) ?? null, required)]));
}

/** The organisations among these that agreed to self-billing. */
export async function agreedTenants(sql: Sql, tenantIds: string[]): Promise<Set<string>> {
  if (!tenantIds.length) return new Set();
  const rows = await sql<
    { tenantId: string }[]
  >`select tenant_id from marketplace_sellers where tenant_id = any(${tenantIds}::uuid[]) and self_billing_agreed_at is not null`;
  return new Set(rows.map((r) => r.tenantId));
}
