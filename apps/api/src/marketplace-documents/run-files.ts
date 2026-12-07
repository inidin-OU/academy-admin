/**
 * A released payout run's files (the portal's marketplace-payout-io.ts): the SEPA file of its EUR
 * payouts and the run as CSV.
 */
import { AuthError } from "../auth.js";
import type { Sql } from "../db.js";
import { csvCell } from "../finance.js";
import { marketplaceSettings } from "../marketplace-money.js";
import { companyDay } from "../time/company.js";
import { sepaFile, type SepaTransfer } from "./sepa.js";
import { openSeller } from "./sellers.js";

// ── A payout run's files and a payout's statement (marketplace-payout-io.ts) ──

interface ReleasedPayout {
  id: string;
  tenantId: string;
  name: string;
  amountCents: number;
  currency: string;
  statementNumber: string;
}

const releasedOf = async (sql: Sql, runId: string) => {
  const [run] = await sql<
    { number: string; status: string }[]
  >`select number, status from marketplace_payout_runs where id = ${runId}`;
  if (!run) throw new AuthError(404, "not_found", "no such payout run");
  const payouts = await sql<ReleasedPayout[]>`
    select p.id, p.tenant_id, t.name, p.amount_cents, p.currency, p.statement_number from marketplace_payouts p join tenants t on t.id = p.tenant_id
    where p.run_id = ${runId} and p.status in ('released', 'paid', 'failed') and p.amount_cents > 0 order by t.name`;
  return { number: run.number, status: run.status, payouts };
};

/** The SEPA file of a released run: EUR payouts to the organisations' IBANs from the host's account. */
export async function runSepa(
  sql: Sql,
  consoleKey: Buffer | null,
  runId: string,
): Promise<{ number: string; xml: string }> {
  const run = await releasedOf(sql, runId);
  if (run.status !== "released") throw new AuthError(409, "payout_run_not_released", "release the run first");
  const account = (await marketplaceSettings(sql)).payouts.payoutAccount;
  if (!account)
    throw new AuthError(
      409,
      "payout_account_missing",
      "enter the bank account payouts are paid from in the payout settings",
    );
  const transfers: SepaTransfer[] = [];
  for (const p of run.payouts.filter((x) => x.currency.toLowerCase() === "eur")) {
    const seller = await openSeller(sql, consoleKey, p.tenantId);
    if (!seller?.iban) continue;
    transfers.push({
      endToEndId: p.statementNumber,
      amountCents: p.amountCents,
      creditorName: seller.legalName ?? p.name,
      creditorIban: seller.iban,
      remittance: p.statementNumber,
    });
  }
  // The company pays: the day it asks its bank to pay is its day (portal ADR 0535, stage 3), not UTC's yesterday.
  const executionDate = companyDay();
  return {
    number: run.number,
    xml: sepaFile({
      messageId: `MP-RUN-${run.number}`,
      debtorName: account.name,
      debtorIban: account.iban,
      debtorBic: account.bic ?? null,
      executionDate,
      transfers,
    }),
  };
}

/** A run's payouts as CSV: organisation, amount, status, why one is withheld and its statement. */
export async function runCsv(sql: Sql, runId: string): Promise<{ number: string; csv: string }> {
  const [run] = await sql<{ number: string }[]>`select number from marketplace_payout_runs where id = ${runId}`;
  if (!run) throw new AuthError(404, "not_found", "no such payout run");
  const rows = await sql<
    {
      name: string;
      slug: string;
      amountCents: number;
      currency: string;
      status: string;
      withheld: string[];
      statementNumber: string | null;
    }[]
  >`
    select t.name, t.slug, p.amount_cents, p.currency, p.status, p.withheld, p.statement_number from marketplace_payouts p join tenants t on t.id = p.tenant_id
    where p.run_id = ${runId} order by t.name`;
  const lines = [
    ["organisation", "slug", "amount", "currency", "status", "withheld", "statement"].join(";"),
    ...rows.map((r) =>
      [
        r.name,
        r.slug,
        (r.amountCents / 100).toFixed(2),
        r.currency.toUpperCase(),
        r.status,
        r.withheld.join(" "),
        r.statementNumber,
      ]
        .map(csvCell)
        .join(";"),
    ),
  ];
  return { number: run.number, csv: "﻿" + lines.join("\n") + "\n" };
}
