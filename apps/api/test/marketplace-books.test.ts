// The marketplace's money, part 2: a Stripe run's transfers and the portal's runs for the other providers, the
// host's tax rates and the commission invoices, claims settled outside Academy, and the yearly sellers' report.
// Its own file beside marketplace.test.ts to keep both under the 500-line limit; the payout settings are set
// here, not taken from part 1 (the claims case uses those of the case before it). The set-up (app, database, fake Stripe, helpers) is in marketplace-setup.ts.
import { describe, expect, it } from "vitest";
import { taxIn } from "../src/marketplace-money.js";
import { FakePortal } from "./portal-worker.js";
import {
  chainValid,
  entry,
  member,
  order,
  organisation,
  payouts,
  type Run,
  sealed,
  seller,
  sql,
  STRIPE_KEY,
  transfers,
  useMarketplaceApp,
} from "./marketplace-setup.js";

// The helpers count from 1000 here: names such as "Org 12" stay apart from those of marketplace.test.ts.
useMarketplaceApp(1000);

describe("the marketplace's money", () => {
  it("pays a Stripe run by one idempotent transfer per payout against Stripe's API, books a refused one back, and leaves other providers' runs to the portal", async () => {
    const admin = await member(["admin"]);
    const accounting = await member(["accounting"]);
    await sql`update marketplace_payout_runs set status = 'cancelled' where status = 'prepared'`;
    await admin.put(
      "/api/marketplace/payouts",
      payouts({
        providers: ["stripe"],
        minimumCents: 0,
        sellerRequired: ["country"],
        statements: "organisation_invoices",
      }),
    );
    const c = await organisation();
    await seller(c.id, { country: "EE" });
    await sql`insert into organisation_payments (tenant_id, stripe_connected_account, stripe_connected_status) values (${c.id}, 'acct_conn_c', ${sql.json({ transfers: true })})`;
    await entry(c.id, {
      kind: "sale",
      orderId: await order(c, 5900, "resale"),
      gross: 5900,
      tax: 900,
      net: 5000,
      commission: 0,
      share: 5000,
    });

    let r = ((await accounting.post("/api/marketplace/runs", { provider: "stripe" })).json() as { runs: Run[] })
      .runs[0]!;
    const mine = () => r.payouts.find((p) => p.tenantId === c.id)!;
    expect(r.provider).toBe("stripe");
    expect(mine()).toMatchObject({ status: "prepared", amountCents: 5000 });
    transfers.length = 0;
    r = ((await accounting.post(`/api/marketplace/runs/${r.id}/release`)).json() as { runs: Run[] }).runs[0]!;
    expect(mine()).toMatchObject({ status: "paid" });
    const tr = transfers.find((t) => t.form.get("destination") === "acct_conn_c")!;
    expect(Object.fromEntries(tr.form)).toEqual({
      amount: "5000",
      currency: "eur",
      destination: "acct_conn_c",
      transfer_group: mine().statementNumber,
      description: mine().statementNumber,
      "metadata[academy_payout]": mine().id,
    });
    expect(tr.headers["idempotency-key"]).toBe(`payout-${mine().id}`);
    expect(tr.headers["stripe-version"]).toBe("2024-06-20");
    const [ref] = await sql<
      { ref: string; markedBy: string | null }[]
    >`select provider_transfer_id as ref, marked_by from marketplace_payouts where id = ${mine().id}`;
    expect(ref).toMatchObject({ ref: expect.stringMatching(/^tr_/), markedBy: null });
    // A run is released once: the second release finds it released and asks Stripe nothing.
    const asked = transfers.length;
    expect((await accounting.post(`/api/marketplace/runs/${r.id}/release`)).json().error).toBe(
      "payout_run_not_prepared",
    );
    expect(transfers.length).toBe(asked);

    // A transfer Stripe refuses is booked back for the next run; the key never shows.
    await entry(c.id, { kind: "adjustment", share: 700 });
    r = ((await accounting.post("/api/marketplace/runs", { provider: "stripe" })).json() as { runs: Run[] }).runs[0]!;
    const refused = await accounting.post(`/api/marketplace/runs/${r.id}/release`);
    r = (refused.json() as { runs: Run[] }).runs[0]!;
    expect(mine()).toMatchObject({ status: "failed", failedReason: expect.stringContaining("Insufficient funds") });
    expect(refused.body).not.toContain(STRIPE_KEY);
    expect(
      (
        (await accounting.get("/api/marketplace/balances")).json().organisations as {
          tenantId: string;
          availableCents: number;
        }[]
      ).find((x) => x.tenantId === c.id)!.availableCents,
    ).toBe(700);
    expect(await chainValid(c.id)).toBe(true);

    // Mollie (and Mangopay, Adyen, Viva) move money in several steps the console doesn't make: the portal releases them (payout_run_release).
    const portal = new FakePortal(sql).start();
    try {
      await admin.put(
        "/api/marketplace/payouts",
        payouts({ providers: ["mollie"], minimumCents: 0, sellerRequired: [] }),
      );
      await entry(c.id, { kind: "adjustment", share: 300 });
      r = ((await accounting.post("/api/marketplace/runs", { provider: "mollie" })).json() as { runs: Run[] }).runs[0]!;
      expect(r).toMatchObject({
        provider: "mollie",
        status: "prepared",
        releasedHere: false,
        releasedByPortal: true,
        releaseJob: null,
      });
      const before = transfers.length;
      // Another operator's release job is still waiting: no second one, and no cancelling meanwhile.
      const [other] = await sql<
        { id: string }[]
      >`insert into platform_jobs (kind, payload, requested_by) values ('payout_run_release', ${sql.json({ runId: r.id })}, 'other@example.test') returning id`;
      expect((await accounting.post(`/api/marketplace/runs/${r.id}/release`)).json().error).toBe(
        "payout_release_pending",
      );
      expect((await accounting.post(`/api/marketplace/runs/${r.id}/cancel`)).json().error).toBe(
        "payout_release_pending",
      );
      expect(((await accounting.get("/api/marketplace/runs")).json().runs as Run[])[0]).toMatchObject({
        releaseJob: { id: other!.id, status: "queued" },
      });
      await portal.finish(other!.id, { error: "mollie_not_configured", detail: "connect Mollie first" });
      // The portal releases it as its release() does: the run first, then each payout through Mollie.
      portal.on("payout_run_release", async (j) => {
        const runId = String(j.payload.runId);
        await sql`update marketplace_payout_runs set status = 'released', released_at = now() where id = ${runId} and status = 'prepared'`;
        await sql`update marketplace_payouts set status = 'released', provider_transfer_id = 'tr_mollie_1' where run_id = ${runId} and status = 'prepared'`;
        const rows =
          await sql`select id as payout_id, tenant_id, status, amount_cents, currency, provider_transfer_id as provider_reference, failed_reason from marketplace_payouts where run_id = ${runId}`;
        return { result: { runId, payouts: rows } };
      });
      const released = await accounting.post(`/api/marketplace/runs/${r.id}/release`);
      expect(released.statusCode, released.body).toBe(200);
      // Every payout of the run, as the portal reports it (here: withheld, Mollie isn't set up for the organisations).
      expect((released.json().job.result.payouts as { tenantId: string }[]).map((p) => p.tenantId)).toContain(c.id);
      expect((released.json().runs as Run[])[0]).toMatchObject({
        id: r.id,
        status: "released",
        releaseJob: { status: "done" },
        // The portal released it with nobody's name; the console's log names who asked, and it wasn't automatic.
        releasedBy: expect.stringMatching(/^Member /),
        releasedAutomatically: false,
      });
      // Released once: asking again is refused before any job.
      expect((await accounting.post(`/api/marketplace/runs/${r.id}/release`)).json().error).toBe(
        "payout_run_not_prepared",
      );
      const asked = await sql<
        { requestedBy: string }[]
      >`select requested_by from platform_jobs where kind = 'payout_run_release' and payload->>'runId' = ${r.id}`;
      expect(asked).toHaveLength(2);
      // With automatic release a Mollie run goes to the portal at once.
      await entry(c.id, { kind: "adjustment", share: 400 });
      await admin.put(
        "/api/marketplace/payouts",
        payouts({ providers: ["mollie"], minimumCents: 0, sellerRequired: [], release: "automatic" }),
      );
      const auto = (await accounting.post("/api/marketplace/runs", { provider: "mollie" })).json();
      expect(auto.job).toMatchObject({ kind: "payout_run_release", status: "done" });
      expect((auto.runs as Run[])[0]).toMatchObject({
        provider: "mollie",
        status: "released",
        releasedAutomatically: true,
      });
      expect(transfers.length).toBe(before);
      expect(
        (
          await sql`select 1 from admin.audit where action = 'payout_run_release_asked' and detail->>'automatic' = 'true'`
        ).length,
      ).toBeGreaterThan(0);
    } finally {
      portal.stop();
    }
    // A manual run with automatic release goes out at once, as in the portal.
    await admin.put("/api/marketplace/payouts", payouts({ release: "automatic", minimumCents: 0, sellerRequired: [] }));
    r = ((await accounting.post("/api/marketplace/runs", { provider: "manual" })).json() as { runs: Run[] }).runs[0]!;
    expect(r).toMatchObject({ provider: "manual", status: "released" });
    await admin.put("/api/marketplace/payouts", payouts());
  });

  it("keeps the host's tax rates and issues the commission invoice of a finished month with the portal's tax", async () => {
    const admin = await member(["admin"]);
    const auditor = await member(["auditor"]);
    const rates = [
      { country: "DE", kind: "course", rateBps: 1900 },
      { country: "*", kind: "*", rateBps: 2400, note: "Standard rate" },
    ];
    expect((await admin.put("/api/marketplace/tax-rates", { rates: [...rates, rates[0]] })).json().error).toBe(
      "tax_rate_twice",
    );
    expect(
      (await admin.put("/api/marketplace/tax-rates", { rates: [{ country: "Deutschland", kind: "*", rateBps: 1900 }] }))
        .statusCode,
    ).toBe(400);
    expect((await admin.put("/api/marketplace/tax-rates", { rates })).json().rates).toEqual([
      { country: "DE", kind: "course", rateBps: 1900, note: null },
      { country: "*", kind: "*", rateBps: 2400, note: "Standard rate" },
    ]);
    expect((await auditor.get("/api/marketplace/tax-rates")).json().rates).toHaveLength(2);
    // The portal's numbers: 19 % in 49 € is 7.82 €.
    expect(taxIn(4900, 1900)).toBe(782);
    expect(taxIn(4900, 0)).toBe(0);

    await admin.put(
      "/api/marketplace/payouts",
      payouts({
        invoicing: "academy",
        issuer: { name: "Platform Ltd", address: "Main street 1\n10111 UTC", vatNumber: "EE100000000" },
      }),
    );
    const org = await organisation();
    await seller(org.id, { country: "EE", legalName: "Kursanbieter C OÜ" });
    const o = await order(org, 4900, "agency");
    // 10 % of 49 €: 4.90 € commission, paid 40 days ago (last month or before).
    // The 15th at noon (UTC) two months back: its month is the same in UTC and in the database's zone (ADR 0018).
    const today = new Date();
    // fixed clock: the 15th at noon two months back, far from any boundary
    const midMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 2, 15, 12));
    await entry(org.id, {
      kind: "sale",
      orderId: o,
      gross: 4900,
      tax: 0,
      net: 4900,
      commission: 490,
      share: 4410,
      occurredAt: midMonth,
    });
    // fixed clock: a month the test chose, its 15th at noon, far from either boundary in any zone
    const month = midMonth.toISOString().slice(0, 7);
    // fixed clock: this month has no sales of the test's, so its invoice is unavailable on either side of a boundary
    const now = new Date().toISOString().slice(0, 7);
    expect((await admin.post(`/api/marketplace/commission-invoices/${org.id}/${now}/issue`)).json().error).toBe(
      "commission_invoice_unavailable",
    );
    // Reading never issues it: an auditor reads only what a writer issued (it takes the next number).
    expect((await auditor.get(`/api/marketplace/commission-invoices/${org.id}/${month}`)).json().error).toBe(
      "commission_invoice_unavailable",
    );
    expect((await auditor.post(`/api/marketplace/commission-invoices/${org.id}/${month}/issue`)).statusCode).toBe(403);
    expect((await sql`select 1 from marketplace_commission_invoices where tenant_id = ${org.id}`).length).toBe(0);
    const issued = (await admin.post(`/api/marketplace/commission-invoices/${org.id}/${month}/issue`)).json();
    expect(issued.number).toMatch(/^COM-\d{4}-\d{5}$/);
    const pdf = await auditor.get(`/api/marketplace/commission-invoices/${org.id}/${month}`);
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect(pdf.rawPayload.subarray(0, 4).toString()).toBe("%PDF");
    const [ci] = await sql<
      { number: string; grossCents: number; taxCents: number; rateBps: number; note: string }[]
    >`select number, gross_cents, tax_cents, rate_bps, note from marketplace_commission_invoices where tenant_id = ${org.id}`;
    // The commission is gross, its tax by the host's rate for the organisation's country (EE: the "*" rate).
    expect(ci).toMatchObject({
      number: expect.stringMatching(/^COM-\d{4}-\d{5}$/),
      grossCents: 490,
      taxCents: Math.round((490 * 2400) / 12400),
      rateBps: 2400,
      note: "Standard rate",
    });
    expect(ci!.taxCents).toBe(95);
    expect(pdf.headers["content-disposition"]).toBe(`attachment; filename="${ci!.number}.pdf"`);
    // Issued once: the same number again.
    expect((await admin.post(`/api/marketplace/commission-invoices/${org.id}/${month}/issue`)).json().number).toBe(
      issued.number,
    );
    expect((await sql`select 1 from marketplace_commission_invoices where tenant_id = ${org.id}`).length).toBe(1);
    // A sale of the month reported after its invoice: issuing again issues a corrective invoice (the portal's ADR 0552).
    const late = await order(org, 1000, "agency");
    await entry(org.id, {
      kind: "sale",
      orderId: late,
      gross: 1000,
      net: 1000,
      commission: 100,
      share: 900,
      occurredAt: midMonth,
    });
    const correction = (await admin.post(`/api/marketplace/commission-invoices/${org.id}/${month}/issue`)).json();
    expect(correction).toEqual({ number: expect.stringMatching(/^COM-\d{4}-\d{5}$/), corrects: issued.number });
    expect(correction.number).not.toBe(issued.number);
    const documents = (await auditor.get(`/api/marketplace/commission-invoices/${org.id}/${month}/documents`)).json()
      .invoices as { number: string; corrects: string | null; grossCents: number; taxCents: number }[];
    expect(documents.map((d) => [d.number, d.corrects, d.grossCents, d.taxCents])).toEqual([
      [issued.number, null, 490, 95],
      [correction.number, issued.number, 100, Math.round((100 * 2400) / 12400)],
    ]);
    const corrective = await auditor.get(
      `/api/marketplace/commission-invoices/${org.id}/${month}/${correction.number}`,
    );
    expect(corrective.rawPayload.subarray(0, 4).toString()).toBe("%PDF");
    expect(corrective.headers["content-disposition"]).toBe(`attachment; filename="${correction.number}.pdf"`);
    // The month's own invoice stays the one opened by the month; nothing more to correct: the month's number again.
    expect(
      (await auditor.get(`/api/marketplace/commission-invoices/${org.id}/${month}`)).headers["content-disposition"],
    ).toBe(`attachment; filename="${ci!.number}.pdf"`);
    expect((await admin.post(`/api/marketplace/commission-invoices/${org.id}/${month}/issue`)).json().number).toBe(
      issued.number,
    );
    expect(
      (await auditor.get(`/api/marketplace/commission-invoices/${org.id}/${month}/COM-2000-00001`)).statusCode,
    ).toBe(404);
    await admin.put("/api/marketplace/payouts", payouts());
  });

  it("shows negative balances as claims and records one settled outside Academy in the organisation's audit trail", async () => {
    const accounting = await member(["accounting"]);
    const org = await organisation();
    const o = await order(org, 5900, "resale");
    // The portal's dispute: the 50 € share and Stripe's 20 € fee taken back, 20 € below zero.
    await entry(org.id, { kind: "sale", orderId: o, gross: 5900, tax: 900, net: 5000, commission: 0, share: 5000 });
    await entry(org.id, {
      kind: "dispute",
      orderId: o,
      gross: -5900,
      tax: -900,
      net: -5000,
      commission: 0,
      share: -7000,
    });
    const claimOf = async () =>
      (
        (await accounting.get("/api/marketplace/claims")).json().claims as {
          tenantId: string;
          amountCents: number;
          overdue: boolean;
        }[]
      ).find((c) => c.tenantId === org.id);
    expect(await claimOf()).toMatchObject({ amountCents: 2000, overdue: false });
    await sql`update marketplace_entries set occurred_at = now() - interval '100 days' where tenant_id = ${org.id} and kind = 'dispute'`;
    expect(await claimOf()).toMatchObject({ overdue: true });
    const url = `/api/marketplace/claims/${org.id}/settle`;
    expect((await accounting.post(url, { amountCents: 5000, note: "too much" })).json().error).toBe(
      "claim_amount_too_high",
    );
    expect((await accounting.post(url, { amountCents: 2000, note: "x" })).statusCode).toBe(400);
    await accounting.post(url, { amountCents: 2000, note: "Transfer of 12 Nov" });
    expect(await claimOf()).toBeUndefined();
    expect((await accounting.post(url, { amountCents: 1, note: "again" })).statusCode).toBe(404);
    const [adj] = await sql<
      { shareCents: number; note: string; createdBy: string | null }[]
    >`select share_cents, note, created_by from marketplace_entries where tenant_id = ${org.id} and kind = 'adjustment'`;
    expect(adj).toEqual({ shareCents: 2000, note: "Transfer of 12 Nov", createdBy: null });
    expect(await chainValid(org.id)).toBe(true);
    const [trail] = await sql<
      { action: string; details: { operator: string; amountCents: number } }[]
    >`select action, details from audit_log where tenant_id = ${org.id} order by seq desc limit 1`;
    expect(trail).toMatchObject({ action: "operator.marketplace_claim_settled", details: { amountCents: 2000 } });
    expect(trail!.details.operator).toMatch(/@example\.test$/);
  });

  it("adds up the yearly sellers' report per quarter and gives accounting the files with tax number and IBAN", async () => {
    const admin = await member(["admin"]);
    const accounting = await member(["accounting"]);
    const auditor = await member(["auditor"]);
    await admin.put(
      "/api/marketplace/payouts",
      payouts({
        sellerRequired: ["legal_name", "address", "country", "tax_number", "iban"],
        issuer: { name: "Platform & Co Ltd", address: "Main street 1\n10111 UTC", vatNumber: "EE100000000" },
      }),
    );
    const org = await organisation();
    // The CSV names a seller by the organisation's name only; the helpers' "Org N" repeats across the test files
    // that share this database, so this one gets a name no other organisation has.
    await sql`update tenants set name = ${`Seller report ${org.id}`} where id = ${org.id}`;
    await seller(org.id, {
      legalName: "Kursanbieter B OÜ",
      addressLine1: "Pikk 1",
      postalCode: "10123",
      city: "Example City",
      country: "EE",
      taxNumber: "87654321",
      iban: "EE382200221020145685",
    });
    // 49 € with 9 € tax: commission 5.50 €, share 34.50 €; then half refunded.
    const o = await order(org, 4900, "resale");
    await entry(org.id, { kind: "sale", orderId: o, gross: 4900, tax: 900, net: 4000, commission: 550, share: 3450 });
    await entry(org.id, {
      kind: "refund",
      orderId: o,
      gross: -2450,
      tax: -450,
      net: -2000,
      commission: -275,
      share: -1725,
    });

    // The year and quarter of the entries as the report counts them, in the database (ADR 0018).
    const [when] = await sql<{ year: number; quarter: number }[]>`
      -- fixed clock: the year and quarter of the entries themselves, as the report groups them
      select extract(year from max(occurred_at))::int as year, extract(quarter from max(occurred_at))::int as quarter
      from marketplace_entries where tenant_id = ${org.id}`;
    const year = when!.year;
    const q = when!.quarter - 1;
    const report = (await auditor.get(`/api/marketplace/seller-report?year=${year}`)).json() as {
      sellers: { tenantId: string; name: string; quarters: unknown[]; missing: string[] }[];
    };
    const row = report.sellers.find((s) => s.tenantId === org.id)!;
    expect(row).toMatchObject({
      legalName: "Kursanbieter B OÜ",
      country: "EE",
      missing: [],
      taxNumberHint: "…4321",
      ibanHint: "…5685",
      currency: "eur",
    });
    expect(row).not.toHaveProperty("taxNumber");
    expect(row.quarters[q]).toEqual({
      grossCents: 2450,
      taxCents: 450,
      feesCents: 275,
      considerationCents: 1725,
      activities: 1,
    });
    expect(JSON.stringify(report)).not.toContain("87654321");
    expect(
      (
        (await auditor.get(`/api/marketplace/seller-report?year=${year - 1}`)).json() as {
          sellers: { tenantId: string }[];
        }
      ).sellers.find((s) => s.tenantId === org.id),
    ).toBeUndefined();

    const csv = await accounting.get(`/api/marketplace/seller-report.csv?year=${year}`);
    expect(csv.headers["content-type"]).toContain("text/csv");
    const line = csv.body.split("\n").find((l) => l.split(";")[1] === row.name)!;
    expect(line).toContain(`${year};${row.name};Kursanbieter B OÜ;EE;87654321;;;EE382200221020145685;EUR`);
    expect(line).toContain("24.50;17.25;2.75;4.50;1");
    const xml = await accounting.get(`/api/marketplace/seller-report.xml?year=${year}`);
    expect(xml.statusCode).toBe(200);
    expect(xml.body).toContain('xmlns:dpi="urn:oecd:ties:dpi:v1"');
    expect(xml.body).toContain("<dpi:TransmittingCountry>EE</dpi:TransmittingCountry>");
    expect(xml.body).toContain("<dpi:Name>Platform &amp; Co Ltd</dpi:Name>");
    expect(xml.body).toContain('<dpi:TIN issuedBy="EE">87654321</dpi:TIN>');
    expect(xml.body).toContain("Pikk 1, 10123 Example City");
    expect(xml.body).toContain('<dpi:Identifier AccountNumberType="IBAN">EE382200221020145685</dpi:Identifier>');
    expect(xml.body).toContain(`<dpi:ConsQ${q + 1} currCode="EUR">17</dpi:ConsQ${q + 1}>`);
    expect(xml.body).toContain(`<dpi:NumbQ${q + 1}>1</dpi:NumbQ${q + 1}>`);
    expect(
      (await sql`select 1 from admin.audit where action = 'seller_report_exported'`).length,
    ).toBeGreaterThanOrEqual(2);

    // An organisation whose data key is in its own key service: the console calls no such service, so it makes no file.
    const byok = await organisation();
    await sql`insert into marketplace_sellers (tenant_id, legal_name, iban) values (${byok.id}, 'Own key OÜ', ${await sealed(byok.id, "marketplace_sellers.iban", "DE89370400440532013000", "external")})`;
    await entry(byok.id, {
      kind: "sale",
      orderId: await order(byok, 1000, "resale"),
      gross: 1000,
      net: 1000,
      share: 1000,
    });
    expect((await accounting.get(`/api/marketplace/seller-report.csv?year=${year}`)).json().error).toBe(
      "seller_copy_missing",
    );
    await sql`delete from marketplace_entries where tenant_id = ${byok.id}`;
    await admin.put("/api/marketplace/payouts", payouts());
  });
});
