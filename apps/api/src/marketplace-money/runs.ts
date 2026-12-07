/**
 * The payout runs after preparing (the portal's marketplace-runs.ts): the runs as listed, releasing a
 * run and paying it, cancelling one and marking a payout paid or failed.
 */
import { AuthError } from "../auth.js";
import type { Sql } from "../db.js";
import { issueStamp } from "../time/company.js";
import type { MarketplaceProvider, PayoutWithheld } from "./contracts.js";

// ── Payout runs (marketplace-runs.ts) ──

/** Where one payout of a run stands. */
export type PayoutStatus = "prepared" | "withheld" | "released" | "paid" | "failed" | "cancelled";
/** One payout of a run as the console shows it. */
export interface PayoutView {
  id: string;
  tenantId: string;
  slug: string;
  name: string;
  amountCents: number;
  currency: string;
  status: PayoutStatus;
  withheld: PayoutWithheld[];
  statementNumber: string | null;
  paidAt: string | null;
  failedReason: string | null;
}
/** A payout run with its payouts as the console shows it. */
export interface PayoutRunView {
  id: string;
  number: number;
  provider: MarketplaceProvider;
  status: "prepared" | "released" | "cancelled";
  cutoff: string;
  preparedAt: string;
  preparedBy: string | null;
  releasedAt: string | null;
  releasedBy: string | null;
  payouts: PayoutView[];
}

interface RunRow {
  id: string;
  number: string;
  provider: PayoutRunView["provider"];
  status: PayoutRunView["status"];
  cutoff: Date;
  preparedAt: Date;
  preparedBy: string | null;
  releasedAt: Date | null;
  releasedBy: string | null;
}
interface PayoutRow {
  id: string;
  runId: string;
  tenantId: string;
  slug: string;
  name: string;
  amountCents: number;
  currency: string;
  status: PayoutStatus;
  withheld: PayoutWithheld[];
  statementNumber: string | null;
  paidAt: Date | null;
  failedReason: string | null;
}

const toPayout = (p: PayoutRow): PayoutView => ({
  id: p.id,
  tenantId: p.tenantId,
  slug: p.slug,
  name: p.name,
  amountCents: p.amountCents,
  currency: p.currency,
  status: p.status,
  withheld: p.withheld,
  statementNumber: p.statementNumber,
  paidAt: p.paidAt?.toISOString() ?? null,
  failedReason: p.failedReason,
});

const payoutsOf = (sql: Sql, runIds: string[]) => sql<PayoutRow[]>`
  select p.id, p.run_id, p.tenant_id, t.slug, t.name, p.amount_cents, p.currency, p.status, p.withheld, p.statement_number, p.paid_at, p.failed_reason
  from marketplace_payouts p join tenants t on t.id = p.tenant_id where p.run_id = any(${runIds}::uuid[]) order by t.name`;

/** The latest runs as the portal shows them; who prepared or released one is a portal account's name (null from the console or the schedule). */
export async function runs(sql: Sql, limit = 24): Promise<PayoutRunView[]> {
  const rows = await sql<RunRow[]>`
    select r.id, r.number, r.provider, r.status, r.cutoff, r.prepared_at, pa.name as prepared_by, r.released_at, ra.name as released_by
    from marketplace_payout_runs r left join accounts pa on pa.id = r.prepared_by left join accounts ra on ra.id = r.released_by
    order by r.number desc limit ${limit}`;
  const payouts = rows.length
    ? await payoutsOf(
        sql,
        rows.map((r) => r.id),
      )
    : [];
  return rows.map((r) => ({
    id: r.id,
    number: Number(r.number),
    provider: r.provider,
    status: r.status,
    cutoff: r.cutoff.toISOString(),
    preparedAt: r.preparedAt.toISOString(),
    preparedBy: r.preparedBy,
    releasedAt: r.releasedAt?.toISOString() ?? null,
    releasedBy: r.releasedBy,
    payouts: payouts.filter((p) => p.runId === r.id).map(toPayout),
  }));
}

/** Pays one released payout at its provider: the transfer's reference, with the amount paid when it is less. */
export type Pay = (p: {
  payoutId: string;
  tenantId: string;
  amountCents: number;
  currency: string;
  statementNumber: string;
}) => Promise<string | { ref: string; paidCents: number }>;

/**
 * Releases a prepared run (the portal's releaseRun): statements numbered, entries tied to their
 * payout, each payout booked against the balance; `released_by` and `marked_by` stay null. Only one
 * release of a run gets past the row lock, the portal's or the console's; `pay` then pays each payout.
 */
export async function releaseRun(sql: Sql, runId: string, pay?: Pay): Promise<void> {
  await sql.begin(async (tx) => {
    const [run] = await tx<
      { id: string }[]
    >`select id from marketplace_payout_runs where id = ${runId} and status = 'prepared' for update`;
    if (!run) throw new AuthError(409, "payout_run_not_prepared", "only a prepared run can be released");
    // The organisations' rows before their payouts and entries (the portal's ADR 0315, lock order): an erasure locks
    // the row and then deletes those in its cascade, while the booking below references it. FOR KEY SHARE is enough.
    await tx`select id from tenants where id in (select tenant_id from marketplace_payouts where run_id = ${runId}
      and status = 'prepared') order by id for key share`;
    // zone: company – the statements' date and the year of their numbers from one instant in the company's zone,
    // kept with the run (its time_zone) for drawing them again (the portal's releaseRun does the same)
    const stamp = issueStamp();
    const payouts = await tx<
      { id: string; tenantId: string; currency: string }[]
    >`select id, tenant_id, currency from marketplace_payouts where run_id = ${runId} and status = 'prepared'`;
    for (const p of payouts) {
      // The run's cutoff as stored, to the microsecond, never through a JS Date (ADR 0016).
      await tx`update marketplace_entries set payout_id = ${p.id}
        where tenant_id = ${p.tenantId} and payout_id is null and kind <> 'payout' and not settled and available_at <= (select cutoff from marketplace_payout_runs where id = ${runId})`;
      const [sum] = await tx<
        { amount: number }[]
      >`select coalesce(sum(share_cents), 0)::int as amount from marketplace_entries where payout_id = ${p.id}`;
      const amount = Math.max(0, sum!.amount);
      const [seq] = await tx<{ n: string }[]>`select nextval('marketplace_statement_number') as n`;
      await tx`update marketplace_payouts set status = 'released', amount_cents = ${amount}, statement_number = ${`MP-${stamp.year}-${seq!.n.padStart(6, "0")}`} where id = ${p.id}`;
      await tx`insert into marketplace_entries (tenant_id, kind, source_id, share_cents, currency, payout_id)
        values (${p.tenantId}, 'payout', ${`payout:${p.id}`}, ${-amount}, ${p.currency}, ${p.id})`;
    }
    await tx`update marketplace_payout_runs set status = 'released', released_by = null, released_at = ${stamp.at},
      time_zone = ${stamp.zone} where id = ${runId}`;
  });
  if (!pay) return;
  const released = await sql<
    { id: string; tenantId: string; amountCents: number; currency: string; statementNumber: string }[]
  >`
    select id, tenant_id, amount_cents, currency, statement_number from marketplace_payouts where run_id = ${runId} and status = 'released' and amount_cents > 0`;
  for (const p of released) {
    try {
      const out = await pay({
        payoutId: p.id,
        tenantId: p.tenantId,
        amountCents: p.amountCents,
        currency: p.currency,
        statementNumber: p.statementNumber,
      });
      const { ref, paidCents } = typeof out === "string" ? { ref: out, paidCents: p.amountCents } : out;
      const rest = p.amountCents - paidCents;
      await sql.begin(async (tx) => {
        // The rest is booked for the organisation: its row before the payout's, as in releasing.
        if (rest > 0) await tx`select id from tenants where id = ${p.tenantId} for key share`;
        await tx`update marketplace_payouts set status = 'paid', paid_at = now(), marked_by = null, provider_transfer_id = ${ref}, amount_cents = ${paidCents},
          failed_reason = ${rest > 0 ? `paid ${paidCents} of ${p.amountCents}; the rest follows with the next run` : null} where id = ${p.id}`;
        if (rest > 0)
          await tx`insert into marketplace_entries (tenant_id, kind, source_id, share_cents, currency)
          values (${p.tenantId}, 'adjustment', ${`payout_rest:${p.id}`}, ${rest}, ${p.currency}) on conflict (source_id) do nothing`;
      });
    } catch (err) {
      await markPayout(sql, p.id, false, (err instanceof Error ? err.message : String(err)).slice(0, 300));
    }
  }
}

/** Cancels a prepared run and its payouts; a run past preparing is a conflict. */
export async function cancelRun(sql: Sql, runId: string): Promise<void> {
  const rows =
    await sql`update marketplace_payout_runs set status = 'cancelled', cancelled_at = now() where id = ${runId} and status = 'prepared'`;
  if (rows.count === 0) throw new AuthError(409, "payout_run_not_prepared", "only a prepared run can be cancelled");
  await sql`update marketplace_payouts set status = 'cancelled' where run_id = ${runId}`;
}

/** A released payout reached the organisation, or its transfer failed (booked back for the next run); `marked_by` stays null. */
export async function markPayout(
  sql: Sql,
  payoutId: string,
  paid: boolean,
  reason: string | undefined,
): Promise<{ tenantId: string; amountCents: number; currency: string }> {
  return sql.begin(async (tx) => {
    // A failed transfer is booked back for the organisation: its row before the payout's, as in releasing.
    if (!paid)
      await tx`select t.id from tenants t join marketplace_payouts p on p.tenant_id = t.id where p.id = ${payoutId}
        for key share of t`;
    const [p] = await tx<{ tenantId: string; amountCents: number; currency: string }[]>`
      select tenant_id, amount_cents, currency from marketplace_payouts where id = ${payoutId} and status = 'released' for update`;
    if (!p) throw new AuthError(409, "payout_not_released", "only a released payout can be marked paid or failed");
    if (paid) {
      await tx`update marketplace_payouts set status = 'paid', paid_at = now(), marked_by = null where id = ${payoutId}`;
    } else {
      await tx`update marketplace_payouts set status = 'failed', failed_reason = ${reason ?? null}, marked_by = null where id = ${payoutId}`;
      await tx`insert into marketplace_entries (tenant_id, kind, source_id, share_cents, currency)
        values (${p.tenantId}, 'adjustment', ${`payout_failed:${payoutId}`}, ${p.amountCents}, ${p.currency}) on conflict (source_id) do nothing`;
    }
    return p;
  }) as Promise<{ tenantId: string; amountCents: number; currency: string }>;
}
