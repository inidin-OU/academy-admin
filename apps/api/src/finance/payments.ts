/** The ledger's rows as the routes show them, and the bookkeeping CSV's cells. */
import type postgres from "postgres";

export type Fragment = postgres.PendingQuery<postgres.Row[]>;

export interface PaymentRow {
  id: string;
  stripeId: string;
  kind: string;
  description: string;
  accountId: string | null;
  tenantId: string | null;
  organisation: string | null;
  customerName: string | null;
  customerEmail: string | null;
  amountCents: number;
  taxCents: number;
  refundedCents: number;
  currency: string;
  status: string;
  invoiceUrl: string | null;
  invoicePdf: string | null;
  live: boolean;
  occurredAt: Date;
  saleModel: "agency" | "resale" | null;
  commissionCents: number | null;
  shareCents: number | null;
}
export const toView = (r: PaymentRow) => ({ ...r, occurredAt: r.occurredAt.toISOString() });
export const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;
export const escapeLike = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** A cell of the bookkeeping CSV, as the portal writes it: `;`-separated, formulas defused. */
export function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  // Spreadsheets would run a leading = + - @ as a formula, also after a tab, CR or spaces they drop
  // on import; a leading tab or CR alone is defused too (OWASP's CSV injection list).
  // oxlint-disable-next-line eslint/no-control-regex -- control characters before a formula sign are what it looks for
  const safe = /^[\s\u0000-\u001f]*[=+\-@]|^[\t\r]/.test(s) ? `'${s}` : s;
  return /[",;\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
/** Cents as euros with two decimals, as the portal's CSV shows them. */
export const euros = (c: number) => (c / 100).toFixed(2);
