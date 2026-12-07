/**
 * The invoice PDF (the portal's marketplace-invoices.ts), for the commission invoice and the others,
 * and the two parties a commission invoice names.
 */
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { Sql } from "../db.js";
import { marketplaceSettings } from "../marketplace-money.js";
import { documentDay } from "../time/company.js";
import { FONTS } from "./fonts.js";

const T: Record<string, string> = {
  invoice: "Invoice",
  commission: "Commission invoice",
  correction: "Corrective invoice",
  corrects: "Corrects invoice",
  credit: "Credit note",
  credits: "Corrects invoices",
  number: "Number",
  date: "Date",
  from: "From",
  to: "To",
  item: "Item",
  net: "Net",
  tax: "Tax",
  total: "Total",
  rate: "rate",
  vat: "VAT number",
  reg: "Registration",
};

/** One party of an invoice: its name, its address lines and its VAT and registration numbers. */
export interface InvoiceParty {
  name: string;
  lines: string[];
  vatNumber?: string | null;
  registration?: string | null;
}

/** An invoice as PDF: one line of goods or services, gross with its tax, and the note. */
export async function invoicePdf(input: {
  commission: boolean;
  /** A corrective invoice (the portal's ADR 0552): the invoice it corrects, its number and its date as printed. */
  corrects?: { number: string; day: string } | null;
  /** A credit note (the portal's ADR 0552 addendum): the invoices it corrects, as printed on it. */
  credits?: { number: string; day: string }[] | null;
  number: string;
  issuedAt: Date;
  timeZone: string;
  from: InvoiceParty;
  to: InvoiceParty;
  item: string;
  grossCents: number;
  taxCents: number;
  rateBps: number;
  currency: string;
  notes: string[];
}): Promise<Uint8Array> {
  const t = T;
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const regular = await doc.embedFont(FONTS.regular, { subset: true });
  const bold = await doc.embedFont(FONTS.bold, { subset: true });
  const money = (c: number) =>
    new Intl.NumberFormat("en", { style: "currency", currency: input.currency.toUpperCase() }).format(c / 100);
  const page: PDFPage = doc.addPage([595, 842]);
  let y = 800;
  const text = (s: string, x: number, f: PDFFont = regular, size = 10) =>
    page.drawText(s, { x, y, size, font: f, color: rgb(0.06, 0.09, 0.16) });
  const right = (s: string, xRight: number, f: PDFFont = regular, size = 10) =>
    page.drawText(s, { x: xRight - f.widthOfTextAtSize(s, size), y, size, font: f });
  const line = (dy = 14) => {
    y -= dy;
  };
  text(
    input.credits ? t.credit! : input.corrects ? t.correction! : input.commission ? t.commission! : t.invoice!,
    50,
    bold,
    16,
  );
  line(24);
  text(`${t.number}: ${input.number}`, 50);
  text(`${t.date}: ${documentDay(input.timeZone, input.issuedAt)}`, 300);
  if (input.corrects) {
    line();
    text(`${t.corrects}: ${input.corrects.number} (${input.corrects.day})`, 50);
  }
  if (input.credits?.length) {
    line();
    text(`${t.credits}: ${input.credits.map((c) => `${c.number} (${c.day})`).join(", ")}`, 50);
  }
  line(22);
  text(t.from!, 50, bold);
  text(t.to!, 300, bold);
  line();
  const party = (p: InvoiceParty) => [
    p.name,
    ...p.lines,
    ...(p.vatNumber ? [`${t.vat}: ${p.vatNumber}`] : []),
    ...(p.registration ? [`${t.reg}: ${p.registration}`] : []),
  ];
  const from = party(input.from),
    to = party(input.to);
  for (let i = 0; i < Math.max(from.length, to.length); i++) {
    if (from[i]) text(from[i]!.slice(0, 45), 50);
    if (to[i]) text(to[i]!.slice(0, 45), 300);
    line();
  }
  line(12);
  text(t.item!, 50, bold, 9);
  right(t.net!, 400, bold, 9);
  // zone: utc – a number's format (the rate), no date
  right(`${t.tax} (${t.rate} ${(input.rateBps / 100).toLocaleString("en")} %)`, 480, bold, 9);
  right(t.total!, 545, bold, 9);
  line();
  text(input.item.slice(0, 50), 50, regular, 9);
  right(money(input.grossCents - input.taxCents), 400, regular, 9);
  right(money(input.taxCents), 480, regular, 9);
  right(money(input.grossCents), 545, regular, 9);
  line(24);
  text(t.total!, 50, bold, 11);
  right(money(input.grossCents), 545, bold, 11);
  line(22);
  for (const n of input.notes.filter(Boolean)) {
    text(n.slice(0, 110), 50, regular, 8);
    line(12);
  }
  return doc.save();
}

// ── The commission invoice (marketplace-invoices.ts) ──

/** The platform as an invoice's party: the issuer of the payout settings, else the site's name. */
export async function platformParty(sql: Sql, siteName: string): Promise<InvoiceParty> {
  const i = (await marketplaceSettings(sql)).payouts.issuer;
  return {
    name: i?.name ?? siteName,
    lines: (i?.address ?? "").split("\n").filter(Boolean),
    vatNumber: i?.vatNumber,
    registration: i?.registrationNumber,
  };
}

/** An organisation as an invoice's party, from its seller data or else its name. */
export async function organisationParty(sql: Sql, tenantId: string): Promise<InvoiceParty> {
  const [s] = await sql<
    {
      legalName: string | null;
      addressLine1: string | null;
      addressLine2: string | null;
      postalCode: string | null;
      city: string | null;
      country: string | null;
      vatNumber: string | null;
      registrationNumber: string | null;
    }[]
  >`
    select legal_name, address_line1, address_line2, postal_code, city, country, vat_number, registration_number from marketplace_sellers where tenant_id = ${tenantId}`;
  const [t] = await sql<{ name: string }[]>`select name from tenants where id = ${tenantId}`;
  return {
    name: s?.legalName ?? t?.name ?? "",
    lines: [s?.addressLine1, s?.addressLine2, [s?.postalCode, s?.city].filter(Boolean).join(" "), s?.country].filter(
      (v): v is string => !!v,
    ),
    vatNumber: s?.vatNumber,
    registration: s?.registrationNumber,
  };
}
