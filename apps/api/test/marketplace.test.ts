// The marketplace's money, part 1: who reads and acts, switching the marketplace on with its payout settings
// and exceptions, announced changes of the terms (ADR 0331), and a manual payout run with its SEPA file, CSV and
// statement. These cases build on each other's settings, so they stay together in this order. Part 2 (Stripe
// runs, commission invoices, claims, the sellers' report) is in marketplace-books.test.ts; the set-up (app,
// database, fake Stripe, helpers) is in marketplace-setup.ts.
import { describe, expect, it } from "vitest";
import { commissionOf, termsFor, validIban, type MarketplacePayouts } from "../src/marketplace-money.js";
import {
  app,
  chainValid,
  entry,
  member,
  order,
  organisation,
  payouts,
  type Run,
  seller,
  sql,
  useMarketplaceApp,
} from "./marketplace-setup.js";

useMarketplaceApp();

describe("the marketplace's money", () => {
  it("is read by finance, changed by accounting and its weighty settings by administrators only; support sees nothing", async () => {
    const support = await member(["support"]);
    const auditor = await member(["auditor"]);
    const accounting = await member(["accounting"]);
    const reads = [
      "/api/marketplace",
      "/api/marketplace/balances",
      "/api/marketplace/claims",
      "/api/marketplace/runs",
      "/api/marketplace/seller-report",
      "/api/marketplace/tax-rates",
      "/api/marketplace/organisations",
    ];
    for (const url of reads) expect((await support.get(url)).statusCode, url).toBe(403);
    for (const url of reads) expect((await auditor.get(url)).statusCode, url).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/marketplace" })).statusCode).toBe(401);
    // Accounting acts; the auditor doesn't, not even for the files with IBANs and tax numbers.
    expect((await auditor.post("/api/marketplace/runs")).statusCode).toBe(403);
    expect((await auditor.get("/api/marketplace/seller-report.csv")).statusCode).toBe(403);
    expect((await auditor.get("/api/marketplace/seller-report.xml")).statusCode).toBe(403);
    expect(
      (await auditor.get(`/api/marketplace/runs/${"0".repeat(8)}-0000-4000-8000-${"0".repeat(12)}/sepa.xml`))
        .statusCode,
    ).toBe(403);
    expect(
      (
        await support.post(`/api/marketplace/claims/${"0".repeat(8)}-0000-4000-8000-${"0".repeat(12)}/settle`, {
          amountCents: 1,
          note: "nope",
        })
      ).statusCode,
    ).toBe(403);
    // The marketplace switch, payout settings, exceptions and tax rates: administrators only, as in the portal.
    expect(
      (
        await accounting.put("/api/marketplace", {
          enabled: true,
          allowOwn: true,
          allowMarketplace: true,
          acknowledged: true,
          saleModel: "resale",
        })
      ).statusCode,
    ).toBe(403);
    expect((await accounting.put("/api/marketplace/payouts", payouts())).statusCode).toBe(403);
    expect((await accounting.put("/api/marketplace/tax-rates", { rates: [] })).statusCode).toBe(403);
    expect(
      (await accounting.del(`/api/marketplace/exceptions/${"0".repeat(8)}-0000-4000-8000-${"0".repeat(12)}`))
        .statusCode,
    ).toBe(403);
  });

  it("switches the marketplace on with the notice confirmed, keeps the payout settings and exceptions, and works out the portal's terms", async () => {
    const admin = await member(["admin"]);
    const org = await organisation();
    expect(
      (
        await admin.put("/api/marketplace", {
          enabled: true,
          allowOwn: true,
          allowMarketplace: true,
          saleModel: "agency",
        })
      ).json().error,
    ).toBe("marketplace_acknowledgement_required");
    await sql`update platform_marketplace set enabled = false, sale_model = null`;
    expect(
      (
        await admin.put("/api/marketplace", {
          enabled: true,
          allowOwn: true,
          allowMarketplace: true,
          acknowledged: true,
        })
      ).json().error,
    ).toBe("sale_model_required");

    const settings = {
      providers: ["stripe", "manual", "stripe"],
      stripe: { dashboard: "express", losses: "stripe", agencyCharge: "direct" },
      commission: { bps: 1250, fixedCents: 50, providerFeesBy: "platform" },
      holdDays: 21,
      interval: "weekly",
      minimumCents: 2000,
      release: "approval",
      refundCommission: "proportional",
      disputeCostsBy: "organisation",
      claimDays: 60,
      statements: "self_billing",
    };
    expect(
      (await admin.put("/api/marketplace/payouts", { ...settings, commission: { ...settings.commission, bps: 10001 } }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await admin.put("/api/marketplace/payouts", {
          ...settings,
          payoutAccount: { name: "X", iban: "EE38 2200 2210 2014 5686" },
        })
      ).statusCode,
    ).toBe(400);
    const saved = (await admin.put("/api/marketplace/payouts", settings)).json();
    // The portal's own expectation: each provider once, the defaults filled in.
    expect(saved.payouts).toEqual({
      ...settings,
      providers: ["stripe", "manual"],
      sellerRequired: ["legal_name", "address", "country", "tax_number", "iban"],
      payoutAccount: null,
      invoicing: "stripe",
      klarna: [],
      refundLimit: { buyer: 3, organisation: 20, days: 365 },
      issuer: null,
    });
    const on = (
      await admin.put("/api/marketplace", {
        enabled: true,
        allowOwn: true,
        allowMarketplace: true,
        acknowledged: true,
        saleModel: "agency",
      })
    ).json();
    expect(on).toMatchObject({ enabled: true, saleModel: "agency", stripeReady: true, enabledBy: null });
    const [m] = await sql<
      { enabledBy: string | null; updatedBy: string | null; enabledAt: Date | null }[]
    >`select enabled_by, updated_by, enabled_at from platform_marketplace`;
    expect(m).toMatchObject({ enabledBy: null, updatedBy: null, enabledAt: expect.any(Date) });

    const url = `/api/marketplace/exceptions/${org.id}`;
    // While it is on, an exception's commission waits 15 days (the next test); switched off, it is saved at once.
    await sql`update platform_marketplace set enabled = false`;
    expect((await admin.put(url, { allowOwn: null, allowMarketplace: null })).json().error).toBe("exception_empty");
    const view = (
      await admin.put(url, {
        allowOwn: null,
        allowMarketplace: null,
        saleModel: "resale",
        commissionBps: 500,
        providers: ["manual"],
        note: "Pilot",
      })
    ).json();
    expect(view.exceptions.filter((x: { tenantId: string }) => x.tenantId === org.id)).toEqual([
      expect.objectContaining({
        saleModel: "resale",
        commissionBps: 500,
        commissionFixedCents: null,
        providers: ["manual"],
        note: "Pilot",
        current: "own",
      }),
    ]);
    const [row] = await sql<
      {
        saleModel: "resale";
        providers: ("stripe" | "manual")[];
        commissionBps: number;
        commissionFixedCents: null;
        exceptionBy: string | null;
      }[]
    >`
      select sale_model, providers, commission_bps, commission_fixed_cents, exception_by from organisation_payments where tenant_id = ${org.id}`;
    expect(row!.exceptionBy).toBeNull();
    const mm = { saleModel: view.saleModel, payouts: view.payouts as MarketplacePayouts };
    const terms = termsFor(mm, row!);
    expect(terms).toEqual({ saleModel: "resale", providers: ["manual"], commissionBps: 500, commissionFixedCents: 50 });
    expect(termsFor(mm, null)).toEqual({
      saleModel: "agency",
      providers: ["stripe", "manual"],
      commissionBps: 1250,
      commissionFixedCents: 50,
    });
    expect(termsFor({ saleModel: null, payouts: mm.payouts }, null).saleModel).toBe("resale");
    // The portal's numbers: 5 % of 100 € plus 0.50 €; never more than the price.
    expect(commissionOf(10000, terms)).toBe(550);
    expect(commissionOf(30, terms)).toBe(30);
    // 49 € with 9 € tax at 12.5 % + 0.50 €: 5.50 € commission, 34.50 € share.
    expect(commissionOf(4000, { commissionBps: 1250, commissionFixedCents: 50 })).toBe(550);
    expect(validIban("EE38 2200 2210 2014 5685")).toBe(true);
    expect(validIban("EE38 2200 2210 2014 5686")).toBe(false);

    expect((await admin.del(url)).json().exceptions.map((x: { tenantId: string }) => x.tenantId)).not.toContain(org.id);
    expect((await admin.del(url)).statusCode).toBe(404);
    await sql`update platform_marketplace set enabled = true`;
    expect(await chainValid(org.id)).toBe(true);
    const log = await sql<{ action: string }[]>`select action from admin.audit where action like 'marketplace_%'`;
    expect(log.map((l) => l.action)).toEqual(
      expect.arrayContaining([
        "marketplace_changed",
        "marketplace_payouts_changed",
        "marketplace_exception_saved",
        "marketplace_exception_removed",
      ]),
    );
  });

  it("while it is on, announces changes of the sale model, commission and the other terms of Annex C instead of saving them (ADR 0331)", async () => {
    const admin = await member(["admin"]);
    const org = await organisation();
    await sql`delete from marketplace_term_changes`;
    await sql`update platform_marketplace set enabled = true, sale_model = 'agency', commission_bps = 1000, commission_fixed_cents = 0, hold_days = 14,
      payout_interval = 'monthly', refund_commission = 'proportional', dispute_costs_by = 'organisation', stripe_fees_by = 'platform'`;
    const settings = payouts({
      commission: { bps: 1500, fixedCents: 0, providerFeesBy: "platform" },
      holdDays: 14,
      minimumCents: 3000,
    });
    const view = (await admin.put("/api/marketplace/payouts", settings)).json();
    // Saved now: what Annex C doesn't name. Announced: the commission.
    expect(view.payouts).toMatchObject({ minimumCents: 3000, commission: { bps: 1000 } });
    expect(view.termChanges).toEqual([
      expect.objectContaining({
        tenantId: null,
        terms: { commissionBps: 1500 },
        previous: { commissionBps: 1000 },
        status: "announcing",
        effectiveAt: null,
      }),
    ]);
    // The same form again: nothing new; another change of the defaults while one is open: refused.
    expect((await admin.put("/api/marketplace/payouts", settings)).json().termChanges).toHaveLength(1);
    expect(
      (
        await admin.put("/api/marketplace", {
          enabled: true,
          allowOwn: true,
          allowMarketplace: true,
          saleModel: "resale",
        })
      ).json().error,
    ).toBe("terms_change_pending");
    expect((await sql<{ saleModel: string }[]>`select sale_model from platform_marketplace`)[0]!.saleModel).toBe(
      "agency",
    );

    // An exception's commission: its own change, the rest saved now.
    const url = `/api/marketplace/exceptions/${org.id}`;
    const ex = (
      await admin.put(url, {
        allowOwn: null,
        allowMarketplace: null,
        providers: ["manual"],
        commissionBps: 500,
        note: "Pilot",
      })
    ).json();
    expect(ex.exceptions.find((x: { tenantId: string }) => x.tenantId === org.id)).toMatchObject({
      providers: ["manual"],
      commissionBps: null,
    });
    const own = ex.termChanges.find((c: { tenantId: string | null }) => c.tenantId === org.id);
    expect(own).toMatchObject({
      terms: { commissionBps: 500 },
      previous: { commissionBps: null },
      organisation: org.name,
      note: "Pilot",
    });

    // Withdrawn before it takes effect: only by administrators, logged.
    const accounting = await member(["accounting"]);
    expect((await accounting.del(`/api/marketplace/term-changes/${own.id}`)).statusCode).toBe(403);
    const after = (await admin.del(`/api/marketplace/term-changes/${own.id}`)).json();
    expect(after.termChanges.find((c: { id: string }) => c.id === own.id)).toMatchObject({ status: "withdrawn" });
    expect((await admin.del(`/api/marketplace/term-changes/${own.id}`)).statusCode).toBe(404);
    const log = await sql<
      { action: string }[]
    >`select action from admin.audit where action = 'marketplace_terms_change_withdrawn'`;
    expect(log.length).toBeGreaterThan(0);

    // Switched off, the console saves at once again.
    await sql`delete from marketplace_term_changes`;
    await sql`update platform_marketplace set enabled = false`;
    expect((await admin.put("/api/marketplace/payouts", settings)).json()).toMatchObject({
      payouts: { commission: { bps: 1500 } },
      termChanges: [],
    });
    await sql`update platform_marketplace set enabled = true`;
  });

  it("prepares a run in the shape the portal reads, withholds incomplete sellers, releases it and writes the SEPA file, the CSV and the statement", async () => {
    const admin = await member(["admin"]);
    const accounting = await member(["accounting"]);
    const auditor = await member(["auditor"]);
    await sql`update marketplace_payout_runs set status = 'cancelled' where status = 'prepared'`;
    expect((await admin.put("/api/marketplace/payouts", payouts())).statusCode).toBe(200);
    // Switched on anew: its terms apply at once, nobody sells through it yet (ADR 0331).
    await sql`update platform_marketplace set enabled = false`;
    await admin.put("/api/marketplace", {
      enabled: true,
      allowOwn: false,
      allowMarketplace: true,
      acknowledged: true,
      saleModel: "resale",
    });
    const a = await organisation(),
      b = await organisation();
    // 59 € gross, 9 € tax: net 50 €, commission 10 % = 5 €, share 45 €, available at once.
    const commission = commissionOf(5000, { commissionBps: 1000, commissionFixedCents: 0 });
    expect(commission).toBe(500);
    for (const org of [a, b]) {
      await entry(org.id, {
        kind: "sale",
        orderId: await order(org, 5900, "resale"),
        gross: 5900,
        tax: 900,
        net: 5000,
        commission,
        share: 5000 - commission,
      });
    }
    await seller(a.id, { legalName: "Kursanbieter Ä OÜ", iban: "DE89370400440532013000", agreed: true });

    let r = ((await accounting.post("/api/marketplace/runs")).json() as { runs: Run[] }).runs[0]!;
    const of = (t: string) => r.payouts.find((p) => p.tenantId === t)!;
    expect(r).toMatchObject({ provider: "manual", status: "prepared", releasedHere: true });
    expect(of(a.id)).toMatchObject({ amountCents: 4500, status: "prepared", withheld: [], statementNumber: null });
    expect(of(b.id)).toMatchObject({
      amountCents: 4500,
      status: "withheld",
      withheld: ["legal_name", "iban", "self_billing"],
    });
    // The rows as the portal reads them: no portal account behind it, the console names its team member.
    const [run] = await sql<
      { provider: string; status: string; preparedBy: string | null; cutoff: Date }[]
    >`select provider, status, prepared_by, cutoff from marketplace_payout_runs where id = ${r.id}`;
    expect(run).toMatchObject({ provider: "manual", status: "prepared", preparedBy: null, cutoff: expect.any(Date) });
    expect(r.preparedBy).toMatch(/^Member /);
    expect((await accounting.post("/api/marketplace/runs")).json().error).toBe("payout_run_open");

    // Cancelled: the run and its payouts, nothing booked.
    r = ((await accounting.post(`/api/marketplace/runs/${r.id}/cancel`)).json() as { runs: Run[] }).runs.find(
      (x) => x.id === r.id,
    )!;
    expect(r.status).toBe("cancelled");
    expect(r.payouts.every((p) => p.status === "cancelled")).toBe(true);
    expect((await accounting.post(`/api/marketplace/runs/${r.id}/cancel`)).json().error).toBe(
      "payout_run_not_prepared",
    );

    r = ((await accounting.post("/api/marketplace/runs")).json() as { runs: Run[] }).runs[0]!;
    expect((await accounting.get(`/api/marketplace/runs/${r.id}/sepa.xml`)).json().error).toBe(
      "payout_run_not_released",
    );
    r = ((await accounting.post(`/api/marketplace/runs/${r.id}/release`)).json() as { runs: Run[] }).runs[0]!;
    expect(r).toMatchObject({ status: "released", releasedBy: expect.stringMatching(/^Member /) });
    expect(of(a.id)).toMatchObject({
      status: "released",
      amountCents: 4500,
      statementNumber: expect.stringMatching(/^MP-\d{4}-\d{6}$/),
    });
    expect(of(b.id)).toMatchObject({ status: "withheld" });
    const [released] = await sql<
      { releasedBy: string | null; releasedAt: Date | null }[]
    >`select released_by, released_at from marketplace_payout_runs where id = ${r.id}`;
    expect(released).toMatchObject({ releasedBy: null, releasedAt: expect.any(Date) });
    const bal = (
      (await auditor.get("/api/marketplace/balances")).json() as {
        organisations: {
          tenantId: string;
          totalCents: number;
          availableCents: number;
          commissionCents: number;
          sellerMissing: string[];
          selfBillingNeeded: boolean;
        }[];
      }
    ).organisations;
    expect(bal.find((x) => x.tenantId === a.id)).toMatchObject({
      totalCents: 0,
      commissionCents: 500,
      sellerMissing: [],
      selfBillingNeeded: false,
    });
    expect(bal.find((x) => x.tenantId === b.id)).toMatchObject({
      totalCents: 4500,
      availableCents: 4500,
      sellerMissing: ["legal_name", "iban"],
      selfBillingNeeded: true,
    });
    const [booked] = await sql<
      { shareCents: number }[]
    >`select share_cents from marketplace_entries where tenant_id = ${a.id} and kind = 'payout'`;
    expect(booked!.shareCents).toBe(-4500);

    // The SEPA file pays the organisation's IBAN from the host's account, in SEPA's characters.
    const sepa = await accounting.get(`/api/marketplace/runs/${r.id}/sepa.xml`);
    expect(sepa.headers["content-type"]).toContain("application/xml");
    expect(sepa.headers["content-disposition"]).toBe(`attachment; filename="payout-run-${r.number}.xml"`);
    expect(sepa.body).toContain('<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.03"');
    expect(sepa.body).toContain("<IBAN>DE89370400440532013000</IBAN>");
    expect(sepa.body).toContain("<IBAN>EE382200221020145685</IBAN>");
    expect(sepa.body).toContain("<BIC>HABAEE2X</BIC>");
    expect(sepa.body).toContain("<Nm>Kursanbieter A OU</Nm>");
    expect(sepa.body).toContain('<InstdAmt Ccy="EUR">45.00</InstdAmt>');
    expect(sepa.body).toContain(`<MsgId>MP-RUN-${r.number}</MsgId>`);
    expect(sepa.body).toContain("<NbOfTxs>1</NbOfTxs>");
    expect(sepa.body).toContain("<CtrlSum>45.00</CtrlSum>");
    expect(sepa.body).toContain(`<EndToEndId>${of(a.id).statementNumber}</EndToEndId>`);
    // The CSV has no bank details; auditors read it.
    const csv = await auditor.get(`/api/marketplace/runs/${r.id}/payouts.csv`);
    expect(csv.headers["content-type"]).toContain("text/csv");
    const lines = csv.body.replace(/^﻿/, "").trim().split("\n");
    expect(lines[0]).toBe("organisation;slug;amount;currency;status;withheld;statement");
    expect(lines).toContain(`${a.name};${a.slug};45.00;EUR;released;;${of(a.id).statementNumber}`);
    expect(lines).toContain(`${b.name};${b.slug};45.00;EUR;withheld;legal_name iban self_billing;`);
    expect(csv.body).not.toContain("DE89");
    const pdf = await auditor.get(`/api/marketplace/payouts/${of(a.id).id}/statement.pdf`);
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect(pdf.rawPayload.subarray(0, 4).toString()).toBe("%PDF");
    expect((await auditor.get(`/api/marketplace/payouts/${of(b.id).id}/statement.pdf`)).statusCode).toBe(404);

    // A failed transfer is booked back for the next run, in the organisation's audit trail too.
    r = (
      (
        await accounting.post(`/api/marketplace/payouts/${of(a.id).id}/mark`, { paid: false, reason: "IBAN closed" })
      ).json() as { runs: Run[] }
    ).runs[0]!;
    expect(of(a.id)).toMatchObject({ status: "failed", failedReason: "IBAN closed" });
    expect(
      (
        (await auditor.get("/api/marketplace/balances")).json().organisations as {
          tenantId: string;
          availableCents: number;
        }[]
      ).find((x) => x.tenantId === a.id)!.availableCents,
    ).toBe(4500);
    expect((await accounting.post(`/api/marketplace/payouts/${of(a.id).id}/mark`, { paid: true })).json().error).toBe(
      "payout_not_released",
    );
    r = ((await accounting.post("/api/marketplace/runs")).json() as { runs: Run[] }).runs[0]!;
    expect(of(a.id)).toMatchObject({ amountCents: 4500, status: "prepared" });
    r = ((await accounting.post(`/api/marketplace/runs/${r.id}/release`)).json() as { runs: Run[] }).runs[0]!;
    r = (
      (await accounting.post(`/api/marketplace/payouts/${of(a.id).id}/mark`, { paid: true })).json() as { runs: Run[] }
    ).runs[0]!;
    expect(of(a.id)).toMatchObject({ status: "paid", paidAt: expect.any(String) });
    const [marked] = await sql<
      { markedBy: string | null }[]
    >`select marked_by from marketplace_payouts where id = ${of(a.id).id}`;
    expect(marked!.markedBy).toBeNull();
    expect(await chainValid(a.id)).toBe(true);
    const trail = await sql<
      { action: string; actorId: string | null }[]
    >`select action, actor_id from audit_log where tenant_id = ${a.id} order by seq`;
    expect(trail.map((t) => t.action)).toEqual(
      expect.arrayContaining(["operator.payout_released", "operator.payout_failed", "operator.payout_paid"]),
    );
    expect(trail.every((t) => t.actorId === null)).toBe(true);
    const log = await sql<{ action: string }[]>`select action from admin.audit where action like 'payout_%'`;
    expect(log.map((l) => l.action)).toEqual(
      expect.arrayContaining([
        "payout_run_prepared",
        "payout_run_released",
        "payout_run_cancelled",
        "payout_paid",
        "payout_failed",
        "payout_run_exported",
      ]),
    );
  });
});
