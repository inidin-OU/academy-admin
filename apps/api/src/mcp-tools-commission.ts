import { z } from "zod";
import { confirm, id, type ToolSpec } from "./mcp-tool-kit.js";

const month = (what: string) =>
  z
    .string()
    .regex(/^\d{4}-\d{2}$/)
    .describe(what);

/**
 * The platform's commission invoices to organisations selling as agency (the portal's ADR 0205): a month's own,
 * issued once, and corrective invoices for sales reported after it (the portal's ADR 0552).
 */
export const COMMISSION_TOOLS: readonly ToolSpec[] = [
  {
    name: "organisation_commission_invoice",
    title: "An organisation's commission invoice",
    method: "GET",
    path: "/api/marketplace/commission-invoices/{tenantId}/{month}",
    input: z.object({
      tenantId: id("Organisation"),
      month: month("YYYY-MM, a finished month"),
    }),
    description:
      "The platform's commission invoice to an organisation for its sales as agency in a finished month, as PDF, once it is issued (issue_organisation_commission_invoice).",
  },
  {
    name: "organisation_commission_invoices_of_month",
    title: "An organisation's commission invoices of a month",
    method: "GET",
    path: "/api/marketplace/commission-invoices/{tenantId}/{month}/documents",
    input: z.object({
      tenantId: id("Organisation"),
      month: month("YYYY-MM"),
    }),
    description:
      "The commission invoices issued to an organisation for a month: the month's own and its corrective invoices for sales reported late (number, the invoice a correction corrects, amount, tax, date).",
  },
  {
    name: "organisation_commission_invoice_by_number",
    title: "An organisation's commission invoice by its number",
    method: "GET",
    path: "/api/marketplace/commission-invoices/{tenantId}/{month}/{number}",
    input: z.object({
      tenantId: id("Organisation"),
      month: month("YYYY-MM"),
      number: z.string().describe("The invoice's number, e.g. COM-2027-00012: the month's own or a corrective one"),
    }),
    description: "An issued commission invoice of the month as PDF, by its number. Never issues one.",
  },
  {
    name: "issue_organisation_commission_invoice",
    title: "Issue an organisation's commission invoice",
    method: "POST",
    path: "/api/marketplace/commission-invoices/{tenantId}/{month}/issue",
    input: z.object({
      tenantId: id("Organisation"),
      month: month("YYYY-MM, a finished month"),
      confirm,
    }),
    dangerous: true,
    description:
      "Issue the platform's commission invoice of a finished month to an organisation, once: it takes the next invoice number. Once it is issued, issuing again issues a corrective invoice for sales of the month reported late (if there are any, else the same number). Ask first.",
  },
];
