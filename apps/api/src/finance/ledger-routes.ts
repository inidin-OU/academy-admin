/** The platform's payments ledger: the overview, the languages' figures, the payments (also as CSV) and the customers. */
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { searchTerm } from "../accounts.js";
import { AuthError } from "../auth.js";
import { courseFeatureSchema } from "../course-points.js";
import { languageFigures } from "../finance-languages.js";
import { companyDayOf, companyLastMonthSql, companyMonthSql } from "../finance-ledger.js";
import { csvCell, escapeLike, euros, type Fragment, iso, type PaymentRow, toView } from "./payments.js";
import { PaymentFilter } from "./schemas.js";
import type { FinanceContext } from "./context.js";

type CustomerRow = {
  accountId: string;
  name: string;
  email: string;
  paidCents: number;
  openCents: number;
  purchases: number;
  lastPaymentAt: Date | null;
  premiumStatus: string | null;
  premiumInterval: "month" | "year" | null;
  premiumAmount: number | null;
  premiumEnd: Date | null;
  premiumCancel: boolean | null;
};

type Tools = ReturnType<typeof ledgerTools>;

/** What the ledger routes share. */
function ledgerTools(c: FinanceContext) {
  const { sql } = c;
  /** Net revenue of a row: what was paid, less refunds. */
  const net = () => sql`case when p.status in ('paid', 'refunded') then p.amount_cents - p.refunded_cents else 0 end`;
  const select = (where: Fragment) => sql`
    select p.id, p.stripe_id, p.kind, p.description, p.account_id, p.tenant_id, t.name as organisation,
      coalesce(a.name, p.customer_name) as customer_name, coalesce(a.email, p.customer_email) as customer_email,
      p.amount_cents, p.tax_cents, p.refunded_cents, p.currency, p.status, p.invoice_url, p.invoice_pdf, p.live, p.occurred_at,
      p.sale_model, p.commission_cents, p.share_cents
    from platform_payments p left join accounts a on a.id = p.account_id left join tenants t on t.id = p.tenant_id
    where ${where}`;
  const filterOf = (f: z.output<typeof PaymentFilter>) => {
    const like = f.q ? escapeLike(f.q) : null;
    return sql`true
      ${f.kind ? sql`and p.kind = ${f.kind}` : sql``}
      ${f.status ? sql`and p.status = ${f.status}` : sql``}
      ${f.accountId ? sql`and p.account_id = ${f.accountId}` : sql``}
      ${f.tenantId ? sql`and p.tenant_id = ${f.tenantId}` : sql``}
      ${f.from ? sql`and p.occurred_at >= ${f.from}::date` : sql``}
      ${f.to ? sql`and p.occurred_at < ${f.to}::date + 1` : sql``}
      ${
        like
          ? sql`and (p.customer_email ilike ${like} or p.customer_name ilike ${like} or p.description ilike ${like}
        or exists (select 1 from accounts x where x.id = p.account_id and (x.email ilike ${like} or x.name ilike ${like}))
        or exists (select 1 from tenants x where x.id = p.tenant_id and x.name ilike ${like}))`
          : sql``
      }`;
  };

  /**
   * Everyone who bought from the platform: Pro, courses on request and their features (bought with
   * money). Packs of points are gone (the portal's ADR 0437); features only where the portal keeps them.
   */
  const customers = (where: Fragment, limit: number, features: boolean) => sql<CustomerRow[]>`
    with buyers as (
      select account_id from premium_subscriptions where account_id is not null
      ${features ? sql`union select account_id from course_feature_orders where pay = 'money'` : sql``}
      union select account_id from console_course_orders() where pay = 'money'
      union select account_id from platform_payments where account_id is not null
    )
    select a.id as account_id, a.name, a.email,
      s.status as premium_status, s."interval" as premium_interval, s.amount_cents as premium_amount, s.period_end as premium_end, s.cancel_at_period_end as premium_cancel,
      coalesce((select sum(${net()}) from platform_payments p where p.account_id = a.id), 0)::int as paid_cents,
      (coalesce((select sum(amount_cents) from premium_subscriptions x where x.account_id = a.id and x.status = 'past_due'), 0)
        + coalesce((select sum(p.amount_cents) from platform_payments p where p.account_id = a.id and p.status = 'failed'
            and not exists (select 1 from platform_payments q where q.account_id = a.id and q.status = 'paid' and q.occurred_at > p.occurred_at)), 0))::int as open_cents,
      ((select count(*) from console_course_orders() x where x.account_id = a.id and x.pay = 'money' and x.status not in ('pending', 'expired', 'failed'))
        ${features ? sql`+ (select count(*) from course_feature_orders x where x.account_id = a.id and x.pay = 'money' and x.status in ('paid', 'refunded'))` : sql``})::int as purchases,
      (select max(p.occurred_at) from platform_payments p where p.account_id = a.id and p.status = 'paid') as last_payment_at
    from buyers b join accounts a on a.id = b.account_id
    left join lateral (select * from premium_subscriptions x where x.account_id = a.id order by x.created_at desc limit 1) s on true
    where ${where}
    order by last_payment_at desc nulls last, a.email
    limit ${limit}`;
  const customerView = (r: CustomerRow) => ({
    accountId: r.accountId,
    name: r.name,
    email: r.email,
    paidCents: r.paidCents,
    openCents: r.openCents,
    purchases: r.purchases,
    premium: r.premiumStatus
      ? {
          status: r.premiumStatus,
          interval: r.premiumInterval!,
          amountCents: r.premiumAmount!,
          periodEnd: iso(r.premiumEnd),
          cancelAtPeriodEnd: !!r.premiumCancel,
        }
      : null,
    lastPaymentAt: iso(r.lastPaymentAt),
  });
  return { net, select, filterOf, customers, customerView };
}

function getOverviewRoute(app: FastifyInstance, c: FinanceContext, t: Tools) {
  const { sql, read } = c;
  const { net, select } = t;
  app.get("/api/finance/overview", read, async () => {
    // The company's months (portal ADR 0535, stage 3): these figures are reconciled with its documents.
    const [rev] = await sql<
      {
        thisMonth: number;
        lastMonth: number;
        failedCount: number;
        failedCents: number;
        refundedCount: number;
        refundedCents: number;
      }[]
    >`
      select
        coalesce(sum(${net()}) filter (where p.occurred_at >= ${companyMonthSql(sql)}), 0)::int as this_month,
        coalesce(sum(${net()}) filter (where p.occurred_at >= ${companyLastMonthSql(sql)} and p.occurred_at < ${companyMonthSql(sql)}), 0)::int as last_month,
        count(*) filter (where p.status = 'failed' and p.occurred_at > now() - interval '30 days')::int as failed_count,
        coalesce(sum(p.amount_cents) filter (where p.status = 'failed' and p.occurred_at > now() - interval '30 days'), 0)::int as failed_cents,
        count(*) filter (where p.refunded_cents > 0 and p.updated_at > now() - interval '30 days')::int as refunded_count,
        coalesce(sum(p.refunded_cents) filter (where p.refunded_cents > 0 and p.updated_at > now() - interval '30 days'), 0)::int as refunded_cents
      from platform_payments p`;
    const byKind = await sql<{ kind: string; netCents: number; count: number }[]>`
      select p.kind, coalesce(sum(${net()}), 0)::int as net_cents, count(*)::int as count
      from platform_payments p where p.occurred_at >= ${companyMonthSql(sql)} group by p.kind order by 2 desc`;
    const subs = (table: "premium_subscriptions" | "organisation_subscriptions") => sql<
      { active: number; trialing: number; pastDue: number; ending: number; mrr: number; overdue: number }[]
    >`
      select
        count(*) filter (where status = 'active')::int as active,
        count(*) filter (where status = 'trialing')::int as trialing,
        count(*) filter (where status = 'past_due')::int as past_due,
        count(*) filter (where status in ('active', 'trialing', 'past_due') and cancel_at_period_end)::int as ending,
        coalesce(sum(case when "interval" = 'year' then amount_cents / 12.0 else amount_cents end) filter (where status in ('active', 'past_due')), 0)::int as mrr,
        coalesce(sum(amount_cents) filter (where status = 'past_due'), 0)::int as overdue
      from ${sql(table)}`;
    const [premium] = await subs("premium_subscriptions");
    const [plans] = await subs("organisation_subscriptions");
    const latest = await sql<PaymentRow[]>`${select(sql`true`)} order by p.occurred_at desc limit 8`;
    return {
      currency: "eur",
      mrrCents: premium!.mrr + plans!.mrr,
      revenueThisMonthCents: rev!.thisMonth,
      revenueLastMonthCents: rev!.lastMonth,
      byKind,
      premium: {
        active: premium!.active,
        trialing: premium!.trialing,
        pastDue: premium!.pastDue,
        ending: premium!.ending,
      },
      organisationPlans: { active: plans!.active, pastDue: plans!.pastDue, ending: plans!.ending },
      overdueCents: premium!.overdue + plans!.overdue,
      failedLast30Days: { count: rev!.failedCount, cents: rev!.failedCents },
      refundedLast30Days: { count: rev!.refundedCount, cents: rev!.refundedCents },
      latest: latest.map(toView),
    };
  });
}

function getLanguagesRoute(app: FastifyInstance, c: FinanceContext) {
  const { sql, read } = c;
  app.get("/api/finance/languages", read, () => languageFigures(sql));
}

function getPaymentsRoute(app: FastifyInstance, c: FinanceContext, t: Tools) {
  const { sql, read } = c;
  const { net, select, filterOf } = t;
  app.get("/api/finance/payments", read, async (req) => {
    const f = PaymentFilter.parse(req.query);
    const where = filterOf(f);
    const rows = await sql<
      PaymentRow[]
    >`${select(where)} order by p.occurred_at desc, p.id limit 100 offset ${f.offset}`;
    const [sum] = await sql<
      { total: number; net: number }[]
    >`select count(*)::int as total, coalesce(sum(${net()}), 0)::int as net from platform_payments p where ${where}`;
    return { payments: rows.map(toView), total: sum!.total, netCents: sum!.net };
  });
}

function getPaymentsCsvRoute(app: FastifyInstance, c: FinanceContext, t: Tools) {
  const { sql, auth, read } = c;
  const { select, filterOf } = t;
  /** The same rows for the books, as CSV (at most 20 000), exactly as the portal writes them. */
  app.get("/api/finance/payments.csv", read, async (req, reply: FastifyReply) => {
    const f = PaymentFilter.parse(req.query);
    const rows = await sql<PaymentRow[]>`${select(filterOf(f))} order by p.occurred_at, p.id limit 20000`;
    const lines = [
      [
        "date",
        "kind",
        "status",
        "customer",
        "email",
        "organisation",
        "description",
        "amount",
        "tax",
        "refunded",
        "net",
        "currency",
        "stripe_id",
        "invoice",
        "sale_model",
        "commission",
        "organisation_share",
      ].join(";"),
      ...rows.map((r) =>
        [
          companyDayOf(r.occurredAt),
          r.kind,
          r.status,
          r.customerName,
          r.customerEmail,
          r.organisation,
          r.description,
          euros(r.amountCents),
          euros(r.taxCents),
          euros(r.refundedCents),
          euros(r.status === "paid" || r.status === "refunded" ? r.amountCents - r.refundedCents : 0),
          r.currency.toUpperCase(),
          r.stripeId,
          r.invoiceUrl,
          r.saleModel,
          r.commissionCents === null ? null : euros(r.commissionCents),
          r.shareCents === null ? null : euros(r.shareCents),
        ]
          .map(csvCell)
          .join(";"),
      ),
    ];
    await auth.audit(req.staff!.id, "finance_exported", { target: "platform_payments", rows: rows.length }, req.ip);
    return reply
      .header("content-type", "text/csv; charset=utf-8")
      .header("content-disposition", 'attachment; filename="platform-payments.csv"')
      .header("cache-control", "no-store")
      .send("﻿" + lines.join("\n") + "\n");
  });
}

function getCustomersRoute(app: FastifyInstance, c: FinanceContext, t: Tools) {
  const { sql, read } = c;
  const { customers, customerView } = t;
  app.get("/api/finance/customers", read, async (req) => {
    const q = searchTerm(req);
    const { open } = z.object({ open: z.enum(["1", ""]).default("") }).parse(req.query);
    const like = escapeLike(q);
    const list = (
      await customers(sql`(a.email ilike ${like} or a.name ilike ${like})`, 200, await courseFeatureSchema(sql))
    ).map(customerView);
    return { customers: open ? list.filter((c) => c.openCents > 0) : list };
  });
}

function getCustomersIdRoute(app: FastifyInstance, c: FinanceContext, t: Tools) {
  const { sql, read } = c;
  const { select, customers, customerView } = t;
  app.get<{ Params: { id: string } }>("/api/finance/customers/:id", read, async (req) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const features = await courseFeatureSchema(sql);
    const [row] = await customers(sql`a.id = ${id}`, 1, features);
    if (!row) throw new AuthError(404, "not_found", "no such customer");
    const subscriptions = await sql<
      {
        id: string;
        status: string;
        interval: "month" | "year";
        amountCents: number;
        periodEnd: Date | null;
        cancelAtPeriodEnd: boolean;
        createdAt: Date;
      }[]
    >`
      select id, status, "interval", amount_cents, period_end, cancel_at_period_end, created_at from premium_subscriptions where account_id = ${id} order by created_at desc`;
    // Features bought later with money for a course on request (the portal's ADR 0437; with points: the learner's points).
    const featureOrders = features
      ? await sql<
          {
            id: string;
            courseTitle: string | null;
            features: string[];
            amountCents: number | null;
            status: string;
            createdAt: Date;
            paidAt: Date | null;
          }[]
        >`
      select o.id, c.title as course_title, coalesce(array_agg(g.feature order by g.created_at) filter (where g.id is not null), '{}') as features,
        o.amount_cents, o.status, o.created_at, o.paid_at
      from course_feature_orders o left join courses c on c.id = o.course_id left join course_feature_grants g on g.feature_order_id = o.id
      where o.account_id = ${id} and o.pay = 'money' group by o.id, c.title order by o.created_at desc`
      : [];
    const courses = await sql<
      { id: string; size: string; amountCents: number | null; status: string; createdAt: Date; paidAt: Date | null }[]
    >`
      select id, size, amount_cents, status, created_at, paid_at from console_course_orders() where account_id = ${id} and pay = 'money' order by created_at desc`;
    const payments = await sql<
      PaymentRow[]
    >`${select(sql`p.account_id = ${id}`)} order by p.occurred_at desc limit 200`;
    return {
      customer: customerView(row),
      subscriptions: subscriptions.map((s) => ({
        ...s,
        periodEnd: iso(s.periodEnd),
        createdAt: s.createdAt.toISOString(),
      })),
      features: featureOrders.map((f) => ({
        ...f,
        courseTitle: f.courseTitle ?? "",
        createdAt: f.createdAt.toISOString(),
        paidAt: iso(f.paidAt),
      })),
      courses: courses.map((c) => ({ ...c, createdAt: c.createdAt.toISOString(), paidAt: iso(c.paidAt) })),
      payments: payments.map(toView),
    };
  });
}

/** The platform's payments ledger: the overview, the languages' figures, the payments (also as CSV) and the customers. In the order the routes always had. */
export function ledgerRoutes(app: FastifyInstance, c: FinanceContext) {
  const t = ledgerTools(c);
  getOverviewRoute(app, c, t);
  getLanguagesRoute(app, c);
  getPaymentsRoute(app, c, t);
  getPaymentsCsvRoute(app, c, t);
  getCustomersRoute(app, c, t);
  getCustomersIdRoute(app, c, t);
}
