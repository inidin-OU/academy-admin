/*
 * Sending the Stripe invoice for an add-on request (addon-invoices.ts registers the route): the lines kept
 * before the first call, the organisation's customer, the draft and its lines, then finalize, send and the
 * portal's order fulfilled in one transaction, each step with an idempotency key of the order's. A send
 * that broke off goes on where it stopped.
 */
import type { FastifyRequest } from "fastify";
import { type Auth, AuthError } from "./auth.js";
import type { Sql } from "./db.js";
import { orgAudit } from "./org-audit.js";
import { PaymentError, stripeCall, type StripeAccess } from "./payment-providers.js";

/** One line of an add-on invoice: what, how many, and the net price per unit in cents. */
export type Line = {
  description: string;
  quantity: number;
  unitCents: number;
};

/** An add-on invoice as the console keeps it (admin.addon_invoices). */
export interface InvoiceRow {
  orderId: string;
  tenantId: string | null;
  lines: Line[];
  amountCents: number;
  currency: string;
  customerId: string | null;
  invoiceId: string | null;
  number: string | null;
  hostedUrl: string | null;
  stripeStatus: string | null;
  live: boolean;
  state: "sending" | "sent";
  sentBy: string | null;
  createdAt: Date;
  sentAt: Date | null;
  checkedAt: Date | null;
}

/** What sending an invoice uses of the add-on invoices' routes: the databases, the log and their helpers. */
export interface SendContext {
  sql: Sql;
  admin: Sql;
  auth: Auth;
  keepsOrders: () => Promise<boolean>;
  stripe: () => Promise<{ s: StripeAccess; automaticTax: boolean; live: boolean }>;
  view: (r: InvoiceRow, names: Map<string, string>) => unknown;
}

/** The portal's add-on order an invoice is sent for. */
interface AddonOrder {
  id: string;
  tenantId: string | null;
  tenantName: string | null;
  addon: string;
  quantity: number;
  status: string;
  currency: string;
  kind: string;
  customerId: string | null;
  createdBy: string | null;
}

/** An order still waiting for its invoice: one with its organisation. */
type RequestedOrder = AddonOrder & { tenantId: string };

const DUE_DAYS = 14;

/**
 * The lines a draft invoice has already: by the line's number in its metadata, or (an item made
 * before the number was given) by description, quantity and price.
 */
async function linesOn(s: StripeAccess, invoiceId: string, lines: Line[]): Promise<Set<number>> {
  const list = await stripeCall(s, "GET", `invoiceitems?invoice=${encodeURIComponent(invoiceId)}&limit=100`);
  const items = (Array.isArray(list.data) ? list.data : []) as Record<string, unknown>[];
  const have = new Set<number>();
  for (const it of items) {
    const n = Number((it.metadata as Record<string, unknown> | undefined)?.academy_addon_line);
    if (Number.isInteger(n) && n >= 0 && n < lines.length) {
      have.add(n);
      continue;
    }
    const unit = (it.price as Record<string, unknown> | undefined)?.unit_amount ?? it.unit_amount;
    const i = lines.findIndex(
      (l, k) =>
        !have.has(k) &&
        l.description === it.description &&
        l.quantity === Number(it.quantity) &&
        l.unitCents === Number(unit),
    );
    if (i >= 0) have.add(i);
  }
  return have;
}
const total = (lines: Line[]) => lines.reduce((n, l) => n + l.quantity * l.unitCents, 0);
const same = (a: Line[], b: Line[]) =>
  JSON.stringify(a.map((l) => [l.description, l.quantity, l.unitCents])) ===
  JSON.stringify(b.map((l) => [l.description, l.quantity, l.unitCents]));

/** The request and what was kept of its invoice; refuses one sent already or no longer waiting. */
async function openRequest(c: SendContext, id: string): Promise<{ o: RequestedOrder; row: InvoiceRow | undefined }> {
  const { sql, admin } = c;
  if (!(await c.keepsOrders()))
    throw new AuthError(409, "portal_outdated", "the portal doesn't keep add-on orders yet (its migration 0443)");
  const [o] = await sql<AddonOrder[]>`
      select o.id, o.tenant_id, t.name as tenant_name, o.addon, o.quantity, o.status, o.currency, a.kind, o.customer_id, o.created_by
      from organisation_addon_orders o join organisation_addons a on a.key = o.addon left join tenants t on t.id = o.tenant_id where o.id = ${id}`;
  if (!o) throw new AuthError(404, "not_found", "no such add-on order");
  const [row] = await admin<InvoiceRow[]>`select * from admin.addon_invoices where order_id = ${id}`;
  if (row?.state === "sent") throw new AuthError(409, "invoice_already_sent", "this request has its invoice already");
  if (o.kind !== "on_request" || o.status !== "requested" || !o.tenantId)
    throw new AuthError(409, "addon_not_requested", "only an add-on asked for and still waiting gets an invoice here");
  return { o: o as RequestedOrder, row };
}

/** The lines kept before the first call; once Stripe has the invoice its lines are fixed. */
async function keptLines(
  c: SendContext,
  req: FastifyRequest,
  k: { id: string; o: RequestedOrder; lines: Line[]; live: boolean },
  kept: InvoiceRow | undefined,
): Promise<InvoiceRow> {
  const { admin } = c;
  const { id, o, lines, live } = k;
  let row = kept;
  if (!row) {
    [row] = await admin<
      InvoiceRow[]
    >`insert into admin.addon_invoices (order_id, tenant_id, lines, amount_cents, currency, live, sent_by)
        values (${id}, ${o.tenantId}, ${admin.json(lines)}, ${total(lines)}, ${o.currency}, ${live}, ${req.staff!.id})
        on conflict (order_id) do update set order_id = excluded.order_id returning *`;
  }
  if (!same(row!.lines, lines)) {
    if (row!.invoiceId)
      throw new AuthError(
        409,
        "invoice_lines_fixed",
        "Stripe has this invoice with other lines already; send those lines again",
      );
    [row] = await admin<
      InvoiceRow[]
    >`update admin.addon_invoices set lines = ${admin.json(lines)}, amount_cents = ${total(lines)} where order_id = ${id} returning *`;
  }
  return row!;
}

/** One send's state: the platform's Stripe, the request, its kept invoice, idempotency keys and metadata. */
interface SendStep {
  c: SendContext;
  s: StripeAccess;
  automaticTax: boolean;
  id: string;
  o: RequestedOrder;
  r: InvoiceRow;
  key: (step: string) => string;
  meta: { "metadata[academy_addon_order]": string; "metadata[tenant_id]": string };
}

/** The organisation's Stripe customer: kept, from its plan or an earlier add-on, else a new one. */
async function customerFor(p: SendStep): Promise<string> {
  const { c, s, o, r, key, meta } = p;
  const { sql } = c;
  // The organisation's Stripe customer from its plan or an earlier add-on, so its invoices stay together;
  // else a new one.
  let customer = r.customerId ?? o.customerId;
  if (!customer) {
    const [known] = await sql<{ customerId: string }[]>`
          select customer_id from (select customer_id, created_at from organisation_subscriptions where tenant_id = ${o.tenantId} and customer_id is not null
            union all select customer_id, created_at from organisation_addon_orders where tenant_id = ${o.tenantId} and customer_id is not null) c
          order by created_at desc limit 1`;
    customer = known?.customerId ?? null;
  }
  if (!customer) {
    // Who asked, else the organisation's owner.
    const [asker] = o.createdBy
      ? await sql<{ email: string }[]>`select email from users where id = ${o.createdBy} and erased_at is null`
      : [];
    const [owner] = asker
      ? []
      : await sql<
          { email: string }[]
        >`select email from users where tenant_id = ${o.tenantId} and 'global_admin' = any(roles) and erased_at is null order by created_at limit 1`;
    const to = asker ?? owner;
    if (!to) throw new AuthError(409, "no_billing_email", "the organisation has nobody to send the invoice to");
    const made = await stripeCall(
      s,
      "POST",
      "customers",
      { name: o.tenantName ?? undefined, email: to.email, ...meta },
      key("customer"),
    );
    customer = String(made.id);
  }
  return customer;
}

/** The Stripe invoice's id: kept, else a new draft (net, 14 days to pay), kept at once. */
async function invoiceFor(p: SendStep, customer: string): Promise<string> {
  const { c, s, automaticTax, id, r, key, meta } = p;
  const { admin } = c;
  let invoiceId = r.invoiceId;
  if (!invoiceId) {
    const made = await stripeCall(
      s,
      "POST",
      "invoices",
      {
        customer,
        collection_method: "send_invoice",
        days_until_due: DUE_DAYS,
        currency: r.currency,
        auto_advance: false,
        pending_invoice_items_behavior: "exclude",
        ...(automaticTax ? { "automatic_tax[enabled]": true } : {}),
        ...meta,
      },
      key("invoice"),
    );
    invoiceId = String(made.id);
    await admin`update admin.addon_invoices set invoice_id = ${invoiceId} where order_id = ${id}`;
  }
  return invoiceId;
}

/** Adds the lines a draft lacks: all of a new one, those not there yet of one taken up again. */
async function addLines(p: SendStep, customer: string, invoiceId: string) {
  const { s, automaticTax, r, key, meta } = p;
  const have = r.invoiceId ? await linesOn(s, invoiceId, r.lines) : new Set<number>();
  for (const [i, l] of r.lines.entries()) {
    if (have.has(i)) continue;
    await stripeCall(
      s,
      "POST",
      "invoiceitems",
      {
        customer,
        invoice: invoiceId,
        currency: r.currency,
        description: l.description,
        quantity: l.quantity,
        unit_amount: l.unitCents,
        // Net prices: the tax comes on top.
        ...(automaticTax ? { tax_behavior: "exclusive" } : {}),
        ...meta,
        "metadata[academy_addon_line]": i,
      },
      key(`line-${i}`),
    );
  }
}

/** Finalizes and sends the invoice and fulfils the portal's order, with the order row locked throughout. */
async function finishInvoice(
  p: SendStep,
  w: { customer: string; invoiceId: string; before: Record<string, unknown>; status: string },
): Promise<{ invoice: Record<string, unknown>; fulfilled: boolean }> {
  const { c, s, id, r, key } = p;
  const { sql } = c;
  const { invoiceId, before, status } = w;
  /*
   * From here to the fulfilled order, the portal's order row stays locked: a
   * withdrawal or any other change in the portal waits for it and then finds the order fulfilled;
   * one that came first is seen here, and nothing goes out (a draft stays a draft, a finalized
   * invoice isn't sent). Holding the lock from finalize to the fulfilled order means no change
   * can slip in between and let the invoice out anyway.
   */
  const paidCustomer = w.customer;
  return (await sql.begin(async (tx) => {
    const [still] =
      await tx`select 1 from organisation_addon_orders where id = ${id} and status = 'requested' for update`;
    if (!still && status !== "paid") {
      throw new AuthError(
        409,
        "addon_not_requested",
        status === "draft"
          ? "the request was withdrawn or changed meanwhile: Stripe's invoice stays a draft"
          : "the request was withdrawn or changed meanwhile: Stripe's invoice is finalized but not sent; void it in Stripe",
      );
    }
    let final: Record<string, unknown> = before;
    if (status === "draft")
      final = await stripeCall(s, "POST", `invoices/${encodeURIComponent(invoiceId)}/finalize`, {}, key("finalize"));
    const sent =
      status === "paid"
        ? before
        : await stripeCall(s, "POST", `invoices/${encodeURIComponent(invoiceId)}/send`, {}, key("send"));
    // The portal's order is done; its amount is what was invoiced, net.
    const done =
      await tx`update organisation_addon_orders set status = 'fulfilled', amount_cents = ${r.amountCents}, customer_id = coalesce(customer_id, ${paidCustomer}), synced_at = now()
          where id = ${id} and status = 'requested' returning id`;
    return { invoice: { ...final, ...sent }, fulfilled: done.length > 0 };
  })) as { invoice: Record<string, unknown>; fulfilled: boolean };
}

/** Every call to Stripe for one send, in order: customer, draft, lines, then finalize and send. */
async function toStripe(p: SendStep): Promise<{ invoice: Record<string, unknown>; fulfilled: boolean }> {
  const { c, s, id, r } = p;
  const { admin } = c;
  const customer = await customerFor(p);
  if (customer !== r.customerId)
    await admin`update admin.addon_invoices set customer_id = ${customer} where order_id = ${id}`;
  const invoiceId = await invoiceFor(p, customer);
  // Taken up again: where Stripe's invoice stands now.
  const before = r.invoiceId
    ? await stripeCall(s, "GET", `invoices/${encodeURIComponent(invoiceId)}`)
    : { status: "draft" };
  const status = typeof before.status === "string" ? before.status : "draft";
  if (status === "void" || status === "uncollectible") {
    throw new AuthError(
      409,
      "invoice_voided",
      `Stripe's invoice for this request is ${status}: look at it in Stripe before anything is sent again`,
    );
  }
  if (status === "draft") await addLines(p, customer, invoiceId);
  return finishInvoice(p, { customer, invoiceId, before, status });
}

/** Keeps the sent invoice, says so in both logs (and in the console's when the order was not fulfilled). */
async function recordSent(
  p: SendStep,
  req: FastifyRequest,
  sent: { invoice: Record<string, unknown>; fulfilled: boolean },
) {
  const { c, id, o } = p;
  const { sql, admin, auth, view } = c;
  const { invoice, fulfilled } = sent;
  const number = typeof invoice.number === "string" ? invoice.number : null;
  const hosted =
    typeof invoice.hosted_invoice_url === "string" && invoice.hosted_invoice_url.startsWith("https://")
      ? invoice.hosted_invoice_url
      : null;
  const [done] = await admin<
    InvoiceRow[]
  >`update admin.addon_invoices set state = 'sent', number = ${number}, hosted_url = ${hosted},
      stripe_status = ${typeof invoice.status === "string" ? invoice.status : null}, sent_by = ${req.staff!.id}, sent_at = now(), checked_at = now()
      where order_id = ${id} returning *`;
  // Paid already, and the portal changed the order since (a send taken up again): the money is in, so it is
  // said in the log.
  if (!fulfilled)
    await auth.audit(
      req.staff!.id,
      "addon_order_not_fulfilled",
      { order: id, tenantId: o.tenantId, invoice: done!.invoiceId },
      req.ip,
    );
  const detail = {
    order: id,
    tenantId: o.tenantId,
    addon: o.addon,
    invoice: done!.invoiceId,
    number,
    amountCents: done!.amountCents,
    currency: done!.currency,
    lines: done!.lines.length,
  };
  await orgAudit(sql, { tenantId: o.tenantId, staff: req.staff! }, "addon_invoice_sent", `addon_order:${id}`, {
    invoice: done!.invoiceId,
    number,
    amountCents: done!.amountCents,
  });
  await auth.audit(req.staff!.id, "addon_invoice_sent", detail, req.ip);
  return { invoice: view(done!, new Map([[o.tenantId, o.tenantName ?? ""]])) };
}

/** Sends the invoice for a request: the lines entered, net, from the platform's Stripe. */
export async function sendAddonInvoice(c: SendContext, req: FastifyRequest, id: string, lines: Line[]) {
  const { auth } = c;
  const { o, row } = await openRequest(c, id);
  const { s, automaticTax, live } = await c.stripe();
  const r = await keptLines(c, req, { id, o, lines, live }, row);
  const key = (step: string) => `academy-addon-${id}-${step}`;
  const meta = { "metadata[academy_addon_order]": id, "metadata[tenant_id]": o.tenantId };
  const p: SendStep = { c, s, automaticTax, id, o, r, key, meta };
  let sent: { invoice: Record<string, unknown>; fulfilled: boolean };
  try {
    sent = await toStripe(p);
  } catch (err) {
    if (!(err instanceof PaymentError)) throw err;
    req.log.error({ err: err.message, order: id }, "add-on invoice failed");
    await auth.audit(
      req.staff!.id,
      "addon_invoice_failed",
      { order: id, tenantId: o.tenantId, message: err.message },
      req.ip,
    );
    throw new AuthError(502, "stripe_failed", err.message);
  }
  return recordSent(p, req, sent);
}
