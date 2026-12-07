/*
 * Invoices for add-ons an organisation asked for (the portal's ADR 0413: consulting and subject
 * review by the hour, Enterprise onboarding; kind on_request, status 'requested'). The platform's
 * team enters the lines, and the console sends a Stripe invoice from the platform's account with the
 * key the portal keeps sealed in platform_stripe (sealed with the console's own key, CONSOLE_KMS_KEY;
 * finance.ts openStripe): net prices, 14 days to pay, Stripe Tax as the account says, metadata
 * academy_addon_order on the invoice and its lines, so the portal's ledger books it as an organisation's
 * add-on once paid.
 * What was sent is the console's own (admin.addon_invoices); the portal's order only becomes
 * 'fulfilled'. Every call to Stripe has an idempotency key of the order's, and each step is kept, so
 * a send that broke off goes on where it stopped instead of making anything twice: Stripe keeps a key
 * only 24 hours, so a send taken up again reads where Stripe's invoice stands (a draft gets only the
 * lines it lacks, a finalized one is only sent). Sending is in addon-invoices-send.ts.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { type InvoiceRow, sendAddonInvoice } from "./addon-invoices-send.js";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { openStripe, platformStripeRow } from "./finance.js";
import { guard } from "./guard.js";
import { PaymentError, stripeCall, type StripeAccess } from "./payment-providers.js";

/** Stripe's largest amount, in cents. */
const MAX_CENTS = 99_999_999;

/** One line of an add-on invoice as entered: what, how many, and the net price per unit. */
export const InvoiceLine = z.object({
  description: z.string().trim().min(2).max(500),
  /** Hours or pieces; whole numbers, as Stripe counts them. */
  quantity: z.int().min(1).max(1000),
  /** Net per unit, in cents: at most what Stripe takes for an amount (8 digits). */
  unitCents: z.int().min(1).max(MAX_CENTS),
});
/** The invoice's net total fits Stripe's amounts and the console's own column. */
export const SendAddonInvoice = z
  .object({ lines: z.array(InvoiceLine).min(1).max(20) })
  .refine((b) => b.lines.reduce((n, l) => n + l.quantity * l.unitCents, 0) <= MAX_CENTS, {
    message: "the invoice's total is at most 999,999.99",
    path: ["lines"],
  });
const Id = z.object({ id: z.uuid() });
const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;

/** What the add-on invoices' routes share, built once per registration: databases, log, options and helpers. */
function addonInvoiceContext(db: Db, config: Config) {
  const sql = db.core,
    admin = db.admin;
  const auth = new Auth(db.admin, config);
  const read = { preHandler: guard("addonInvoices", "read") };
  const write = { preHandler: guard("addonInvoices", "write") };

  /** Whether the portal keeps add-on orders yet (its migration 0443). */
  const keepsOrders = async () => {
    const [r] = await sql<
      { ok: boolean }[]
    >`select to_regclass('public.organisation_addon_orders') is not null and to_regclass('public.organisation_addons') is not null as ok`;
    return !!r?.ok;
  };

  /** The platform's Stripe, opened; refuses where it isn't connected or the key can't be opened here. */
  async function stripe(): Promise<{ s: StripeAccess; automaticTax: boolean; live: boolean }> {
    const row = await platformStripeRow(sql);
    if (!row) throw new AuthError(409, "stripe_not_configured", "the platform has no Stripe account");
    if (!config.consoleKey)
      throw new AuthError(
        409,
        "no_console_key",
        "the console has no CONSOLE_KMS_KEY to open the platform's Stripe key",
      );
    const s = openStripe(config, row);
    if (!s)
      throw new AuthError(
        409,
        "sealed_elsewhere",
        "the stored key isn't sealed with the console's key (the portal's console-keys rekey moves it)",
      );
    return { s, automaticTax: row.automaticTax, live: row.livemode };
  }

  const view = (r: InvoiceRow, names: Map<string, string>) => ({
    orderId: r.orderId,
    organisation: r.tenantId ? { id: r.tenantId, name: names.get(r.tenantId) ?? "" } : null,
    lines: r.lines,
    amountCents: r.amountCents,
    currency: r.currency,
    invoiceId: r.invoiceId,
    number: r.number,
    hostedUrl: r.hostedUrl,
    stripeStatus: r.stripeStatus,
    live: r.live,
    state: r.state,
    sentAt: iso(r.sentAt),
    checkedAt: iso(r.checkedAt),
    createdAt: r.createdAt.toISOString(),
  });
  const tenantNames = async (ids: (string | null)[]) => {
    const list = [...new Set(ids.filter((x): x is string => !!x))];
    return new Map(
      (list.length
        ? await sql<{ id: string; name: string }[]>`select id, name from tenants where id = any(${list}::uuid[])`
        : []
      ).map((t) => [t.id, t.name]),
    );
  };
  return { sql, admin, auth, read, write, keepsOrders, stripe, view, tenantNames };
}

/** The add-on invoices' shared context. */
type AddonInvoiceContext = ReturnType<typeof addonInvoiceContext>;

/** Registers the requests waiting for their invoice and the invoices sent. */
function registerRequests(app: FastifyInstance, c: AddonInvoiceContext) {
  const { sql, admin, read, keepsOrders, view, tenantNames } = c;

  /** Requests waiting for their invoice, and the invoices sent (the last 100). */
  app.get("/api/finance/addon-requests", read, async () => {
    if (!(await keepsOrders())) return { available: false, requests: [], invoices: [] };
    const requests = await sql<
      {
        id: string;
        tenantId: string | null;
        tenantName: string | null;
        addon: string;
        quantity: number;
        currency: string;
        message: string;
        ticketId: string | null;
        ticketNumber: string | null;
        createdAt: Date;
        onceCents: number | null;
        requestedBy: string | null;
      }[]
    >`
      select o.id, o.tenant_id, t.name as tenant_name, o.addon, o.quantity, o.currency, o.message, o.ticket_id, st.number::text as ticket_number, o.created_at,
        a.once_cents, u.name as requested_by
      from organisation_addon_orders o join organisation_addons a on a.key = o.addon left join tenants t on t.id = o.tenant_id
        left join support_tickets st on st.id = o.ticket_id left join users u on u.id = o.created_by
      where o.status = 'requested' and a.kind = 'on_request' order by o.created_at`;
    const drafts = new Map(
      (requests.length
        ? await admin<
            InvoiceRow[]
          >`select * from admin.addon_invoices where order_id = any(${requests.map((r) => r.id)}::uuid[])`
        : []
      ).map((r) => [r.orderId, r]),
    );
    const sent = await admin<
      InvoiceRow[]
    >`select * from admin.addon_invoices where state = 'sent' order by sent_at desc limit 100`;
    const names = await tenantNames(sent.map((r) => r.tenantId));
    return {
      available: true,
      requests: requests.map((r) => ({
        id: r.id,
        organisation: r.tenantId ? { id: r.tenantId, name: r.tenantName ?? "" } : null,
        addon: r.addon,
        quantity: r.quantity,
        currency: r.currency,
        message: r.message,
        ticket: r.ticketId ? { id: r.ticketId, number: r.ticketNumber } : null,
        requestedBy: r.requestedBy,
        createdAt: r.createdAt.toISOString(),
        // The catalogue's price once (per hour for the hourly ones), as the lines' default.
        unitCents: r.onceCents,
        // A send that broke off: its lines, and whether Stripe has its invoice already (then they are fixed).
        started: drafts.has(r.id)
          ? { lines: drafts.get(r.id)!.lines, invoiceMade: !!drafts.get(r.id)!.invoiceId }
          : null,
      })),
      invoices: sent.map((r) => view(r, names)),
    };
  });
}

/** Registers sending a request's invoice. */
function registerSend(app: FastifyInstance, c: AddonInvoiceContext) {
  const { write } = c;

  /** Sends the invoice for a request: the lines entered, net, from the platform's Stripe. */
  app.post<{ Params: { id: string } }>("/api/finance/addon-requests/:id/invoice", write, async (req) => {
    const { id } = Id.parse(req.params);
    const { lines } = SendAddonInvoice.parse(req.body);
    return sendAddonInvoice(c, req, id, lines);
  });
}

/** Registers reading a sent invoice's status from Stripe. */
function registerCheck(app: FastifyInstance, c: AddonInvoiceContext) {
  const { admin, read, stripe, view, tenantNames } = c;

  /** A sent invoice's status, read from Stripe now (paid, open, void …). */
  app.get<{ Params: { id: string } }>("/api/finance/addon-invoices/:id", read, async (req) => {
    const { id } = Id.parse(req.params);
    const [r] = await admin<
      InvoiceRow[]
    >`select * from admin.addon_invoices where order_id = ${id} and invoice_id is not null`;
    if (!r) throw new AuthError(404, "not_found", "no such add-on invoice");
    const { s } = await stripe();
    let inv: Record<string, unknown>;
    try {
      inv = await stripeCall(s, "GET", `invoices/${encodeURIComponent(r.invoiceId!)}`);
    } catch (err) {
      if (!(err instanceof PaymentError)) throw err;
      throw new AuthError(502, "stripe_failed", err.message);
    }
    if ((inv.metadata as Record<string, unknown> | undefined)?.academy_addon_order !== id)
      throw new AuthError(502, "stripe_failed", "Stripe's invoice isn't this order's");
    const hosted =
      typeof inv.hosted_invoice_url === "string" && inv.hosted_invoice_url.startsWith("https://")
        ? inv.hosted_invoice_url
        : r.hostedUrl;
    const [now] = await admin<
      InvoiceRow[]
    >`update admin.addon_invoices set stripe_status = ${typeof inv.status === "string" ? inv.status : null},
      number = coalesce(${typeof inv.number === "string" ? inv.number : null}, number), hosted_url = ${hosted}, checked_at = now() where order_id = ${id} returning *`;
    return {
      invoice: view(now!, await tenantNames([now!.tenantId])),
      amountDueCents: typeof inv.amount_due === "number" ? inv.amount_due : null,
      amountPaidCents: typeof inv.amount_paid === "number" ? inv.amount_paid : null,
      taxCents: typeof inv.tax === "number" ? inv.tax : null,
      dueDate: typeof inv.due_date === "number" ? new Date(inv.due_date * 1000).toISOString() : null,
    };
  });
}

/** Registers the add-on invoices' routes: the requests, sending an invoice and reading its status. */
export function addonInvoiceRoutes(app: FastifyInstance, db: Db, config: Config) {
  const c = addonInvoiceContext(db, config);
  registerRequests(app, c);
  registerSend(app, c);
  registerCheck(app, c);
}
