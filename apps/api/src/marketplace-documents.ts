/*
 * The marketplace's documents, made as the portal makes them (its payments/marketplace-documents.ts,
 * marketplace-payout-io.ts, marketplace-invoices.ts and seller-report.ts): the SEPA credit transfer
 * file of a released run (pain.001.001.03), the run's CSV, the statement of one payout, the monthly
 * commission invoice and the yearly sellers' report as CSV and OECD DPI XML. Nothing is stored:
 * each is made on request from the database, like in the portal. Change a generator only together
 * with the portal's.
 *
 * The parts are in marketplace-documents/: opening a seller's data (sellers.ts), the fonts, the SEPA
 * file, the invoice, a run's files and the sellers' report. A payout's statement is in this file.
 */
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { AuthError } from "./auth.js";
import type { Sql } from "./db.js";
import { FONTS } from "./marketplace-documents/fonts.js";
import { marketplaceSettings, type SellerRow } from "./marketplace-money.js";
import { localDay } from "./time/calendar.js";
import { documentDay } from "./time/company.js";

export { invoicePdf, organisationParty, platformParty } from "./marketplace-documents/invoice.js";
export type { InvoiceParty } from "./marketplace-documents/invoice.js";
export { runCsv, runSepa } from "./marketplace-documents/run-files.js";
export { sellerReportCsv, sellerReportXml } from "./marketplace-documents/seller-report.js";
export { openField, openSeller } from "./marketplace-documents/sellers.js";
export { sepaFile } from "./marketplace-documents/sepa.js";
export type { SepaTransfer } from "./marketplace-documents/sepa.js";

// ── The generators (marketplace-documents.ts) ──

/** One line of a statement: a booking of the payout with its amounts. */
export interface StatementLine {
  date: Date;
  kind: string;
  item: string | null;
  grossCents: number;
  taxCents: number;
  commissionCents: number;
  shareCents: number;
}

const L: Record<string, string> = {
  statement: "Statement",
  selfBilling: "Self-billing statement",
  number: "Number",
  date: "Date",
  run: "Payout run",
  from: "From",
  to: "To",
  gross: "Gross",
  tax: "Tax",
  commission: "Commission",
  share: "Share",
  total: "Paid out",
  vat: "VAT status",
  iban: "Paid to",
  selfBillingNote: "Issued by the platform on behalf of the seller under the self-billing agreement.",
  opening: "Opening balance",
  sale: "Sale",
  refund: "Refund",
  dispute: "Dispute",
  dispute_won: "Dispute won",
  adjustment: "Adjustment",
  payout: "Payout",
};

/** What a statement is made from: the payout, its seller and its bookings. */
interface StatementInput {
  timeZone: string;
  selfBilling: boolean;
  number: string;
  runNumber: number;
  issuedAt: Date;
  platform: string;
  seller: Pick<
    SellerRow,
    | "legalName"
    | "addressLine1"
    | "addressLine2"
    | "postalCode"
    | "city"
    | "country"
    | "vatNumber"
    | "vatNote"
    | "ibanHint"
  > | null;
  organisation: string;
  currency: string;
  lines: StatementLine[];
  paidCents: number;
}

/** Writes text line by line down the pages; a full page goes on on a new one. */
interface StatementWriter {
  regular: PDFFont;
  bold: PDFFont;
  text: (s: string, x: number, f?: PDFFont, size?: number) => void;
  right: (s: string, xRight: number, f?: PDFFont, size?: number) => void;
  line: (dy?: number) => void;
}

/** A writer on a new first page of the document: the page and the line's height are its own state. */
function statementWriter(doc: PDFDocument, regular: PDFFont, bold: PDFFont): StatementWriter {
  let page: PDFPage = doc.addPage([595, 842]);
  let y = 800;
  const text = (s: string, x: number, f: PDFFont = regular, size = 10) =>
    page.drawText(s, { x, y, size, font: f, color: rgb(0.06, 0.09, 0.16) });
  const right = (s: string, xRight: number, f: PDFFont = regular, size = 10) =>
    page.drawText(s, { x: xRight - f.widthOfTextAtSize(s, size), y, size, font: f });
  const line = (dy = 14) => {
    y -= dy;
    if (y < 60) {
      page = doc.addPage([595, 842]);
      y = 800;
    }
  };
  return { regular, bold, text, right, line };
}

/** The title, the numbers and the two parties side by side. */
function statementHead(w: StatementWriter, input: StatementInput) {
  const { bold, text, line } = w;
  text(input.selfBilling ? L.selfBilling! : L.statement!, 50, bold, 16);
  line(24);
  text(`${L.number}: ${input.number}`, 50);
  text(`${L.date}: ${documentDay(input.timeZone, input.issuedAt)}`, 300);
  line();
  text(`${L.run}: ${input.runNumber}`, 50);
  line(22);
  text(L.from!, 50, bold);
  text(L.to!, 300, bold);
  line();
  const s = input.seller;
  const to = [
    s?.legalName ?? input.organisation,
    s?.addressLine1,
    s?.addressLine2,
    [s?.postalCode, s?.city].filter(Boolean).join(" "),
    s?.country,
    s?.vatNumber,
  ].filter((v): v is string => !!v);
  const from = [input.platform];
  for (let i = 0; i < Math.max(to.length, from.length); i++) {
    if (from[i]) text(from[i]!, 50);
    if (to[i]) text(to[i]!, 300);
    line();
  }
}

/** The bookings' table and the total paid out. */
function statementTable(w: StatementWriter, input: StatementInput) {
  const { regular, bold, text, right, line } = w;
  const money = (c: number) =>
    new Intl.NumberFormat("en", { style: "currency", currency: input.currency.toUpperCase() }).format(c / 100);
  const day = (d: Date) => localDay(input.timeZone, d);
  line(10);
  const cols = { gross: 330, tax: 395, commission: 470, share: 545 };
  text(L.date!, 50, bold, 9);
  right(L.gross!, cols.gross, bold, 9);
  right(L.tax!, cols.tax, bold, 9);
  right(L.commission!, cols.commission, bold, 9);
  right(L.share!, cols.share, bold, 9);
  line();
  for (const l of input.lines) {
    const label = `${day(l.date)}  ${L[l.kind] ?? l.kind}${l.item ? `: ${l.item}` : ""}`;
    text(label.length > 52 ? `${label.slice(0, 51)}…` : label, 50, regular, 9);
    right(money(l.grossCents), cols.gross, regular, 9);
    right(money(l.taxCents), cols.tax, regular, 9);
    right(money(l.commissionCents), cols.commission, regular, 9);
    right(money(l.shareCents), cols.share, regular, 9);
    line(13);
  }
  line(6);
  text(L.total!, 50, bold, 11);
  right(money(input.paidCents), cols.share, bold, 11);
  line(22);
}

/** The bank account, the VAT status and the self-billing note, where they apply. */
function statementFoot(w: StatementWriter, input: StatementInput) {
  const { regular, text, line } = w;
  const s = input.seller;
  if (s?.ibanHint) {
    text(`${L.iban}: IBAN ${s.ibanHint}`, 50, regular, 9);
    line();
  }
  if (s?.vatNote) {
    text(`${L.vat}: ${s.vatNote.slice(0, 120)}`, 50, regular, 9);
    line();
  }
  if (input.selfBilling) {
    text(L.selfBillingNote!, 50, regular, 8);
    line();
  }
}

/** The statement of one payout as a PDF, in English (the portal's operator copy is "en" too). */
export async function statementPdf(input: StatementInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const regular = await doc.embedFont(FONTS.regular, { subset: true });
  const bold = await doc.embedFont(FONTS.bold, { subset: true });
  const w = statementWriter(doc, regular, bold);
  statementHead(w, input);
  statementTable(w, input);
  statementFoot(w, input);
  return doc.save();
}

// ── A payout's statement (marketplace-payout-io.ts) ──

/** The statement of a released payout. */
export async function statementOf(
  sql: Sql,
  siteName: string,
  payoutId: string,
): Promise<{ number: string; bytes: Uint8Array }> {
  const [p] = await sql<
    {
      tenantId: string;
      organisation: string;
      currency: string;
      amountCents: number;
      statementNumber: string | null;
      runNumber: string;
      releasedAt: Date | null;
      timeZone: string;
    }[]
  >`
    select p.tenant_id, t.name as organisation, p.currency, p.amount_cents, p.statement_number, r.number as run_number, r.released_at, r.time_zone
    from marketplace_payouts p join marketplace_payout_runs r on r.id = p.run_id join tenants t on t.id = p.tenant_id
    where p.id = ${payoutId}`;
  if (!p || !p.statementNumber) throw new AuthError(404, "not_found", "no such statement");
  const lines = await sql<(Omit<StatementLine, "date"> & { occurredAt: Date })[]>`
    select e.occurred_at, e.kind, coalesce(c.title, l.title, m.title) as item, e.gross_cents, e.tax_cents, e.commission_cents, e.share_cents
    from marketplace_entries e left join orders o on o.id = e.order_id
      left join courses c on c.id = o.course_id left join console_live_sessions() l on l.id = o.live_session_id left join mentoring_packages m on m.id = o.mentoring_package_id
    where e.payout_id = ${payoutId} and e.kind <> 'payout' order by e.occurred_at`;
  const [seller] = await sql<
    {
      legalName: string | null;
      addressLine1: string | null;
      addressLine2: string | null;
      postalCode: string | null;
      city: string | null;
      country: string | null;
      vatNumber: string | null;
      vatNote: string | null;
      ibanHint: string | null;
    }[]
  >`
    select legal_name, address_line1, address_line2, postal_code, city, country, vat_number, vat_note, iban_hint from marketplace_sellers where tenant_id = ${p.tenantId}`;
  const m = await marketplaceSettings(sql);
  const bytes = await statementPdf({
    selfBilling: m.payouts.statements === "self_billing",
    number: p.statementNumber,
    runNumber: Number(p.runNumber),
    issuedAt: p.releasedAt ?? new Date(),
    timeZone: p.timeZone,
    platform: m.payouts.payoutAccount?.name ?? siteName,
    seller: seller ?? null,
    organisation: p.organisation,
    currency: p.currency,
    lines: lines.map(({ occurredAt, ...l }) => ({ ...l, date: occurredAt })),
    paidCents: p.amountCents,
  });
  return { number: p.statementNumber, bytes };
}
