// Keeping and putting back the platform marketplace's settings row in a test file that changes it
// (payout-golden.test.ts, marketplace-scheduler.test.ts). The console's test files share one database and run in
// no fixed order; marketplace.test.ts expects the marketplace off at its start, so a file that switches it on puts
// back what it found. Its own module because two test files need the same SQL.
import type { Sql } from "../src/db.js";

/** The settings the test files set, which keepMarketplaceSettings puts back. */
const SETTINGS = `enabled, allow_own, allow_marketplace, sale_model, hold_days, payout_minimum_cents, commission_bps,
  commission_fixed_cents, statements, refund_commission, dispute_costs_by, payout_interval, payout_release, providers,
  seller_required`;

/**
 * Keeps the marketplace's settings row as it is now (as JSON text) and returns the function that puts those
 * settings back. The text is bound as text and cast to json in SQL: bound as json, postgres.js would encode the
 * string once more.
 */
export async function keepMarketplaceSettings(sql: Sql): Promise<() => Promise<void>> {
  const [row] = await sql<{ kept: string }[]>`select row_to_json(m)::text as kept from platform_marketplace m where id`;
  const kept = row?.kept;
  return async () => {
    if (!kept) return;
    await sql.unsafe(
      `update platform_marketplace m set (${SETTINGS}) =
        (select ${SETTINGS} from json_populate_record(null::platform_marketplace, $1::text::json)) where m.id`,
      [kept],
    );
  };
}
