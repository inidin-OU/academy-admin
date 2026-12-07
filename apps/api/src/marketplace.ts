/*
 * Platform → Finance → Marketplace (the portal's /v1/operator/marketplace*, its ADR 0200 and 0205):
 * the marketplace switch and its payout settings, exceptions per organisation, balances and claims,
 * payout runs with their files, the yearly sellers' report and the tax rates. Guarded as the
 * portal guards them: finance reads, accounting acts, and the decisions with legal and tax weight
 * (the switch, payout settings, exceptions, tax rates) are the administrators' only.
 *
 * The console releases the runs whose money it can move itself with the portal's own idempotent
 * calls: the manual way (nothing leaves, the SEPA file follows) and Stripe (one transfer per payout,
 * idempotency key `payout-<id>`). Mollie, Mangopay, Adyen and Viva runs are released by the portal
 * as a platform job (payout_run_release): it locks the run and moves it from prepared to released
 * before it pays anything, so asking twice pays nothing. The console still asks only once: never
 * while a release job of the run is queued or running. The reminder mail to organisations withheld
 * from a run is a platform job too (remind_sellers), asked once per run.
 *
 * While the marketplace is on, changes of the sale model, the commission and the other terms Annex C
 * of the Terms for Organisations names take effect only 15 days after the organisations were told
 * (the portal's ADR 0331, marketplace-terms.ts): the routes save everything else at once and record
 * those as a change the portal announces and applies.
 *
 * The payout runs' routes and their files are in marketplace-runs-routes.ts.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";
import { platformStripeRow } from "./finance.js";
import { orgAudit } from "./org-audit.js";
import {
  claims,
  defaultReportYear,
  hasException,
  marketplaceSettings,
  MarketplacePayouts,
  resolveRoute,
  saveTaxRates,
  savePayouts,
  SaveMarketplace,
  SaveMarketplaceException,
  SaveTaxRates,
  sellerReport,
  settleClaim,
  SettleClaimRequest,
  taxRates,
  type OrganisationPaymentsRow,
} from "./marketplace-money.js";
import { balancesView } from "./marketplace-commission.js";
import { commissionInvoiceRoutes } from "./marketplace-commission-routes.js";
import { schedulerRoutes } from "./marketplace-scheduler.js";
import { sellerReportCsv, sellerReportXml } from "./marketplace-documents.js";
import { download, Id, registerRunFiles, registerRuns, runHelpers } from "./marketplace-runs-routes.js";
import {
  diff,
  exceptionTerms,
  openChange,
  payoutTerms,
  platformTerms,
  recordChange,
  termChanges,
  type Terms,
} from "./marketplace-terms.js";

const Tenant = z.object({ tenantId: z.uuid() });
const ReportYear = z.object({
  // The company's last year as of each request, not of the process's start (ADR 0018; portal ADR 0535, stage 3).
  year: z.coerce.number().int().min(2000).max(2100).default(defaultReportYear),
});

/** A route only the platform's administrators use (the portal's guards.roles(["admin"])). */
const administrators = guard("marketplace.settings", "write", "only the platform's administrators change this");

/** The marketplace's settings and exceptions as the page shows them. */
async function marketplaceViewOf(sql: Sql) {
  const m = await marketplaceSettings(sql);
  const [by] = m.enabledBy ? await sql<{ name: string }[]>`select name from accounts where id = ${m.enabledBy}` : [];
  const rows = await sql<(OrganisationPaymentsRow & { slug: string; name: string })[]>`
      select p.tenant_id, p.allow_own, p.allow_marketplace, p.sale_model, p.providers, p.commission_bps, p.commission_fixed_cents,
        p.exception_note, p.exception_at, p.route, t.slug, t.name
      from organisation_payments p join tenants t on t.id = p.tenant_id
      where p.allow_own is not null or p.allow_marketplace is not null or p.sale_model is not null or p.providers is not null
        or p.commission_bps is not null or p.commission_fixed_cents is not null
      order by t.name`;
  return {
    enabled: m.enabled,
    allowOwn: m.allowOwn,
    allowMarketplace: m.allowMarketplace,
    enabledAt: m.enabledAt?.toISOString() ?? null,
    enabledBy: by?.name ?? null,
    stripeReady: !!(await platformStripeRow(sql)),
    saleModel: m.saleModel,
    payouts: m.payouts,
    termChanges: await termChanges(sql),
    exceptions: rows.map((r) => ({
      tenantId: r.tenantId,
      slug: r.slug,
      name: r.name,
      allowOwn: r.allowOwn,
      allowMarketplace: r.allowMarketplace,
      saleModel: r.saleModel,
      providers: r.providers,
      commissionBps: r.commissionBps,
      commissionFixedCents: r.commissionFixedCents,
      note: r.exceptionNote,
      updatedAt: r.exceptionAt?.toISOString() ?? null,
      current: resolveRoute(m, r).route,
    })),
  };
}

/** What the marketplace's routes share, built once per registration: database, log, options and views. */
function marketplaceContext(db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const read = { preHandler: guard("marketplace", "read") };
  const write = { preHandler: guard("marketplace", "write") };
  const admins = { preHandler: administrators };
  const site = config.mail.siteName;
  const marketplaceView = () => marketplaceViewOf(sql);
  const claimsView = async () => (await claims(sql)).map((c) => ({ ...c, since: c.since.toISOString() }));
  const { runsView, askRelease, release } = runHelpers(sql, auth, config);
  return { sql, auth, read, write, admins, site, config, marketplaceView, claimsView, runsView, askRelease, release };
}

/** The marketplace routes' shared context. */
type MarketplaceContext = ReturnType<typeof marketplaceContext>;

/** Registers the marketplace's switch and its payout settings (administrators only). */
function registerSettings(app: FastifyInstance, ctx: MarketplaceContext) {
  const { sql, auth, read, admins, marketplaceView } = ctx;

  // ── The settings and exceptions ─────────────────────────────────────────

  app.get("/api/marketplace", read, () => marketplaceView());

  /** Switches the marketplace on or off and sets the defaults; switching it on takes the notice confirmed and who sells chosen. */
  app.put("/api/marketplace", admins, async (req) => {
    const body = SaveMarketplace.parse(req.body);
    const before = await marketplaceSettings(sql);
    if (body.enabled && !before.enabled && body.acknowledged !== true) {
      throw new AuthError(
        400,
        "marketplace_acknowledgement_required",
        "confirm the notice about legal and tax duties to run the platform as a marketplace",
      );
    }
    const switchedOn = body.enabled && !before.enabled;
    const saleModel = body.saleModel ?? before.saleModel;
    if (switchedOn && !saleModel)
      throw new AuthError(400, "sale_model_required", "choose who sells before switching the marketplace on");
    // While it stays on, another sale model takes effect 15 days after the organisations were told.
    const change = before.enabled && body.enabled ? diff({ saleModel: before.saleModel }, { saleModel }) : null;
    const changeId = change ? await recordChange(sql, null, change, req.staff!.email, null) : null;
    // No portal account switched it on: enabled_by is null, the console's log keeps who.
    await sql`update platform_marketplace set enabled = ${body.enabled}, allow_own = ${body.allowOwn}, allow_marketplace = ${body.allowMarketplace},
      sale_model = ${change ? before.saleModel : saleModel}, enabled_by = ${switchedOn ? null : sql`enabled_by`}, enabled_at = ${switchedOn ? sql`now()` : sql`enabled_at`},
      updated_by = null, updated_at = now()`;
    await auth.audit(
      req.staff!.id,
      "marketplace_changed",
      {
        enabled: body.enabled,
        allowOwn: body.allowOwn,
        allowMarketplace: body.allowMarketplace,
        saleModel,
        ...(switchedOn ? { acknowledged: true } : {}),
        ...(changeId ? { announced: changeId } : {}),
      },
      req.ip,
    );
    return marketplaceView();
  });

  /** The payout settings: providers, commission, hold, schedule, refunds and statements. */
  app.put("/api/marketplace/payouts", admins, async (req) => {
    const body = MarketplacePayouts.parse(req.body);
    const before = await marketplaceSettings(sql);
    // While the marketplace is on, the terms of Annex C wait 15 days after the organisations were told; the rest is saved now.
    const change = before.enabled ? diff(platformTerms(before), payoutTerms(body)) : null;
    const changeId = change ? await recordChange(sql, null, change, req.staff!.email, null) : null;
    const kept = before.payouts;
    await savePayouts(
      sql,
      change
        ? {
            ...body,
            commission: kept.commission,
            holdDays: kept.holdDays,
            interval: kept.interval,
            refundCommission: kept.refundCommission,
            disputeCostsBy: kept.disputeCostsBy,
          }
        : body,
    );
    // The bank account by its last characters only.
    const { payoutAccount, ...rest } = body;
    await auth.audit(
      req.staff!.id,
      "marketplace_payouts_changed",
      {
        ...rest,
        payoutAccount: payoutAccount ? { name: payoutAccount.name, iban: `…${payoutAccount.iban.slice(-4)}` } : null,
        ...(changeId ? { announced: changeId } : {}),
      },
      req.ip,
    );
    return marketplaceView();
  });
}

/** Registers saving and removing an organisation's exception. */
function registerExceptions(app: FastifyInstance, ctx: MarketplaceContext) {
  const { sql, auth, admins, marketplaceView } = ctx;

  /** An exception for one organisation: null keeps the platform's default for that way. */
  app.put("/api/marketplace/exceptions/:id", admins, async (req) => {
    const { id } = Id.parse(req.params);
    const body = SaveMarketplaceException.parse(req.body);
    const [tenant] = await sql`select 1 from tenants where id = ${id}`;
    if (!tenant) throw new AuthError(404, "not_found", "no such organisation");
    const terms = {
      saleModel: body.saleModel ?? null,
      providers: body.providers ?? null,
      commissionBps: body.commissionBps ?? null,
      commissionFixedCents: body.commissionFixedCents ?? null,
    };
    if (!hasException({ allowOwn: body.allowOwn, allowMarketplace: body.allowMarketplace, ...terms })) {
      throw new AuthError(400, "exception_empty", "an exception changes at least one of the defaults");
    }
    // While the marketplace is on, its own sale model and commission wait 15 days after the organisation was told.
    const [current] = await sql<
      OrganisationPaymentsRow[]
    >`select sale_model, commission_bps, commission_fixed_cents from organisation_payments where tenant_id = ${id}`;
    const now = exceptionTerms(current ?? null);
    const change = (await marketplaceSettings(sql)).enabled
      ? diff(now, {
          saleModel: terms.saleModel,
          commissionBps: terms.commissionBps,
          commissionFixedCents: terms.commissionFixedCents,
        })
      : null;
    const changeId = change ? await recordChange(sql, id, change, req.staff!.email, body.note || null) : null;
    if (change) Object.assign(terms, now);
    await sql`insert into organisation_payments (tenant_id, allow_own, allow_marketplace, sale_model, providers, commission_bps, commission_fixed_cents, exception_note, exception_by, exception_at)
      values (${id}, ${body.allowOwn}, ${body.allowMarketplace}, ${terms.saleModel}, ${terms.providers}::text[], ${terms.commissionBps}, ${terms.commissionFixedCents},
              ${body.note || null}, null, now())
      on conflict (tenant_id) do update set allow_own = excluded.allow_own, allow_marketplace = excluded.allow_marketplace,
        sale_model = excluded.sale_model, providers = excluded.providers, commission_bps = excluded.commission_bps, commission_fixed_cents = excluded.commission_fixed_cents,
        exception_note = excluded.exception_note, exception_by = excluded.exception_by, exception_at = excluded.exception_at`;
    const details = {
      allowOwn: body.allowOwn,
      allowMarketplace: body.allowMarketplace,
      ...terms,
      ...(change ? { announced: change.terms as Terms } : {}),
    };
    await auth.audit(
      req.staff!.id,
      "marketplace_exception_saved",
      { tenantId: id, ...details, ...(changeId ? { changeId } : {}) },
      req.ip,
    );
    await orgAudit(sql, { tenantId: id, staff: req.staff! }, "marketplace_exception_saved", `tenant:${id}`, details);
    return marketplaceView();
  });

  app.delete("/api/marketplace/exceptions/:id", admins, async (req) => {
    const { id } = Id.parse(req.params);
    const [current] = await sql<
      OrganisationPaymentsRow[]
    >`select sale_model, commission_bps, commission_fixed_cents from organisation_payments where tenant_id = ${id}`;
    const pending = await openChange(sql, id);
    // While the marketplace is on, its own sale model and commission go back to the defaults 15 days after the organisation was told;
    // a change of them still announced is withdrawn (the portal tells the organisation).
    const enabled = (await marketplaceSettings(sql)).enabled;
    if (pending)
      await sql`update marketplace_term_changes set cancelled_at = now(), cancelled_by = ${req.staff!.email} where id = ${pending.id} and applied_at is null and cancelled_at is null`;
    const change = enabled
      ? diff(exceptionTerms(current ?? null), { saleModel: null, commissionBps: null, commissionFixedCents: null })
      : null;
    const changeId = change ? await recordChange(sql, id, change, req.staff!.email, null) : null;
    const rows =
      await sql`update organisation_payments set allow_own = null, allow_marketplace = null, providers = null,
        ${change ? sql`` : sql`sale_model = null, commission_bps = null, commission_fixed_cents = null,`} exception_note = null, exception_by = null, exception_at = null
      where tenant_id = ${id} and (allow_own is not null or allow_marketplace is not null or sale_model is not null or providers is not null
        or commission_bps is not null or commission_fixed_cents is not null)`;
    if (rows.count === 0 && !pending) throw new AuthError(404, "not_found", "no such exception");
    await auth.audit(
      req.staff!.id,
      "marketplace_exception_removed",
      { tenantId: id, ...(changeId ? { announced: changeId } : {}), ...(pending ? { withdrawn: pending.id } : {}) },
      req.ip,
    );
    await orgAudit(sql, { tenantId: id, staff: req.staff! }, "marketplace_exception_removed", `tenant:${id}`);
    return marketplaceView();
  });
}

/** Registers withdrawing an announced change of terms and the organisations to choose from. */
function registerTermChanges(app: FastifyInstance, ctx: MarketplaceContext) {
  const { sql, auth, read, admins, marketplaceView } = ctx;

  /**
   * Withdraws an announced change of the marketplace's terms before it takes effect; the portal tells
   * the organisations that were told of it (the portal's ADR 0331).
   */
  app.delete("/api/marketplace/term-changes/:id", admins, async (req) => {
    const { id } = Id.parse(req.params);
    const [c] = await sql<{ tenantId: string | null }[]>`
      update marketplace_term_changes set cancelled_at = now(), cancelled_by = ${req.staff!.email}
      where id = ${id} and applied_at is null and cancelled_at is null returning tenant_id`;
    if (!c) throw new AuthError(404, "not_found", "no such change open: it took effect or was withdrawn already");
    await auth.audit(req.staff!.id, "marketplace_terms_change_withdrawn", { id, tenantId: c.tenantId }, req.ip);
    if (c.tenantId)
      await orgAudit(
        sql,
        { tenantId: c.tenantId, staff: req.staff! },
        "marketplace_terms_change_withdrawn",
        `marketplace_term_change:${id}`,
      );
    return marketplaceView();
  });

  /** The organisations an exception or a commission invoice can be for. */
  app.get("/api/marketplace/organisations", read, async () => ({
    organisations: await sql<
      { id: string; slug: string; name: string }[]
    >`select id, slug, name from tenants order by name limit 2000`,
  }));
}

/** Registers the tax rates. */
function registerTaxRates(app: FastifyInstance, ctx: MarketplaceContext) {
  const { sql, auth, read, admins } = ctx;

  // ── Tax rates and commission invoices ───────────────────────────────────

  app.get("/api/marketplace/tax-rates", read, async () => ({ rates: await taxRates(sql) }));
  app.put("/api/marketplace/tax-rates", admins, async (req) => {
    const { rates } = SaveTaxRates.parse(req.body);
    const keys = new Set(rates.map((r) => `${r.country}:${r.kind}`));
    if (keys.size !== rates.length) throw new AuthError(400, "tax_rate_twice", "each country and kind once");
    await saveTaxRates(sql, rates);
    await auth.audit(req.staff!.id, "marketplace_tax_rates_changed", { rates: rates.length }, req.ip);
    return { rates: await taxRates(sql) };
  });
}

/** Registers the balances and the claims, and settling one. */
function registerClaims(app: FastifyInstance, ctx: MarketplaceContext) {
  const { sql, auth, read, write, claimsView } = ctx;

  // ── Balances and claims ─────────────────────────────────────────────────

  // lastMonth: the company's month before this one (UTC), the one a commission invoice is usually for.
  app.get("/api/marketplace/balances", read, async () => balancesView(sql));

  app.get("/api/marketplace/claims", read, async () => ({ claims: await claimsView() }));

  /** A claim settled outside Academy: an adjustment in the organisation's balance, in its audit trail too. */
  app.post("/api/marketplace/claims/:tenantId/settle", write, async (req) => {
    const { tenantId } = Tenant.parse(req.params);
    const body = SettleClaimRequest.parse(req.body);
    const open = (await claims(sql)).find((c) => c.tenantId === tenantId);
    if (!open) throw new AuthError(404, "not_found", "no such claim");
    if (body.amountCents > open.amountCents)
      throw new AuthError(400, "claim_amount_too_high", "the amount is more than the organisation owes");
    await settleClaim(sql, tenantId, body.amountCents, body.note);
    await auth.audit(req.staff!.id, "marketplace_claim_settled", { tenantId, amountCents: body.amountCents }, req.ip);
    await orgAudit(sql, { tenantId, staff: req.staff! }, "marketplace_claim_settled", `tenant:${tenantId}`, {
      amountCents: body.amountCents,
      currency: open.currency,
      note: body.note,
    });
    return { claims: await claimsView() };
  });
}

/** Registers the yearly sellers' report and its files. */
function registerSellerReport(app: FastifyInstance, ctx: MarketplaceContext) {
  const { sql, auth, read, write, config } = ctx;

  // ── The yearly sellers' report: figures for readers, files with tax numbers and IBANs for accounting ──

  app.get("/api/marketplace/seller-report", read, async (req) => sellerReport(sql, ReportYear.parse(req.query).year));

  app.get("/api/marketplace/seller-report.csv", write, async (req, reply) => {
    const { year } = ReportYear.parse(req.query);
    const csv = await sellerReportCsv(sql, config.consoleKey, await sellerReport(sql, year));
    await auth.audit(req.staff!.id, "seller_report_exported", { year, format: "csv" }, req.ip);
    return download(reply, "text/csv; charset=utf-8", `seller-report-${year}.csv`, csv);
  });

  app.get("/api/marketplace/seller-report.xml", write, async (req, reply) => {
    const { year, country } = ReportYear.extend({
      country: z
        .string()
        .regex(/^[A-Z]{2}$/)
        .optional(),
    }).parse(req.query);
    const { payouts } = await marketplaceSettings(sql);
    if (!payouts.issuer)
      throw new AuthError(
        409,
        "issuer_missing",
        "the platform's invoice details (name, address) are needed for the report",
      );
    const own = country ?? payouts.issuer.vatNumber?.slice(0, 2).toUpperCase().replace("EL", "GR");
    if (!own || !/^[A-Z]{2}$/.test(own)) throw new AuthError(400, "country_missing", "give the platform's country");
    const xml = await sellerReportXml(sql, config.consoleKey, await sellerReport(sql, year), {
      ...payouts.issuer,
      country: own,
    });
    await auth.audit(req.staff!.id, "seller_report_exported", { year, format: "xml" }, req.ip);
    return download(reply, "application/xml; charset=utf-8", `seller-report-${year}.xml`, xml);
  });
}

/**
 * Registers the marketplace's routes, in this order: the scheduler's, settings, exceptions, terms, tax rates,
 * commission invoices, claims, the sellers' report, runs and their files.
 */
export function marketplaceRoutes(app: FastifyInstance, db: Db, config: Config) {
  const ctx = marketplaceContext(db, config);
  const { sql, auth, read, write, site } = ctx;
  schedulerRoutes(app, db, config);
  registerSettings(app, ctx);
  registerExceptions(app, ctx);
  registerTermChanges(app, ctx);
  registerTaxRates(app, ctx);
  commissionInvoiceRoutes(app, { sql, auth, site, read, write });
  registerClaims(app, ctx);
  registerSellerReport(app, ctx);
  registerRuns(app, ctx);
  registerRunFiles(app, ctx);
}
