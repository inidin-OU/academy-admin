/**
 * The yearly sellers' report as files (the portal's seller-report.ts): CSV and the OECD's DPI XML,
 * with tax numbers and IBANs opened from the console's copy.
 */
import { randomUUID } from "node:crypto";
import type { Sql } from "../db.js";
import { csvCell } from "../finance.js";
import type { SellerReportView, SellerRow } from "../marketplace-money.js";
import { xml } from "./common.js";
import { openSeller } from "./sellers.js";

// ── The sellers' report files (seller-report.ts) ──

async function opened(sql: Sql, consoleKey: Buffer | null, ids: string[]): Promise<Map<string, SellerRow>> {
  const out = new Map<string, SellerRow>();
  for (const id of ids) {
    const s = await openSeller(sql, consoleKey, id);
    if (s) out.set(id, s);
  }
  return out;
}

const euros = (c: number) => (c / 100).toFixed(2);

/** The report as CSV with tax numbers and IBANs opened (the platform's copy). */
export async function sellerReportCsv(sql: Sql, consoleKey: Buffer | null, view: SellerReportView): Promise<string> {
  const secrets = await opened(
    sql,
    consoleKey,
    view.sellers.map((s) => s.tenantId),
  );
  const head = [
    "year",
    "organisation",
    "legal_name",
    "country",
    "tax_number",
    "vat_number",
    "registration_number",
    "iban",
    "currency",
  ];
  for (const q of [1, 2, 3, 4])
    head.push(`q${q}_gross`, `q${q}_consideration`, `q${q}_fees`, `q${q}_tax`, `q${q}_activities`);
  const lines = [head.join(";")];
  for (const s of view.sellers) {
    const x = secrets.get(s.tenantId);
    const cells = [
      view.year,
      s.name,
      s.legalName,
      s.country,
      x?.taxNumber,
      s.vatNumber,
      s.registrationNumber,
      x?.iban,
      s.currency.toUpperCase(),
    ].map(csvCell);
    // Amounts as plain numbers (a minus sign is no formula here).
    for (const q of s.quarters)
      cells.push(
        euros(q.grossCents),
        euros(q.considerationCents),
        euros(q.feesCents),
        euros(q.taxCents),
        String(q.activities),
      );
    lines.push(cells.join(";"));
  }
  return "﻿" + lines.join("\n") + "\n";
}

const addressOf = (s: SellerRow | undefined) =>
  [s?.addressLine1, s?.addressLine2, [s?.postalCode, s?.city].filter(Boolean).join(" ")].filter(Boolean).join(", ");
/** The OECD's structure takes whole amounts. */
const whole = (c: number) => String(Math.round(c / 100));

/** The report in the structure of the OECD's XML schema for platform operators' reporting (DPI 1.0). */
export async function sellerReportXml(
  sql: Sql,
  consoleKey: Buffer | null,
  view: SellerReportView,
  platform: {
    name: string;
    address: string;
    vatNumber?: string | null;
    registrationNumber?: string | null;
    country: string;
  },
): Promise<string> {
  const secrets = await opened(
    sql,
    consoleKey,
    view.sellers.map((s) => s.tenantId),
  );
  const msg = randomUUID();
  const q = (tag: string, values: string[], cur?: string) =>
    values.map((v, i) => `<dpi:${tag}Q${i + 1}${cur ? ` currCode="${cur}"` : ""}>${v}</dpi:${tag}Q${i + 1}>`).join("");
  const sellers = view.sellers
    .map((s) => {
      const x = secrets.get(s.tenantId);
      const cur = s.currency.toUpperCase();
      const country = s.country ?? "XX";
      return `    <dpi:ReportableSeller>
      <dpi:Identity><dpi:EntitySeller><dpi:Standard>
        <dpi:EntSellerID>
          <dpi:ResCountryCode>${xml(country)}</dpi:ResCountryCode>
          <dpi:TIN issuedBy="${xml(country)}"${x?.taxNumber ? "" : ' unknown="true"'}>${xml(x?.taxNumber ?? "NOTIN")}</dpi:TIN>
          ${s.registrationNumber ? `<dpi:IN issuedBy="${xml(country)}" INType="BRN">${xml(s.registrationNumber)}</dpi:IN>` : ""}
          ${s.vatNumber ? `<dpi:VAT>${xml(s.vatNumber)}</dpi:VAT>` : ""}
          <dpi:Name>${xml(s.legalName ?? s.name)}</dpi:Name>
          <dpi:Address><dpi:CountryCode>${xml(country)}</dpi:CountryCode><dpi:AddressFree>${xml(addressOf(x))}</dpi:AddressFree></dpi:Address>
        </dpi:EntSellerID>
        ${x?.iban ? `<dpi:FinancialIdentifier><dpi:Identifier AccountNumberType="IBAN">${xml(x.iban)}</dpi:Identifier></dpi:FinancialIdentifier>` : ""}
      </dpi:Standard></dpi:EntitySeller></dpi:Identity>
      <dpi:RelevantActivities><dpi:PersonalServices>
        <dpi:Consideration>${q(
          "Cons",
          s.quarters.map((x) => whole(x.considerationCents)),
          cur,
        )}</dpi:Consideration>
        <dpi:NumberOfActivities>${q(
          "Numb",
          s.quarters.map((x) => String(x.activities)),
        )}</dpi:NumberOfActivities>
        <dpi:Fees>${q(
          "Fees",
          s.quarters.map((x) => whole(x.feesCents)),
          cur,
        )}</dpi:Fees>
        <dpi:Taxes>${q(
          "Tax",
          s.quarters.map((x) => whole(x.taxCents)),
          cur,
        )}</dpi:Taxes>
      </dpi:PersonalServices></dpi:RelevantActivities>
      <dpi:DocSpec><dpi:DocTypeIndic>OECD1</dpi:DocTypeIndic><dpi:DocRefId>${msg}-${s.tenantId}</dpi:DocRefId></dpi:DocSpec>
    </dpi:ReportableSeller>`;
    })
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<dpi:DPI_OECD version="1.0" xmlns:dpi="urn:oecd:ties:dpi:v1">
  <dpi:MessageSpec>
    <dpi:TransmittingCountry>${xml(platform.country)}</dpi:TransmittingCountry>
    <dpi:ReceivingCountry>${xml(platform.country)}</dpi:ReceivingCountry>
    <dpi:MessageType>DPI</dpi:MessageType>
    <dpi:MessageRefId>${msg}</dpi:MessageRefId>
    <dpi:MessageTypeIndic>DPI401</dpi:MessageTypeIndic>
    <dpi:ReportingPeriod>${view.year}-12-31</dpi:ReportingPeriod>
    <dpi:Timestamp>${new Date().toISOString().slice(0, 19)}</dpi:Timestamp>
  </dpi:MessageSpec>
  <dpi:DPIBody>
    <dpi:PlatformOperator>
      <dpi:ResCountryCode>${xml(platform.country)}</dpi:ResCountryCode>
      <dpi:TIN issuedBy="${xml(platform.country)}">${xml(platform.registrationNumber ?? platform.vatNumber ?? "NOTIN")}</dpi:TIN>
      ${platform.vatNumber ? `<dpi:VAT>${xml(platform.vatNumber)}</dpi:VAT>` : ""}
      <dpi:Name>${xml(platform.name)}</dpi:Name>
      <dpi:Address><dpi:CountryCode>${xml(platform.country)}</dpi:CountryCode><dpi:AddressFree>${xml(platform.address.replace(/\n/g, ", "))}</dpi:AddressFree></dpi:Address>
      <dpi:DocSpec><dpi:DocTypeIndic>OECD1</dpi:DocTypeIndic><dpi:DocRefId>${msg}-platform</dpi:DocRefId></dpi:DocSpec>
    </dpi:PlatformOperator>
${sellers}
  </dpi:DPIBody>
</dpi:DPI_OECD>
`;
}
