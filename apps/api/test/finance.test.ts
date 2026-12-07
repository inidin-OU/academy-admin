// The platform's finance area: who reads and acts, the payment providers' connections (Stripe, Mollie, Mangopay,
// Adyen, Viva), the bookkeeping CSV's cells and the payments ledger. Vouchers, prices and Pro are in
// finance-prices.test.ts; the set-up (app, database, fake providers, helpers) is in finance-setup.ts.
import { describe, expect, it } from "vitest";
import { openSecret } from "../src/org-audit.js";
import { csvCell } from "../src/finance.js";
import {
  ADYEN,
  asked,
  consoleKey,
  MANGOPAY,
  member,
  MOLLIE_APP,
  MOLLIE_KEY,
  PORTAL,
  READS,
  secretsIn,
  sql,
  STRIPE_KEY,
  useFinanceApp,
  VIVA_ISV,
  VIVA_MARKET,
  WHSEC,
} from "./finance-setup.js";

/** Stripe Tax in the fake account: set up, or missing its head office. */
let taxReady = true;
// The fake Stripe in finance-setup.ts reads this switch; the Stripe case turns it off and on again.
useFinanceApp(() => taxReady);

describe("the platform's finance area", () => {
  it("lets admins and accounting act, auditors read and support nothing", async () => {
    const support = await member(["support"]);
    const auditor = await member(["auditor"]);
    const accounting = await member(["accounting"]);
    for (const url of READS) expect((await support.get(url)).statusCode, url).toBe(403);
    for (const url of READS) expect((await auditor.get(url)).statusCode, url).toBe(200);
    expect((await auditor.put("/api/finance/stripe", { secretKey: STRIPE_KEY, webhookSecret: WHSEC })).statusCode).toBe(
      403,
    );
    expect((await auditor.put("/api/finance/mollie", { apiKey: MOLLIE_KEY })).statusCode).toBe(403);
    expect((await auditor.post("/api/finance/backfill")).statusCode).toBe(403);
    expect((await auditor.post("/api/vouchers", { percentOff: 10 })).statusCode).toBe(403);
    expect((await auditor.put("/api/pricing", {})).statusCode).toBe(403);
    expect(
      (await auditor.put("/api/premium", { monthCents: 2490, yearCents: null, trialDays: 14, termsUrl: null }))
        .statusCode,
    ).toBe(403);
    expect((await support.del("/api/finance/stripe")).statusCode).toBe(403);
    expect(asked).toEqual([]);
    // Without the master key nothing is sealed, and no provider is asked.
    expect(
      (await accounting.keyless.put("/api/finance/stripe", { secretKey: STRIPE_KEY, webhookSecret: WHSEC })).json()
        .error,
    ).toBe("no_console_key");
    expect(
      (
        await accounting.keyless.put("/api/finance/adyen", {
          live: false,
          merchantAccount: "Academy",
          balancePlatform: "BP1",
          liableBalanceAccount: "BA00000000000001",
          ...ADYEN,
        })
      ).json().error,
    ).toBe("no_console_key");
    expect(asked).toEqual([]);
    expect((await accounting.get("/api/finance/stripe")).json()).toMatchObject({
      configured: false,
      account: null,
      webhookUrl: `${PORTAL}/v1/payments/stripe/webhook`,
    });
  });

  it("connects Stripe as the portal opens it, never shows the keys, completes the webhook and reads past payments", async () => {
    const accounting = await member(["accounting"]);
    const refused = await accounting.put("/api/finance/stripe", {
      secretKey: "sk_test_wrong0123456789",
      webhookSecret: WHSEC,
    });
    expect(refused.json().error).toBe("stripe_key_invalid");
    expect(refused.body).not.toContain("wrong0123456789");
    const saved = await accounting.put("/api/finance/stripe", {
      secretKey: STRIPE_KEY,
      webhookSecret: WHSEC,
      automaticTax: true,
    });
    expect(saved.json()).toEqual({ ok: true, account: { id: "acct_1", name: "Academy Ltd" } });
    // The portal's PlatformStripe.refresh: raw sealed bytes, opened with the console's key.
    const [row] = await sql<
      { secretKey: Buffer; webhookSecret: Buffer; keyHint: string; livemode: boolean; updatedBy: string | null }[]
    >`select secret_key, webhook_secret, key_hint, livemode, updated_by from platform_stripe`;
    expect(openSecret(consoleKey, row!.secretKey)).toBe(STRIPE_KEY);
    expect(openSecret(consoleKey, row!.webhookSecret)).toBe(WHSEC);
    expect(row).toMatchObject({ keyHint: "sk_test_…cdef", livemode: false, updatedBy: null });
    // The endpoint that points at the portal got the events it lacked.
    const added = asked.find((a) => a.method === "POST" && a.path === "/v1/webhook_endpoints/we_1")!;
    expect(new URLSearchParams(added.body).getAll("enabled_events[1]")).toEqual(["checkout.session.completed"]);
    const status = await accounting.get("/api/finance/stripe");
    expect(secretsIn(status.body)).toEqual([]);
    expect(status.json()).toMatchObject({
      configured: true,
      live: false,
      automaticTax: true,
      invoices: false,
      account: { keyHint: "sk_test_…cdef" },
      webhook: { found: true, error: false },
    });
    expect(status.json().tax).toEqual({ active: true, missing: [] });
    // Without Stripe Tax set up, automatic tax would make Stripe refuse every Checkout: it can't be switched on (portal ADR 0419).
    taxReady = false;
    const blocked = await accounting.put("/api/finance/stripe", { automaticTax: true, invoices: false });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json()).toMatchObject({ error: "stripe_tax_not_ready" });
    expect(blocked.json().message).toContain("head office");
    expect(
      (
        await accounting.put("/api/finance/stripe", { secretKey: STRIPE_KEY, webhookSecret: WHSEC, automaticTax: true })
      ).json().error,
    ).toBe("stripe_tax_not_ready");
    // Already on (as before this check), the page shows it.
    expect((await accounting.get("/api/finance/stripe")).json()).toMatchObject({
      automaticTax: true,
      tax: { active: false, missing: ["head_office"] },
    });
    taxReady = true;
    // Options only keep the keys.
    expect((await accounting.put("/api/finance/stripe", { automaticTax: false, invoices: true })).json()).toEqual({
      ok: true,
    });
    expect(
      openSecret(
        consoleKey,
        (await sql<{ secretKey: Buffer }[]>`select secret_key from platform_stripe`)[0]!.secretKey,
      ),
    ).toBe(STRIPE_KEY);
    expect(
      (await accounting.put("/api/finance/stripe/connect", { connectWebhookSecret: "whsec_connect0123456789" })).json(),
    ).toEqual({ ok: true });
    const [c] = await sql<{ connectWebhookSecret: Buffer }[]>`select connect_webhook_secret from platform_stripe`;
    expect(openSecret(consoleKey, c!.connectWebhookSecret)).toBe("whsec_connect0123456789");
    expect((await accounting.get("/api/finance/stripe")).json().connect).toMatchObject({
      configured: true,
      webhookUrl: `${PORTAL}/v1/payments/stripe/connect-webhook`,
    });

    await sql`delete from platform_payments where stripe_id in ('in_1', 'cs_1')`;
    const back = await accounting.post("/api/finance/backfill");
    // The invoice has no subscription and no order behind it: the portal skips it too.
    expect(back.json()).toEqual({ invoices: 1, sessions: 1, recorded: 1 });
    const [pay] = await sql<
      {
        kind: string;
        amountCents: number;
        taxCents: number;
        refundedCents: number;
        status: string;
        customerEmail: string;
      }[]
    >`
      select kind, amount_cents, tax_cents, refunded_cents, status, customer_email from platform_payments where stripe_id = 'cs_1'`;
    expect(pay).toEqual({
      kind: "other",
      amountCents: 1690,
      taxCents: 293,
      refundedCents: 500,
      status: "paid",
      customerEmail: "buyer@example.test",
    });
    expect((await accounting.del("/api/finance/stripe")).json()).toEqual({ ok: true });
    expect((await accounting.del("/api/finance/stripe")).statusCode).toBe(404);
  });

  it("connects Mollie, Mangopay, Adyen and Viva, sealed, checked and their webhooks pointed at the portal", async () => {
    const admin = await member(["admin"]);
    // Mollie: the key, then the OAuth app alone.
    expect((await admin.put("/api/finance/mollie", { app: MOLLIE_APP })).json().error).toBe("mollie_not_configured");
    expect((await admin.put("/api/finance/mollie", { apiKey: "test_wrong0123456789abcdefghij" })).json().error).toBe(
      "mollie_key_invalid",
    );
    const mollie = await admin.put("/api/finance/mollie", { apiKey: MOLLIE_KEY });
    expect(mollie.json()).toMatchObject({
      configured: true,
      testmode: true,
      account: { organizationId: "org_1", keyHint: "test_go…ghij" },
      app: null,
      redirectUri: `${PORTAL}/v1/payments/mollie/oauth`,
    });
    expect((await admin.put("/api/finance/mollie", { app: MOLLIE_APP })).json().app).toEqual({
      clientId: MOLLIE_APP.clientId,
    });
    const [m] = await sql<
      { apiKey: Buffer; clientSecret: Buffer }[]
    >`select api_key, client_secret from platform_mollie`;
    expect([openSecret(consoleKey, m!.apiKey), openSecret(consoleKey, m!.clientSecret)]).toEqual([
      MOLLIE_KEY,
      MOLLIE_APP.clientSecret,
    ]);

    // Mangopay: one token for the check and the hooks; the old hook moved, the others made.
    expect(
      (
        await admin.put("/api/finance/mangopay", { ...MANGOPAY, apiKey: "mangopay-wrong-key-012345", sandbox: true })
      ).json().error,
    ).toBe("mangopay_key_invalid");
    asked.length = 0;
    const mp = await admin.put("/api/finance/mangopay", { ...MANGOPAY, sandbox: true, hookEmail: "ops@example.test" });
    expect(mp.json()).toMatchObject({
      configured: true,
      sandbox: true,
      account: { clientId: MANGOPAY.clientId, keyHint: "…6789" },
      hooks: { needed: 15, missing: [] },
      webhookUrl: `${PORTAL}/v1/payments/mangopay/webhook`,
    });
    expect(asked.filter((a) => a.path === "/v2.01/oauth/token")).toHaveLength(1);
    expect(asked.find((a) => a.method === "PUT")?.body).toBe(
      JSON.stringify({ Url: `${PORTAL}/v1/payments/mangopay/webhook`, Status: "ENABLED" }),
    );
    expect(JSON.parse(asked.find((a) => a.method === "POST" && a.path.endsWith("/hooks"))!.body)).toMatchObject({
      Url: `${PORTAL}/v1/payments/mangopay/webhook`,
      Tag: "academy",
      Email: "ops@example.test",
    });
    const [mrow] = await sql<
      { apiKey: Buffer; hooks: Record<string, string> }[]
    >`select api_key, hooks from platform_mangopay`;
    expect(openSecret(consoleKey, mrow!.apiKey)).toBe(MANGOPAY.apiKey);
    expect(mrow!.hooks.PAYIN_NORMAL_SUCCEEDED).toBe("h1");
    expect((await admin.post("/api/finance/mangopay/hooks")).statusCode).toBe(200);

    // Adyen: a refused key is named, the others sealed with the HMAC keys.
    const adyen = {
      live: false,
      merchantAccount: "AcademyECOM",
      balancePlatform: "AcademyBP",
      liableBalanceAccount: "BA00000000000001",
      ...ADYEN,
      hmacKey: "A1".repeat(32),
    };
    const lem = await admin.put("/api/finance/adyen", { ...adyen, lemKey: "adyen-lem-wrong-0123456789" });
    expect(lem.json()).toMatchObject({
      error: "adyen_key_invalid",
      message: "Adyen did not accept the Legal Entity Management key",
    });
    const ad = await admin.put("/api/finance/adyen", adyen);
    expect(ad.json()).toMatchObject({
      configured: true,
      live: false,
      hmac: { standard: true, platform: false },
      account: { keyHint: "…6789" },
      platformWebhookUrl: `${PORTAL}/v1/payments/adyen/platform-webhook`,
    });
    const [arow] = await sql<
      { checkoutKey: Buffer; platformKey: Buffer; lemKey: Buffer; hmacKey: Buffer; platformHmacKey: Buffer | null }[]
    >`select checkout_key, platform_key, lem_key, hmac_key, platform_hmac_key from platform_adyen`;
    expect(
      [arow!.checkoutKey, arow!.platformKey, arow!.lemKey, arow!.hmacKey].map((b) => openSecret(consoleKey, b)),
    ).toEqual([ADYEN.checkoutKey, ADYEN.platformKey, ADYEN.lemKey, "A1".repeat(32)]);
    expect(arow!.platformHmacKey).toBeNull();

    // Viva: both accounts checked, the ISV webhooks registered for the portal's address.
    const viva = {
      live: false,
      partnerName: "Academy",
      logoUrl: "https://academy.test/logo.png",
      marketplace: VIVA_MARKET,
      isv: VIVA_ISV,
    };
    expect(
      (
        await admin.put("/api/finance/viva", { ...viva, marketplace: { ...VIVA_MARKET, apiKey: "viva-wrong-api-key" } })
      ).json().error,
    ).toBe("viva_key_invalid");
    asked.length = 0;
    const vv = await admin.put("/api/finance/viva", viva);
    expect(vv.json()).toMatchObject({
      configured: true,
      marketplace: true,
      isv: true,
      isvWebhooks: true,
      isvWebhookUrl: `${PORTAL}/v1/payments/viva/isv-webhook`,
      account: { keyHint: "…0123" },
    });
    expect(asked.filter((a) => a.path === "/isv/v1/webhooks").map((a) => JSON.parse(a.body).eventTypeId)).toEqual([
      1796, 1797, 8193, 8194,
    ]);
    const [vrow] = await sql<
      { apiKey: Buffer; clientSecret: Buffer; isvClientSecret: Buffer; resellerKey: Buffer }[]
    >`select api_key, client_secret, isv_client_secret, reseller_key from platform_viva`;
    expect(
      [vrow!.apiKey, vrow!.clientSecret, vrow!.isvClientSecret, vrow!.resellerKey].map((b) =>
        openSecret(consoleKey, b),
      ),
    ).toEqual([VIVA_MARKET.apiKey, VIVA_MARKET.clientSecret, VIVA_ISV.clientSecret, VIVA_ISV.resellerKey]);
    expect((await admin.post("/api/finance/viva/hooks")).json().isvWebhooks).toBe(true);

    for (const p of ["mollie", "mangopay", "adyen", "viva"])
      expect(secretsIn((await admin.get(`/api/finance/${p}`)).body), p).toEqual([]);
    for (const p of ["mollie", "mangopay", "adyen", "viva"])
      expect((await admin.del(`/api/finance/${p}`)).json()).toEqual({ ok: true });
    const [audited] = await sql<
      { actions: string[] }[]
    >`select array_agg(action order by id) as actions from admin.audit where action like 'platform_%'`;
    const actions = audited!.actions;
    expect(actions).toEqual(
      expect.arrayContaining([
        "platform_mollie_connected",
        "platform_mollie_app_saved",
        "platform_mangopay_connected",
        "platform_adyen_connected",
        "platform_viva_connected",
        "platform_viva_removed",
      ]),
    );
    expect(secretsIn(JSON.stringify(await sql`select detail from admin.audit`))).toEqual([]);
  });
});

describe("the bookkeeping CSV's cells", () => {
  it("defuses formulas, also behind a tab, a CR or spaces, and quotes CR like a line break", () => {
    for (const v of ["=1+1", "+1+1", "-1+1", "@SUM(1)", "\t=1+1", "\r=1+1", "  =1+1", "\t", "\rx"])
      expect(csvCell(v).replace(/^"/, ""), JSON.stringify(v)).toMatch(/^'/);
    expect(csvCell("\r=1+1")).toBe(`"'\r=1+1"`);
    expect(csvCell("a\rb")).toBe(`"a\rb"`);
    expect(csvCell("Bea Smith")).toBe("Bea Smith");
    expect(csvCell("12.50")).toBe("12.50");
  });
});

describe("the payments ledger", () => {
  it("lists, sums and exports the payments for the books, in cents as the portal does", async () => {
    const auditor = await member(["auditor"]);
    await sql`delete from platform_payments`;
    const [acc] = await sql<
      { id: string }[]
    >`insert into accounts (email, name) values (${`buyer${Date.now()}@example.test`}, 'Bea; "B"') returning id`;
    await sql`insert into platform_payments (stripe_id, kind, account_id, description, amount_cents, tax_cents, refunded_cents, currency, status, live, occurred_at)
      values ('in_csv', 'premium', ${acc!.id}, '=SUM(A1)', 2490, 432, 1001, 'eur', 'paid', true, '2026-11-03T10:00:00Z'),
             ('in_failed', 'course_feature', ${acc!.id}, '', 999, 0, 0, 'eur', 'failed', true, '2026-11-02T10:00:00Z')`;
    const list = (await auditor.get("/api/finance/payments?kind=premium")).json();
    expect(list).toMatchObject({
      total: 1,
      netCents: 1489,
      payments: [{ stripeId: "in_csv", amountCents: 2490, refundedCents: 1001, customerName: 'Bea; "B"' }],
    });
    const customer = (await auditor.get(`/api/finance/customers/${acc!.id}`)).json();
    expect(customer.customer).toMatchObject({ paidCents: 1489, openCents: 0, purchases: 0 });

    const csv = await auditor.get("/api/finance/payments.csv");
    expect(csv.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(csv.headers["content-disposition"]).toBe('attachment; filename="platform-payments.csv"');
    const lines = csv.body.split("\n");
    expect(lines[0]).toBe(
      "﻿date;kind;status;customer;email;organisation;description;amount;tax;refunded;net;currency;stripe_id;invoice;sale_model;commission;organisation_share",
    );
    // Oldest first; a failed payment nets nothing; a name with ; and " quoted; a formula defused.
    expect(lines[1]).toMatch(
      /^2026-11-02;course_feature;failed;"Bea; ""B""";buyer\d+@example\.test;;;9\.99;0\.00;0\.00;0\.00;EUR;in_failed;;;;$/,
    );
    expect(lines[2]).toMatch(
      /^2026-11-03;premium;paid;"Bea; ""B""";buyer\d+@example\.test;;'=SUM\(A1\);24\.90;4\.32;10\.01;14\.89;EUR;in_csv;;;;$/,
    );
    expect(lines[3]).toBe("");
    const [audit] = await sql<
      { detail: { rows: number } }[]
    >`select detail from admin.audit where action = 'finance_exported' order by id desc limit 1`;
    expect(audit!.detail.rows).toBe(2);
    const overview = (await auditor.get("/api/finance/overview")).json();
    expect(overview).toMatchObject({
      currency: "eur",
      failedLast30Days: expect.any(Object),
      latest: expect.any(Array),
    });
  });
});
