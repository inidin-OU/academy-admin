/**
 * The console's side of the golden payout fixture (ADR 0009): the same file the portal's test runs
 * (apps/api/test/fixtures/payout-golden.json). The portal's test turns the fixture's sales into
 * balance entries with its own recordSale, recordRefund and recordDispute and proves they are
 * exactly the fixture's `entries`; here those entries go in as they are, and the console's run of
 * each provider must prepare and release exactly what the fixture says the portal's run does: every
 * payout, amount, withheld seller, and what a failed or part-paid payout books back.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { prepareRun, releaseRun, RUN_PROVIDERS, type RunProvider } from "../src/marketplace-money.js";
import { connect } from "./db.js";
import { keepMarketplaceSettings } from "./marketplace-kept.js";

interface Org {
  key: string;
  seller?: "partial";
  agreed?: boolean;
  ready?: boolean;
  route?: "other";
}
interface Expected {
  amount: number;
  status: string;
  withheld: string[];
}
interface After {
  status: string;
  amount: number;
  reason: string | null;
  ref: string | null;
  after: [string, number][];
  balance: number;
}
const golden = JSON.parse(readFileSync(new URL("./fixtures/payout-golden.json", import.meta.url), "utf8")) as {
  settings: Record<string, string | number>;
  orgs: Org[];
  entries: Record<
    string,
    { kind: string; gross: number; tax: number; net: number; commission: number; share: number; held: boolean }[]
  >;
  pay: { partial: { amount: number; paid: number }; refused: { amount: number; message: string } };
  cases: Record<string, { prepared: Record<string, Expected>; released: Record<string, After> | "paid" }>;
  paidRelease: Record<string, After | string>;
};

/** What makes an organisation's account at a provider ready for payouts (the portal's readyAt). */
const READY: Record<string, (id: string) => string> = {
  stripe: (id) => `stripe_connected_account = 'acct_${id}', stripe_connected_status = '{"transfers": true}'`,
  mollie: (id) => `mollie_organization = 'org_${id}', mollie_status = '{"settlements": true}'`,
  mangopay: (id) =>
    `mangopay_user_id = 'user_${id}', mangopay_status = '{"userStatus": "ACTIVE", "kycLevel": "REGULAR", "recipient": "ACTIVE"}'`,
  adyen: (id) => `adyen_account_holder_id = 'ah_${id}', adyen_status = '{"payouts": true}'`,
  viva: (id) => `viva_account_id = 'va_${id}', viva_account_kind = 'marketplace', viva_status = '{"verified": true}'`,
};

let db: Db;
let sql: Sql;
let end: () => Promise<void>;
let n = 0;
/** Puts the marketplace's settings back as this file found them (set in beforeAll). */
let putBack: (() => Promise<void>) | undefined;

beforeAll(async () => {
  const config = { ...loadConfig(), logLevel: "silent" as const };
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  // The core schema comes without the portal's seed rows; these are the ones the test needs.
  await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
  await sql`insert into platform_marketplace (id) values (true) on conflict do nothing`;
  putBack = await keepMarketplaceSettings(sql);
  const s = golden.settings;
  await sql`update platform_marketplace set enabled = true, allow_own = true, allow_marketplace = true, sale_model = ${s.saleModel as string},
    hold_days = ${s.holdDays as number}, payout_minimum_cents = ${s.minimumCents as number}, commission_bps = ${s.commissionBps as number},
    commission_fixed_cents = ${s.commissionFixedCents as number}, statements = ${s.statements as string}, refund_commission = ${s.refundCommission as string},
    dispute_costs_by = ${s.disputeCostsBy as string}, payout_interval = 'monthly', payout_release = 'approval',
    providers = ${[...RUN_PROVIDERS]}::text[], seller_required = array['legal_name', 'address', 'country', 'tax_number', 'iban']::text[]`;
}, 120000);
afterAll(async () => {
  try {
    await putBack?.();
  } finally {
    await end();
  }
});

/** Seeds the fixture's organisations with their entries for one provider's run; returns tenant ids by key. */
async function seed(provider: RunProvider): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  const stamp = `${Date.now()}-${++n}`;
  for (const o of golden.orgs) {
    const slug = `golden-${o.key}-${stamp}`;
    const [t] = await sql<
      { id: string }[]
    >`insert into tenants (slug, name) values (${slug}, ${`Golden ${o.key}`}) returning id`;
    const tenantId = t!.id;
    ids.set(o.key, tenantId);
    await sql`insert into marketplace_sellers (tenant_id, legal_name, country, address_line1, postal_code, city, tax_number, iban, self_billing_agreed_at)
      values (${tenantId}, 'Golden Ltd', 'EE', 'Tartu mnt 1', '10117', 'UTC', ${o.seller === "partial" ? null : "enc:v1:golden"},
              ${o.seller === "partial" ? null : "enc:v1:golden"}, ${o.agreed === false ? null : new Date()})`;
    const routed = o.route === "other" ? (provider === "manual" ? "stripe" : "manual") : provider;
    await sql`insert into organisation_payments (tenant_id, payout_provider) values (${tenantId}, ${routed})`;
    if (o.ready !== false && o.route !== "other" && provider !== "manual")
      await sql.unsafe(
        `update organisation_payments set ${READY[provider]!(tenantId)} where tenant_id = '${tenantId}'`,
      );
    for (const e of golden.entries[o.key]!) {
      const at = new Date(Date.now() + (e.held ? 30 * 86_400_000 : -3_600_000));
      await sql`insert into marketplace_entries (tenant_id, kind, source_id, gross_cents, tax_cents, net_cents, commission_cents, share_cents, currency, available_at, occurred_at)
        values (${tenantId}, ${e.kind}, ${`golden:${randomBytes(8).toString("hex")}`}, ${e.gross}, ${e.tax}, ${e.net}, ${e.commission}, ${e.share}, 'eur', ${at}, ${at})`;
    }
  }
  return ids;
}

describe("the console against the golden payout fixture", () => {
  for (const provider of RUN_PROVIDERS) {
    it(`prepares and releases a ${provider} run with exactly the fixture's payouts`, async () => {
      const ids = await seed(provider);
      const keyOf = new Map([...ids].map(([k, v]) => [v, k]));
      // No run of this provider may wait: one open run per provider.
      await sql`update marketplace_payout_runs set status = 'cancelled', cancelled_at = now() where provider = ${provider} and status = 'prepared'`;
      const { runId } = await prepareRun(db.core, provider);
      const expected = golden.cases[provider]!;
      const prepared = await sql<
        { tenantId: string; amountCents: number; status: string; withheld: string[]; currency: string }[]
      >`select tenant_id, amount_cents, status, withheld, currency from marketplace_payouts where run_id = ${runId}`;
      const got = Object.fromEntries(
        prepared
          .filter((p) => keyOf.has(p.tenantId))
          .map((p) => [keyOf.get(p.tenantId)!, { amount: p.amountCents, status: p.status, withheld: p.withheld }]),
      );
      expect(got).toEqual(expected.prepared);
      expect(prepared.every((p) => p.currency === "eur")).toBe(true);

      const { partial, refused } = golden.pay;
      await releaseRun(
        db.core,
        runId,
        provider === "manual"
          ? undefined
          : async (p) => {
              if (p.amountCents === refused.amount) throw new Error(refused.message);
              if (p.amountCents === partial.amount) return { ref: `ref-${p.amountCents}`, paidCents: partial.paid };
              return `ref-${p.amountCents}`;
            },
      );
      const wanted = (expected.released === "paid" ? golden.paidRelease : expected.released) as Record<string, After>;
      for (const [key, after] of Object.entries(wanted)) {
        if (key === "note") continue;
        const tenantId = ids.get(key)!;
        const [p] = await sql<
          {
            status: string;
            amountCents: number;
            failedReason: string | null;
            ref: string | null;
            statement: string | null;
          }[]
        >`select status, amount_cents, failed_reason, provider_transfer_id as ref, statement_number as statement from marketplace_payouts where run_id = ${runId} and tenant_id = ${tenantId}`;
        expect(
          { status: p!.status, amount: p!.amountCents, reason: p!.failedReason, ref: p!.ref },
          `${provider} ${key}`,
        ).toEqual({ status: after.status, amount: after.amount, reason: after.reason, ref: after.ref });
        expect(/^MP-\d{4}-\d{6}$/.test(p!.statement ?? "")).toBe(["released", "paid", "failed"].includes(after.status));
        const movements = await sql<
          { kind: string; share: number }[]
        >`select kind, share_cents as share from marketplace_entries where tenant_id = ${tenantId} and kind in ('payout', 'adjustment')`;
        expect(
          movements
            .map((m) => [m.kind, m.share])
            .sort((a, b) => String(a[0]).localeCompare(String(b[0])) || Number(a[1]) - Number(b[1])),
          `${provider} ${key} movements`,
        ).toEqual(after.after);
        const [bal] = await sql<
          { balance: number }[]
        >`select coalesce(sum(share_cents), 0)::int as balance from marketplace_entries where tenant_id = ${tenantId}`;
        expect(bal!.balance, `${provider} ${key} balance`).toBe(after.balance);
      }
    });
  }
});
