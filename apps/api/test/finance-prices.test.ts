// Vouchers, prices and Pro in the platform's finance area: vouchers the portal redeems, plans and their
// features, prices and Pro's settings, the organisations' plans and the cancellations. Its own file beside
// finance.test.ts to keep both under the 500-line limit; the set-up (app, database, helpers) is in
// finance-setup.ts.
import { describe, expect, it } from "vitest";
import postgres from "postgres";
import { translationPrices } from "../src/kits-store.js";
import { effectivePlans } from "../src/billing.js";
import { COSTS, db, member, QUOTAS, sql, useFinanceApp } from "./finance-setup.js";

useFinanceApp();

/** The portal's platformVoucherFor: the query and checks a code goes through when someone redeems it. */
async function portalRedeems(
  code: string,
  p: { kind: string; amountCents: number; currency: string; accountId: string | null; tenantId: string | null },
) {
  const counted = sql`(r.way = 'later' or case r.kind
    when 'premium' then exists (select 1 from premium_subscriptions t where t.id = r.target_id and (t.status not in ('pending', 'expired') or t.created_at > now() - interval '1 hour'))
    else false end)`;
  const [v] = await sql<
    {
      id: string;
      accountId: string | null;
      tenantId: string | null;
      revokedAt: Date | null;
      validUntil: Date | null;
      maxRedemptions: number | null;
      appliesTo: string;
      amountOffCents: number | null;
      percentOff: number | null;
      currency: string | null;
      redeemed: number;
      mine: number;
    }[]
  >`
    select v.*,
      (select count(*) from platform_voucher_redemptions r where r.voucher_id = v.id and ${counted})::int as redeemed,
      (select count(*) from platform_voucher_redemptions r where r.voucher_id = v.id and ${counted}
        and ${p.tenantId ? sql`r.tenant_id = ${p.tenantId}` : sql`r.account_id = ${p.accountId}`})::int as mine
    from platform_vouchers v where v.code = ${code.trim().toUpperCase()}`;
  const forSomeoneElse =
    v && ((v.accountId && v.accountId !== p.accountId) || (v.tenantId && v.tenantId !== p.tenantId));
  if (!v || v.revokedAt || forSomeoneElse) return "voucher_invalid";
  if (v.validUntil && v.validUntil.getTime() < Date.now()) return "voucher_expired";
  if (v.mine > 0) return "voucher_redeemed";
  if (v.maxRedemptions !== null && v.redeemed >= v.maxRedemptions) return "voucher_used_up";
  if (v.appliesTo !== "all" && v.appliesTo !== p.kind) return "voucher_not_for_this";
  if (v.amountOffCents !== null && v.currency !== p.currency) return "voucher_currency";
  return {
    voucherId: v.id,
    discountCents:
      v.percentOff !== null
        ? Math.floor((p.amountCents * v.percentOff) / 100)
        : Math.min(v.amountOffCents!, p.amountCents),
  };
}

describe("vouchers, prices and Pro", () => {
  it("issues and revokes vouchers the portal redeems", async () => {
    const accounting = await member(["accounting"]);
    const [learner] = await sql<
      { id: string; email: string }[]
    >`insert into accounts (email, name) values (${`learner${Date.now()}@example.test`}, 'Lea') returning id, email`;
    const code = `PRO-${Date.now().toString(36).toUpperCase()}`;
    const made = await accounting.post("/api/vouchers", {
      code: code.toLowerCase(),
      percentOff: 15,
      appliesTo: "premium",
      duration: "months",
      durationMonths: 3,
    });
    expect(made.statusCode).toBe(201);
    expect(made.json().voucher).toMatchObject({
      code,
      percentOff: 15,
      appliesTo: "premium",
      duration: "months",
      durationMonths: 3,
      maxRedemptions: null,
      redeemed: 0,
      active: true,
    });
    expect((await accounting.post("/api/vouchers", { code, percentOff: 5 })).json().error).toBe("voucher_code_taken");
    // 15 % of an explicit synthetic transaction, rounded down to whole cents.
    expect(
      await portalRedeems(code, {
        kind: "premium",
        amountCents: 2490,
        currency: "eur",
        accountId: learner!.id,
        tenantId: null,
      }),
    ).toMatchObject({ discountCents: 373 });
    expect(
      await portalRedeems(code, {
        kind: "course_request",
        amountCents: 999,
        currency: "eur",
        accountId: learner!.id,
        tenantId: null,
      }),
    ).toBe("voucher_not_for_this");

    const own = await accounting.post("/api/vouchers", {
      amountOffCents: 500,
      currency: "eur",
      learnerEmail: learner!.email.toUpperCase(),
    });
    expect(own.json().voucher).toMatchObject({
      amountOffCents: 500,
      currency: "eur",
      appliesTo: "all",
      maxRedemptions: 1,
      learner: { id: learner!.id, name: "Lea" },
    });
    expect(own.json().voucher.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(
      await portalRedeems(own.json().voucher.code, {
        kind: "premium",
        amountCents: 300,
        currency: "eur",
        accountId: learner!.id,
        tenantId: null,
      }),
    ).toMatchObject({ discountCents: 300 });
    expect(
      await portalRedeems(own.json().voucher.code, {
        kind: "premium",
        amountCents: 2490,
        currency: "eur",
        accountId: null,
        tenantId: null,
      }),
    ).toBe("voucher_invalid");
    expect(
      (
        await accounting.post("/api/vouchers", {
          percentOff: 10,
          learnerEmail: learner!.email,
          appliesTo: "organisation_plan",
        })
      ).json().error,
    ).toBe("voucher_audience");
    expect(
      (await accounting.post("/api/vouchers", { percentOff: 10, amountOffCents: 100, currency: "eur" })).json().error,
    ).toBe("validation_failed");

    const revoked = await accounting.post(`/api/vouchers/${made.json().voucher.id}/revoke`);
    expect(revoked.json().voucher).toMatchObject({ active: false, revokedAt: expect.any(String) });
    expect(
      await portalRedeems(code, {
        kind: "premium",
        amountCents: 2490,
        currency: "eur",
        accountId: learner!.id,
        tenantId: null,
      }),
    ).toBe("voucher_invalid");
    expect((await accounting.post(`/api/vouchers/${made.json().voucher.id}/revoke`)).statusCode).toBe(404);
    const [row] = await sql<
      { createdBy: string | null }[]
    >`select created_by from platform_vouchers where code = ${code}`;
    expect(row!.createdBy).toBeNull();
  });

  it("switches a plan's features where the portal reads them, with an entry of their own (the portal's ADR 0370)", async () => {
    const admin = await member(["admin"]);
    await sql`update pricing_plans set features = '{}' where key = 'pro'`;
    const before = (await admin.get("/api/pricing")).json();
    expect(before.plans.find((p: { key: string }) => p.key === "pro").features).toEqual([]);
    const plan = {
      monthlyCents: 19900,
      yearlyCents: 199000,
      learners: 100,
      extraLearnersCents: 12900,
      supportMinutes: 20,
      baseShareCents: 0,
      quotas: QUOTAS,
      published: false,
    };
    const on = await admin.put("/api/pricing", { plans: { pro: { ...plan, features: ["own_mascot"] } } });
    expect(on.statusCode, on.body).toBe(200);
    expect(on.json().plans.find((p: { key: string }) => p.key === "pro").features).toEqual(["own_mascot"]);
    const [row] = await sql<{ features: string[] }[]>`select features from pricing_plans where key = 'pro'`;
    expect(row!.features).toEqual(["own_mascot"]);
    const [entry] = await db.admin<
      { detail: Record<string, unknown> }[]
    >`select detail from admin.audit where action = 'plan_features_changed' order by at desc, id desc limit 1`;
    expect(entry!.detail).toEqual({ plan: "pro", from: [], to: ["own_mascot"] });
    // Left out: unchanged, and no entry; an unknown feature is refused.
    await admin.put("/api/pricing", { plans: { pro: plan } });
    expect(
      (await sql<{ features: string[] }[]>`select features from pricing_plans where key = 'pro'`)[0]!.features,
    ).toEqual(["own_mascot"]);
    expect((await db.admin`select 1 from admin.audit where action = 'plan_features_changed'`).length).toBe(1);
    expect(
      (await admin.put("/api/pricing", { plans: { pro: { ...plan, features: ["free_lunch"] } } })).json().error,
    ).toBe("validation_failed");
    expect(
      (await admin.put("/api/pricing", { plans: { pro: { ...plan, features: [] } } }))
        .json()
        .plans.find((p: { key: string }) => p.key === "pro").features,
    ).toEqual([]);
    const auditor = await member(["auditor"]);
    expect(
      (await auditor.put("/api/pricing", { plans: { pro: { ...plan, features: ["own_mascot"] } } })).statusCode,
    ).toBe(403);
  });

  it("saves prices, plans and Pro's settings where the portal reads them", async () => {
    const admin = await member(["admin"]);
    const before = (await admin.get("/api/pricing")).json();
    // The factory's two translation prices: the portal's seeded values while the table lacks them.
    expect(before.costs).toEqual({
      ...Object.fromEntries(Object.keys(COSTS).map((key) => [key, 0])),
      translationCheckPerMillionChars: 0,
      languageAdaptPerMillionChars: 0,
    });
    const plan = {
      monthlyCents: 69900,
      yearlyCents: 699000,
      learners: 250,
      extraLearnersCents: 9900,
      supportMinutes: 60,
      baseShareCents: 500,
      quotas: QUOTAS,
      published: true,
    };
    const courses = {
      sizes: {
        short: { cents: 1690, points: 10 },
        medium: { cents: 2290, points: 20 },
        long: { cents: 4490, points: 40 },
      },
      pointsMonth: 40,
      discountPercent: 10,
    };
    const saved = await admin.put("/api/pricing", {
      plans: { business: plan },
      costs: { ...COSTS, deeplPerMillionChars: 22.5 },
      learner: {
        aiDailyRequests: 60,
        aiDailyBudgetEur: 75.5,
        monthCents: 2490,
        yearCents: 19900,
        trialDays: 7,
        voiceMinutesPro: 45,
      },
      courses,
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().plans.find((p: { key: string }) => p.key === "business")).toMatchObject({
      ...plan,
      currency: "eur",
    });
    expect(saved.json().learner).toMatchObject({ aiDailyRequests: 60, aiDailyBudgetEur: 75.5, voiceMinutesPro: 45 });
    // The portal's reads: its plan quotas, its AI limits and voice minutes, its course prices, its DeepL price.
    const [p] = await sql<
      { learners: number; quotas: unknown; published: boolean; updatedBy: string | null }[]
    >`select learners, quotas, published, updated_by from pricing_plans where key = 'business'`;
    expect(p).toEqual({ learners: 250, quotas: QUOTAS, published: true, updatedBy: null });
    const [s] = await sql<
      {
        aiDailyRequests: number;
        aiDailyBudgetEur: string;
        free: number;
        pro: number;
        coursePrices: unknown;
        trialDays: number;
      }[]
    >`
      select ai_daily_requests, ai_daily_budget_eur, voice_minutes_free as free, voice_minutes_pro as pro, course_prices, trial_days from premium_settings`;
    expect({ ...s, aiDailyBudgetEur: Number(s!.aiDailyBudgetEur) }).toEqual({
      aiDailyRequests: 60,
      aiDailyBudgetEur: 75.5,
      free: 0,
      pro: 45,
      coursePrices: courses.sizes,
      trialDays: 7,
    });
    const [d] = await sql<
      { price: string }[]
    >`select costs->>'deeplPerMillionChars' as price from pricing_costs limit 1`;
    expect(Number(d!.price)).toBe(22.5);
    expect((await admin.put("/api/pricing", { costs: { ...COSTS, buffer: -1 } })).json().error).toBe(
      "validation_failed",
    );
    // One price table for portal and console: the factory's prices are saved there, and a save without
    // them (or with a key the console doesn't know) leaves what the table holds.
    await sql`update pricing_costs set costs = costs || '{"portalOnlyKey": 1}'::jsonb`;
    expect(
      (
        await admin.put("/api/pricing", {
          costs: { ...COSTS, translationCheckPerMillionChars: 4, languageAdaptPerMillionChars: 15 },
        })
      ).statusCode,
    ).toBe(200);
    expect((await admin.put("/api/pricing", { costs: { ...COSTS, deeplPerMillionChars: 22.5 } })).statusCode).toBe(200);
    const [kept] = await sql<{ costs: Record<string, number> }[]>`select costs from pricing_costs limit 1`;
    expect(kept!.costs).toMatchObject({
      translationCheckPerMillionChars: 4,
      languageAdaptPerMillionChars: 15,
      portalOnlyKey: 1,
      deeplPerMillionChars: 22.5,
    });
    expect((await admin.get("/api/pricing")).json().costs).toMatchObject({
      translationCheckPerMillionChars: 4,
      languageAdaptPerMillionChars: 15,
    });
    expect(await translationPrices(sql)).toEqual({ deepl: 22.5, check: 4, adapt: 15 });
    await sql`update pricing_costs set costs = costs - 'portalOnlyKey' - 'translationCheckPerMillionChars' - 'languageAdaptPerMillionChars'`;
    expect(await translationPrices(sql)).toEqual({ deepl: 22.5, check: 0, adapt: 0 });

    const pro = await admin.put("/api/premium", {
      monthCents: 2590,
      yearCents: null,
      trialDays: 14,
      termsUrl: "https://academy.test/terms",
    });
    expect(pro.json()).toMatchObject({
      monthCents: 2590,
      yearCents: null,
      currency: "eur",
      trialDays: 14,
      termsUrl: "https://academy.test/terms",
      stripe: false,
      webhook: null,
    });
    expect(
      (
        await admin.put("/api/premium", {
          monthCents: 2590,
          yearCents: null,
          trialDays: 14,
          termsUrl: "http://academy.test/terms",
        })
      ).json().error,
    ).toBe("validation_failed");
    const [t] = await sql<
      { monthCents: number; yearCents: number | null; termsUrl: string }[]
    >`select month_cents, year_cents, terms_url from premium_settings`;
    expect(t).toEqual({ monthCents: 2590, yearCents: null, termsUrl: "https://academy.test/terms" });

    // A plan set by hand answers with the plan that applies, as the portal's; the list shows it.
    const [org] = await sql<
      { id: string }[]
    >`insert into tenants (slug, name) values (${`fin-${Date.now()}`}, 'Finance org') returning id`;
    expect(
      (await admin.put(`/api/organisations/${org!.id}/plan`, { plan: "business", extraPacks: 2 })).json(),
    ).toMatchObject({ ok: true, plan: "business", source: "manual", learners: 450, quotas: QUOTAS });
    const list = (await admin.get(`/api/organisation-plans?q=${encodeURIComponent("Finance org")}`)).json()
      .organisations;
    expect(list).toEqual([
      {
        tenantId: org!.id,
        name: "Finance org",
        slug: expect.any(String),
        plan: "business",
        source: "manual",
        beta: false,
        learners: 450,
        activeLearners: 0,
        mediaBytes: 0,
        subscriptionStatus: null,
        manual: { plan: "business", extraPacks: 2, until: null, note: "" },
      },
    ]);
  });

  it("works out many organisations' plans in three queries, not three each", async () => {
    const admin = await member(["admin"]);
    const tag = `batch-${Date.now()}`;
    const org = async (i: number) =>
      (
        await sql<
          { id: string }[]
        >`insert into tenants (slug, name) values (${`${tag}-${i}`}, ${`Batch ${tag} ${i}`}) returning id`
      )[0]!.id;
    const [manual, subscribed, free] = [await org(1), await org(2), await org(3)];
    expect((await admin.put(`/api/organisations/${manual}/plan`, { plan: "business", extraPacks: 1 })).statusCode).toBe(
      200,
    );
    await sql`insert into organisation_subscriptions (tenant_id, plan, interval, amount_cents, currency, status, extra_packs)
      values (${subscribed}, 'business', 'month', 19900, 'eur', 'active', 0)`;
    let queries = 0;
    const counted = postgres(process.env.CORE_DATABASE_URL!, {
      max: 1,
      transform: { column: { from: postgres.toCamel } },
      onnotice: () => {},
      debug: () => {
        queries++;
      },
    });
    try {
      // Connected first (the driver reads the array types once), then counted.
      await counted`select 1`;
      queries = 0;
      const plans = await effectivePlans(counted as never, [manual, subscribed, free]);
      // Plus one for the add-ons running on the subscriptions: still a fixed number.
      expect(queries).toBe(4);
      expect([plans.get(manual)!.source, plans.get(subscribed)!.source, plans.get(free)!.source]).toEqual([
        "manual",
        "subscription",
        "free",
      ]);
      expect([plans.get(manual)!.key, plans.get(subscribed)!.key, plans.get(free)!.key]).toEqual([
        "business",
        "business",
        "free",
      ]);
    } finally {
      await counted.end();
    }
    const list = (await admin.get(`/api/organisation-plans?q=${encodeURIComponent(`Batch ${tag}`)}`)).json()
      .organisations as { tenantId: string; source: string; activeLearners: number; mediaBytes: number }[];
    expect(list.map((o) => [o.tenantId, o.source, o.activeLearners, o.mediaBytes])).toEqual([
      [manual, "manual", 0, 0],
      [subscribed, "subscription", 0, 0],
      [free, "free", 0, 0],
    ]);
  });

  it("lists cancellations and marks them handled", async () => {
    const auditor = await member(["auditor"]);
    const accounting = await member(["accounting"]);
    const [row] = await sql<
      { id: string }[]
    >`insert into premium_terminations (kind, name, email, extraordinary, reason, outcome, needs_review)
      values ('cancel', 'Lea', 'lea@example.test', true, 'moving abroad', 'cancelled', true) returning id`;
    const list = (await auditor.get("/api/premium/terminations")).json().terminations;
    expect(list[0]).toMatchObject({
      id: row!.id,
      kind: "cancel",
      extraordinary: true,
      needsReview: true,
      handledAt: null,
    });
    // A purchase from an organisation (the portal's ADR 0277): it names the organisation and the ticket it went to.
    const [org] = await sql<
      { id: string; name: string }[]
    >`insert into tenants (slug, name) values (${`seller-${Date.now()}`}, 'Seller Org') returning id, name`;
    const [lea] = await sql<
      { id: string }[]
    >`insert into accounts (email, name) values (${`lea-${Date.now()}@example.test`}, 'Lea') returning id`;
    const [ticket] = await sql<
      { id: string; number: string }[]
    >`insert into support_tickets (tenant_id, reporter_account_id, queue, subject, category, priority)
      values (${org!.id}, ${lea!.id}, 'organisation', 'Widerruf', 'billing', 'high') returning id, number::text`;
    await sql`insert into premium_terminations (kind, contract, reference, name, email, reason, outcome, forwarded)
      values ('withdraw', 'organisation', 'German course', 'Lea', 'lea@example.test', '', 'forwarded', ${sql.json([{ tenantId: org!.id, ticketId: ticket!.id }])})`;
    const forwarded = (await auditor.get("/api/premium/terminations"))
      .json()
      .terminations.find((r: { contract: string }) => r.contract === "organisation");
    expect(forwarded).toMatchObject({
      reference: "German course",
      outcome: "forwarded",
      forwarded: [{ organisation: "Seller Org", ticket: ticket!.number }],
    });
    expect((await auditor.post(`/api/premium/terminations/${row!.id}/handled`)).statusCode).toBe(403);
    expect((await accounting.post(`/api/premium/terminations/${row!.id}/handled`)).json()).toEqual({ ok: true });
    expect((await accounting.post(`/api/premium/terminations/${row!.id}/handled`)).statusCode).toBe(404);
    const [h] = await sql<
      { handledBy: string | null; handledAt: Date | null }[]
    >`select handled_by, handled_at from premium_terminations where id = ${row!.id}`;
    expect(h!.handledBy).toBeNull();
    expect(h!.handledAt).toBeInstanceOf(Date);
  });
});
