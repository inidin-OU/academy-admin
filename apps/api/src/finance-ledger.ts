import type { Sql } from "./db.js";
import { providerId, stripeList, type StripeAccess } from "./payment-providers.js";
import { localDay } from "./time/calendar.js";
import { periodStartSql } from "./time/sql.js";
import { COMPANY_TIME_ZONE } from "./time/zones.js";

/**
 * The finance views' months and days are the company's (the portal's ADR 0535, stage 3): they are reconciled with its
 * documents, which count in UTC.
 */
export const companyMonthSql = (sql: Sql) => periodStartSql(sql, "month", COMPANY_TIME_ZONE);
export const companyLastMonthSql = (sql: Sql) =>
  sql`(date_trunc('month', now(), ${COMPANY_TIME_ZONE}) - interval '1 month')`;
export const companyDayOf = (at: Date): string => localDay(COMPANY_TIME_ZONE, at);

/*
 * The platform's payments ledger (the portal's finance/ledger.ts, its ADR 0152): one row per
 * payment in the platform's own Stripe account, keyed by its Stripe object. The portal writes it
 * from its webhook; the console only reads the past payments from Stripe once on request
 * ("backfill"). How a row is made (subscriptionOwner, fromInvoice, fromSession, save) is the
 * portal's code line for line; it differs only where the console reads the portal's course orders
 * and live sessions through console_course_orders() and console_live_sessions(), in the owner
 * lookups of fromInvoice and fromSession standing in functions of their own (invoiceOwner,
 * sessionOwner; the size limit), and in the backfill itself, which lists from Stripe what the portal gets as webhook events. The golden
 * fixture test/fixtures/ledger-golden.json says which row each Stripe object makes (ADR 0024):
 * change a row's making in the portal first, then here and in the fixture.
 */

type Obj = Record<string, any>;
type Kind =
  | "premium"
  | "organisation_plan"
  | "organisation_addon"
  | "course_order"
  | "course_feature"
  | "organisation_sale"
  | "other";
type Status = "paid" | "failed" | "refunded" | "void";
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const text = (v: unknown) => (typeof v === "string" && v ? v : null);
const at = (seconds: unknown) => (typeof seconds === "number" ? new Date(seconds * 1000) : new Date());

interface Entry {
  stripeId: string;
  paymentIntent: string | null;
  kind: Kind;
  accountId: string | null;
  tenantId: string | null;
  email: string | null;
  name: string | null;
  description: string;
  amountCents: number;
  taxCents: number;
  currency: string;
  status: Status;
  invoiceUrl: string | null;
  invoicePdf: string | null;
  live: boolean;
  occurredAt: Date;
  /** A marketplace sale (the portal's ADR 0205): its model, the platform's commission and the organisation's share. */
  saleModel?: string | null;
  commissionCents?: number | null;
  shareCents?: number | null;
}

async function save(sql: Sql, e: Entry): Promise<void> {
  await sql`
    insert into platform_payments (stripe_id, payment_intent, kind, account_id, tenant_id, customer_email, customer_name, description,
      amount_cents, tax_cents, currency, status, invoice_url, invoice_pdf, live, occurred_at, sale_model, commission_cents, share_cents)
    values (${e.stripeId}, ${e.paymentIntent}, ${e.kind}, ${e.accountId}, ${e.tenantId}, ${e.email}, ${e.name}, ${e.description},
      ${e.amountCents}, ${e.taxCents}, ${e.currency}, ${e.status}, ${e.invoiceUrl}, ${e.invoicePdf}, ${e.live}, ${e.occurredAt},
      ${e.saleModel ?? null}, ${e.commissionCents ?? null}, ${e.shareCents ?? null})
    on conflict (stripe_id) do update set
      -- What it paid for may only be known later (an invoice before its Checkout was stored).
      kind = case when platform_payments.kind = 'other' then excluded.kind else platform_payments.kind end,
      payment_intent = coalesce(excluded.payment_intent, platform_payments.payment_intent),
      account_id = coalesce(excluded.account_id, platform_payments.account_id),
      tenant_id = coalesce(excluded.tenant_id, platform_payments.tenant_id),
      customer_email = coalesce(excluded.customer_email, platform_payments.customer_email),
      customer_name = coalesce(excluded.customer_name, platform_payments.customer_name),
      amount_cents = excluded.amount_cents, tax_cents = excluded.tax_cents,
      invoice_url = coalesce(excluded.invoice_url, platform_payments.invoice_url),
      invoice_pdf = coalesce(excluded.invoice_pdf, platform_payments.invoice_pdf),
      sale_model = coalesce(excluded.sale_model, platform_payments.sale_model),
      commission_cents = coalesce(excluded.commission_cents, platform_payments.commission_cents),
      share_cents = coalesce(excluded.share_cents, platform_payments.share_cents),
      -- A refund stays a refund; anything else follows the newest event.
      status = case when platform_payments.status = 'refunded' then 'refunded' else excluded.status end,
      occurred_at = excluded.occurred_at, updated_at = now()
  `;
}

/** Whose subscription an invoice is: a learner's Premium or an organisation's plan. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whose subscription an invoice is for. Stripe often sends a new subscription's first invoice before
 * its Checkout completes, when the row doesn't know the subscription's id yet; then the subscription's
 * metadata (set at Checkout, carried on each invoice) names the row.
 */
async function subscriptionOwner(
  sql: Sql,
  subscriptionId: string,
  meta: Obj,
): Promise<{ kind: Kind; accountId: string | null; tenantId: string | null }> {
  const premiumRow = text(meta.academy_premium),
    planRow = text(meta.academy_org_plan);
  const [premium] = await sql<{ accountId: string | null }[]>`select account_id from premium_subscriptions
    where subscription_id = ${subscriptionId} or id = ${premiumRow && UUID.test(premiumRow) ? premiumRow : null} limit 1`;
  if (premium) return { kind: "premium", accountId: premium.accountId, tenantId: null };
  const [plan] = await sql<{ tenantId: string | null }[]>`select tenant_id from organisation_subscriptions
    where subscription_id = ${subscriptionId} or id = ${planRow && UUID.test(planRow) ? planRow : null} limit 1`;
  if (plan) return { kind: "organisation_plan", accountId: null, tenantId: plan.tenantId };
  return { kind: "other", accountId: null, tenantId: null };
}

type Owner = { kind: Kind; accountId: string | null; tenantId: string | null };

/**
 * Whom an invoice is for, and the name an invoiced add-on gets; null when nothing of the platform's
 * is behind it. The portal has this inside its fromInvoice; here it is a function of its own only
 * so fromInvoice stays within the size limit (size-baseline.json): the same code, the same order.
 */
async function invoiceOwner(
  sql: Sql,
  inv: Obj,
  id: string,
): Promise<{ owner: Owner; description: string | null } | null> {
  const subscription = providerId(inv.subscription) ?? providerId(inv.parent?.subscription_details?.subscription);
  const addonOrder = text(inv.metadata?.academy_addon_order);
  if (subscription) {
    // The subscription's metadata: on the invoice itself (API 2024-06-20) or under parent (later versions).
    const meta = (inv.subscription_details?.metadata ?? inv.parent?.subscription_details?.metadata ?? {}) as Obj;
    return { owner: await subscriptionOwner(sql, subscription, meta), description: null };
  }
  if (addonOrder) {
    // An add-on the platform's team quoted and invoiced from here (addon-invoices.ts; the portal's ADR 0413).
    const [a] = await sql<
      { tenantId: string | null; addon: string; quantity: number }[]
    >`select tenant_id, addon, quantity from organisation_addon_orders
      where id = ${UUID.test(addonOrder) ? addonOrder : null}`;
    if (!a) return null;
    // Named like an add-on bought through Checkout, not after whichever of the invoice's lines comes first.
    return {
      owner: { kind: "organisation_addon", accountId: null, tenantId: a.tenantId },
      description: `${a.addon} × ${a.quantity}`,
    };
  }
  const [order] = await sql<
    { tenantId: string }[]
  >`select tenant_id from orders where stripe_invoice_id = ${id} and payment_method = 'invoice'`;
  if (!order) return null;
  return { owner: { kind: "organisation_sale", accountId: null, tenantId: order.tenantId }, description: null };
}

/** An invoice: subscriptions and organisations' bookings on invoice; one-off Checkout invoices come from their sessions. */
async function fromInvoice(sql: Sql, inv: Obj, status: Status): Promise<boolean> {
  const id = text(inv.id);
  if (!id) return false;
  const found = await invoiceOwner(sql, inv, id);
  if (!found) return false;
  const { owner, description } = found;
  const paidAt = inv.status_transitions?.paid_at;
  const tax =
    typeof inv.tax === "number"
      ? inv.tax
      : Array.isArray(inv.total_tax_amounts)
        ? inv.total_tax_amounts.reduce((s: number, t: Obj) => s + num(t.amount), 0)
        : 0;
  await save(sql, {
    stripeId: id,
    paymentIntent: providerId(inv.payment_intent),
    ...owner,
    email: text(inv.customer_email),
    name: text(inv.customer_name),
    description: description ?? text(inv.lines?.data?.[0]?.description) ?? text(inv.description) ?? "",
    amountCents: status === "paid" ? num(inv.amount_paid) || num(inv.total) : num(inv.amount_due) || num(inv.total),
    taxCents: tax,
    currency: text(inv.currency) ?? "eur",
    status,
    invoiceUrl: text(inv.hosted_invoice_url),
    invoicePdf: text(inv.invoice_pdf),
    live: inv.livemode === true,
    occurredAt: at(status === "paid" && typeof paidAt === "number" ? paidAt : inv.created),
  });
  return true;
}

/** What a one-off Checkout session bought: the row's owner and name, and for a marketplace sale its figures. */
interface SessionOwner {
  kind: Kind;
  accountId: string | null;
  tenantId: string | null;
  description: string;
  saleModel?: string | null;
  commissionCents?: number | null;
  shareCents?: number | null;
}

/*
 * The portal has the lookups below inside its fromSession; here each kind of purchase is a function
 * of its own only so fromSession stays within the size limit (size-baseline.json): the same queries,
 * the same order, the same rows.
 */

/** Features bought later for a course on request (the portal's ADR 0437; packs of points are gone). */
async function featureOwner(sql: Sql, features: string): Promise<SessionOwner> {
  const [f] = await sql<{ accountId: string; list: string | null }[]>`
    select o.account_id, string_agg(g.feature, ', ' order by g.created_at) as list
    from course_feature_orders o left join course_feature_grants g on g.feature_order_id = o.id where o.id = ${features} group by o.id`;
  return {
    kind: "course_feature",
    accountId: f?.accountId ?? null,
    tenantId: null,
    description: f ? `Course features (${f.list ?? ""})` : "",
  };
}

async function courseOwner(sql: Sql, course: string): Promise<SessionOwner> {
  const [c] = await sql<
    { accountId: string; tenantId: string; size: string }[]
  >`select account_id, tenant_id, size from console_course_orders() where id = ${course}`;
  return {
    kind: "course_order",
    accountId: c?.accountId ?? null,
    tenantId: c?.tenantId ?? null,
    description: c ? `Course (${c.size})` : "",
  };
}

/** An add-on an organisation bought once (the portal's ADR 0413). */
async function addonOwner(sql: Sql, addon: string): Promise<SessionOwner> {
  const [a] = await sql<
    { tenantId: string | null; addon: string; quantity: number }[]
  >`select tenant_id, addon, quantity from organisation_addon_orders where id = ${addon}`;
  return {
    kind: "organisation_addon",
    accountId: null,
    tenantId: a?.tenantId ?? null,
    description: a ? `${a.addon}${a.quantity > 1 ? ` × ${a.quantity}` : ""}` : "",
  };
}

/** An organisation's sale through the platform's account: the order behind the session, else its metadata. */
async function saleOwner(sql: Sql, id: string, meta: Obj): Promise<SessionOwner> {
  const [o] = await sql<
    {
      tenantId: string;
      title: string | null;
      saleModel: string | null;
      commissionCents: number | null;
      shareCents: number | null;
    }[]
  >`
    select o.tenant_id, coalesce(c.title, l.title) as title, o.sale_model, o.commission_cents, o.share_cents from orders o
      left join courses c on c.id = o.course_id left join console_live_sessions() l on l.id = o.live_session_id
    where o.checkout_session_id = ${id}`;
  if (o)
    return {
      kind: "organisation_sale",
      accountId: null,
      tenantId: o.tenantId,
      description: o.title ?? "",
      saleModel: o.saleModel,
      commissionCents: o.commissionCents,
      shareCents: o.shareCents,
    };
  if (text(meta.academy_offer_purchase) || text(meta.tenant_id))
    return { kind: "organisation_sale", accountId: null, tenantId: text(meta.tenant_id), description: "" };
  return { kind: "other", accountId: null, tenantId: null, description: "" };
}

function sessionOwner(sql: Sql, id: string, meta: Obj): Promise<SessionOwner> {
  const features = text(meta.academy_course_feature_order),
    course = text(meta.academy_course_order),
    addon = text(meta.academy_addon_order);
  if (features) return featureOwner(sql, features);
  if (course) return courseOwner(sql, course);
  if (addon) return addonOwner(sql, addon);
  return saleOwner(sql, id, meta);
}

/** A one-off Checkout session: what it bought, from its metadata or the order behind it. */
async function fromSession(sql: Sql, s: Obj, status: Status): Promise<boolean> {
  const id = text(s.id);
  // Subscriptions are recorded from their invoices.
  if (!id || s.mode === "subscription") return false;
  const owner = await sessionOwner(sql, id, (s.metadata ?? {}) as Obj);
  const details = (s.customer_details ?? {}) as Obj;
  await save(sql, {
    stripeId: id,
    paymentIntent: providerId(s.payment_intent),
    kind: owner.kind,
    accountId: owner.accountId,
    tenantId: owner.tenantId,
    email: text(details.email) ?? text(s.customer_email),
    name: text(details.name),
    description: owner.description,
    amountCents: num(s.amount_total),
    taxCents: num(s.total_details?.amount_tax),
    currency: text(s.currency) ?? "eur",
    status,
    invoiceUrl: null,
    invoicePdf: null,
    live: s.livemode === true,
    occurredAt: at(s.created),
    saleModel: owner.saleModel ?? null,
    commissionCents: owner.commissionCents ?? null,
    shareCents: owner.shareCents ?? null,
  });
  return true;
}

/**
 * Reads the platform's past payments from Stripe once (the portal's backfillPlatformPayments
 * until the platform area left the portal, R3): paid and voided invoices, paid one-off sessions,
 * then the refunds, each made into a row by the same code as the portal's webhook events.
 * Running it again changes nothing already there.
 */
export async function backfillPlatformPayments(
  sql: Sql,
  s: StripeAccess,
): Promise<{ invoices: number; sessions: number; recorded: number }> {
  let invoices = 0,
    sessions = 0,
    recorded = 0;
  for (const status of ["paid", "void", "uncollectible"] as const) {
    for await (const inv of stripeList(s, `invoices?status=${status}`)) {
      invoices++;
      if (await fromInvoice(sql, inv, status === "paid" ? "paid" : "void")) recorded++;
    }
  }
  for await (const session of stripeList(s, "checkout/sessions?status=complete")) {
    sessions++;
    if (
      (session.payment_status === "paid" || session.payment_status === "no_payment_required") &&
      (await fromSession(sql, session, "paid"))
    )
      recorded++;
  }
  for await (const charge of stripeList(s, "charges")) {
    const intent = providerId(charge.payment_intent);
    const refunded = num(charge.amount_refunded);
    if (intent && refunded > 0) {
      await sql`
        update platform_payments set refunded_cents = ${refunded}, updated_at = now(),
          status = case when ${refunded} >= amount_cents then 'refunded' else status end
        where payment_intent = ${intent}`;
    }
  }
  await sql`update platform_stripe_state set backfilled_at = now()`;
  return { invoices, sessions, recorded };
}
