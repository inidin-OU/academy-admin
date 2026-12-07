import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { AuthError, type Auth } from "./auth.js";
import type { Sql } from "./db.js";
import type { guard } from "./guard.js";
import {
  commissionInvoicePdf,
  issueCommissionCorrection,
  issueCommissionInvoice,
  monthDocuments,
} from "./marketplace-commission.js";

const download = (reply: FastifyReply, type: string, name: string, body: Uint8Array) =>
  reply
    .header("content-type", type)
    .header("content-disposition", `attachment; filename="${name}"`)
    .header("cache-control", "no-store")
    .send(Buffer.from(body));

type Guarded = { preHandler: ReturnType<typeof guard> };

/** The commission invoices to organisations (marketplace-commission.ts): issuing, the month's invoices, the PDFs. */
export function commissionInvoiceRoutes(
  app: FastifyInstance,
  deps: { sql: Sql; auth: Auth; site: string; read: Guarded; write: Guarded },
) {
  const { sql, auth, site, read, write } = deps;
  const InvoiceMonth = z.object({ tenantId: z.uuid(), month: z.string().regex(/^\d{4}-\d{2}$/) });
  const InvoiceNumber = InvoiceMonth.extend({ number: z.string().regex(/^COM-\d{4}-\d{5,}$/) });
  /**
   * An organisation's commission invoice of a finished month, issued once by a writer (or by the organisation's own
   * download in the portal): it takes the next number, so reading never issues it. Once the month's invoice is
   * issued, late bookings of the month get their corrective invoice here at once (the portal's run issues it within
   * six hours otherwise, its ADR 0552); without any, the month's invoice is named again.
   */
  app.post("/api/marketplace/commission-invoices/:tenantId/:month/issue", write, async (req) => {
    const { tenantId, month } = InvoiceMonth.parse(req.params);
    const issued = await issueCommissionInvoice(sql, tenantId, month);
    if (!issued)
      throw new AuthError(409, "commission_invoice_unavailable", "there is no commission invoice for this month (yet)");
    const correction = await issueCommissionCorrection(sql, tenantId, month);
    const [inv] = await sql<{ number: string; corrects: string | null }[]>`
      select i.number, c.number as corrects from marketplace_commission_invoices i
      left join marketplace_commission_invoices c on c.id = i.corrects_id where i.id = ${(correction ?? issued).id}`;
    if (!inv) throw new AuthError(409, "commission_invoice_unavailable", "the commission invoice is gone");
    await auth.audit(
      req.staff!.id,
      correction ? "commission_correction_issued" : "commission_invoice_issued",
      { tenantId, month, number: inv.number, ...(inv.corrects ? { corrects: inv.corrects } : {}) },
      req.ip,
    );
    return { number: inv.number, corrects: inv.corrects };
  });
  app.get("/api/marketplace/commission-invoices/:tenantId/:month", read, async (req, reply) => {
    const { tenantId, month } = InvoiceMonth.parse(req.params);
    const pdf = await commissionInvoicePdf(sql, site, tenantId, month);
    if (!pdf)
      throw new AuthError(409, "commission_invoice_unavailable", "there is no commission invoice for this month (yet)");
    return download(reply, "application/pdf", `${pdf.number}.pdf`, pdf.bytes);
  });
  /** The invoices of an organisation's month: its own and its corrections (the portal's ADR 0552). */
  app.get("/api/marketplace/commission-invoices/:tenantId/:month/documents", read, async (req) => {
    const { tenantId, month } = InvoiceMonth.parse(req.params);
    return { invoices: await monthDocuments(sql, tenantId, month) };
  });
  /** An issued invoice of the month by its number: the month's own or a corrective one. */
  app.get("/api/marketplace/commission-invoices/:tenantId/:month/:number", read, async (req, reply) => {
    const { tenantId, month, number } = InvoiceNumber.parse(req.params);
    const pdf = await commissionInvoicePdf(sql, site, tenantId, month, number);
    if (!pdf) throw new AuthError(404, "not_found", "no such commission invoice");
    return download(reply, "application/pdf", `${pdf.number}.pdf`, pdf.bytes);
  });
}
