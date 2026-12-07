"use client";

import { useEffect, useState } from "react";
import { Alert, card, field, quiet, Shell, Title, useMay, useData, when } from "@/components/shell";
import { FormDialog, useDialog } from "@/components/dialog";
import { Count, More } from "@/components/parts";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { api } from "@/lib/api";
import { money } from "@/lib/finance";
import { t } from "@/lib/i18n";
import { cents, euros, type BalanceRow, type Claim } from "@/lib/marketplace";

const TABS = ["balances", "claims", "invoices"] as const;
const load = async () => {
  const [b, c] = await Promise.all([
    api<{ organisations: BalanceRow[]; lastMonth: string }>("/marketplace/balances"),
    api<{ claims: Claim[] }>("/marketplace/claims"),
  ]);
  return { balances: b.organisations, lastMonth: b.lastMonth, claims: c.claims };
};

/** An issued commission invoice of a month (the console's monthDocuments). */
type MonthInvoice = { number: string; corrects: string | null; grossCents: number; currency: string };

/** What organisations are owed from marketplace sales, negative balances as claims, and the monthly commission invoices. */
export default function BalancesPage() {
  return (
    <Shell>
      <BalancesBody />
    </Shell>
  );
}

function BalancesBody() {
  const { data, error, busy, act, reload } = useData(load);
  const write = useMay("marketplace");
  const [tab, setTab] = useTab(TABS);
  const settling = useDialog<Claim>();
  const [tenant, setTenant] = useState("");
  // Unchosen: the company's month before this one, as the server says (UTC), not the browser's.
  const [chosenMonth, setMonth] = useState<string | null>(null);
  const month = chosenMonth ?? data?.lastMonth ?? "";

  const invoiceUrl = `/api/marketplace/commission-invoices/${tenant}/${month}`;
  const chosen = tenant !== "" && /^\d{4}-\d{2}$/.test(month);
  // The month's invoices issued so far: its own and corrective ones for sales reported late (the portal's ADR 0552).
  // Kept with the organisation and month they are of, so another choice never shows them.
  const shown = `${tenant}/${month}`;
  const [loaded, setLoaded] = useState<{ of: string; invoices: MonthInvoice[] }>({ of: "", invoices: [] });
  const documents = loaded.of === shown ? loaded.invoices : [];
  useEffect(() => {
    if (!chosen) return;
    let current = true;
    api<{ invoices: MonthInvoice[] }>(`/marketplace/commission-invoices/${shown}/documents`).then(
      (r) => current && setLoaded({ of: shown, invoices: r.invoices }),
      () => current && setLoaded({ of: shown, invoices: [] }),
    );
    return () => {
      current = false;
    };
  }, [chosen, shown]);
  /**
   * A writer issues the month's invoice (once, it takes the next number), or once it is issued a corrective invoice
   * for sales reported late, and opens what it issued; readers only open an issued one.
   */
  async function openInvoice() {
    const issued = await act(() =>
      api<{ number: string }>(`/marketplace/commission-invoices/${tenant}/${month}/issue`, {}),
    );
    if (issued) window.location.assign(`${invoiceUrl}/${issued.number}`);
  }

  return (
    <>
      <Title title={t("balances.title")} intro={t("balances.intro")} />
      <Alert text={error} />
      {data && (
        <>
          <Tabs
            tabs={TABS}
            value={tab}
            onPick={setTab}
            label={(k) => t(`balances.tabs.${k}`)}
            badge={(k) =>
              k === "balances" ? (
                <Count n={data.balances.length} />
              ) : k === "claims" ? (
                <Count n={data.claims.length} warn={data.claims.some((c) => c.overdue)} />
              ) : null
            }
          />
          {tab === "balances" && (
            <Panel id="balances">
              <section className={`${card} px-4 py-3 text-sm`}>
                {data.balances.length === 0 ? (
                  <p className="text-slate-500">{t("balances.none")}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left">
                      <thead className="text-xs text-slate-500">
                        <tr>
                          <th scope="col" className="py-1 pr-3 font-medium">
                            {t("balances.organisation")}
                          </th>
                          <th scope="col" className="py-1 pr-3 text-right font-medium">
                            {t("balances.held")}
                          </th>
                          <th scope="col" className="py-1 pr-3 text-right font-medium">
                            {t("balances.available")}
                          </th>
                          <th scope="col" className="py-1 pr-3 text-right font-medium">
                            {t("balances.total")}
                          </th>
                          <th scope="col" className="py-1 pr-3 text-right font-medium">
                            {t("balances.commission")}
                          </th>
                          <th scope="col" className="py-1 font-medium">
                            {t("balances.seller")}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.balances.map((r) => (
                          <tr key={r.tenantId}>
                            <td className="py-1.5 pr-3">
                              {r.name} <span className="text-xs text-slate-500">{r.slug}</span>
                            </td>
                            <td className="py-1.5 pr-3 text-right tabular-nums">{money(r.heldCents, r.currency)}</td>
                            <td
                              className={`py-1.5 pr-3 text-right tabular-nums ${r.availableCents < 0 ? "text-red-700" : ""}`}
                            >
                              {money(r.availableCents, r.currency)}
                            </td>
                            <td className="py-1.5 pr-3 text-right font-medium tabular-nums">
                              {money(r.totalCents, r.currency)}
                            </td>
                            <td className="py-1.5 pr-3 text-right tabular-nums">
                              {money(r.commissionCents, r.currency)}
                            </td>
                            <td className="py-1.5 text-xs">
                              {r.sellerMissing.length === 0 && !r.selfBillingNeeded ? (
                                <span className="text-emerald-800">{t("balances.complete")}</span>
                              ) : (
                                <span className="text-amber-800">
                                  {[
                                    ...r.sellerMissing.map((f) => t(`marketplace.fields.${f}`)),
                                    ...(r.selfBillingNeeded ? [t("marketplace.selfBilling")] : []),
                                  ].join(", ")}
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </Panel>
          )}

          {tab === "claims" && (
            <Panel id="claims">
              <section className={`${card} space-y-2 px-4 py-3 text-sm`}>
                <More text={t("balances.claimsIntro")} className="text-slate-600" />
                {data.claims.length === 0 ? (
                  <p className="text-slate-500">{t("balances.noClaims")}</p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {data.claims.map((c) => (
                      <li key={c.tenantId} className="flex flex-wrap items-center gap-2 py-1.5">
                        <span>
                          {c.name} <span className="text-xs text-slate-500">{c.slug}</span>
                        </span>
                        <span className="font-medium tabular-nums">{money(c.amountCents, c.currency)}</span>
                        <span className="text-xs text-slate-500">{t("balances.since", { date: when(c.since) })}</span>
                        {c.overdue && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">
                            {t("balances.overdue")}
                          </span>
                        )}
                        {write && (
                          <button
                            type="button"
                            className={`${quiet} ml-auto`}
                            disabled={busy}
                            onClick={() => settling.show(c)}
                          >
                            {t("balances.settle")}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <FormDialog
                {...settling.props}
                title={`${t("balances.settle")}: ${settling.value?.name ?? ""}`}
                submitLabel={t("balances.settle")}
                onSubmit={async (f) => {
                  await api(`/marketplace/claims/${settling.value!.tenantId}/settle`, {
                    amountCents: cents(String(f.get("amount") ?? "")),
                    note: String(f.get("note") ?? "").trim(),
                  });
                  await reload();
                }}
              >
                <label className="grid gap-1">
                  {t("balances.settleAmount")}
                  <input
                    className={field}
                    name="amount"
                    inputMode="decimal"
                    required
                    defaultValue={settling.value ? euros(settling.value.amountCents) : ""}
                  />
                </label>
                <label className="grid gap-1">
                  {t("balances.settleNote")}
                  <input className={field} name="note" required maxLength={500} />
                </label>
              </FormDialog>
            </Panel>
          )}

          {tab === "invoices" && (
            <Panel id="invoices">
              <section className={`${card} space-y-2 px-4 py-3 text-sm`}>
                <More text={t("balances.invoiceIntro")} className="text-slate-600" />
                <div className="flex flex-wrap items-end gap-3">
                  <label className="grid gap-1">
                    {t("balances.organisation")}
                    <select className={field} value={tenant} onChange={(e) => setTenant(e.target.value)}>
                      <option value="">{t("marketplace.exceptions.pick")}</option>
                      {data.balances.map((r) => (
                        <option key={r.tenantId} value={r.tenantId}>
                          {r.name} ({r.slug})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="grid gap-1">
                    {t("balances.month")}
                    <input
                      className={field}
                      type="month"
                      max={data.lastMonth}
                      value={month}
                      onChange={(e) => setMonth(e.target.value)}
                    />
                  </label>
                  {chosen ? (
                    write ? (
                      <button type="button" className={quiet} disabled={busy} onClick={() => void openInvoice()}>
                        {t("balances.open")}
                      </button>
                    ) : (
                      <a className={quiet} href={invoiceUrl}>
                        {t("balances.open")}
                      </a>
                    )
                  ) : (
                    <span className={`${quiet} opacity-50`} aria-disabled="true">
                      {t("balances.open")}
                    </span>
                  )}
                </div>
                {documents.length > 0 && (
                  <ul className="divide-y divide-slate-100" data-testid="month-invoices">
                    {documents.map((d) => (
                      <li key={d.number} className="flex flex-wrap items-center gap-3 py-1">
                        <a className="underline" href={`${invoiceUrl}/${d.number}`}>
                          {d.corrects
                            ? t("balances.correction", { number: d.number, corrects: d.corrects })
                            : d.grossCents < 0
                              ? t("balances.creditNote", { number: d.number })
                              : t("balances.invoiceNumber", { number: d.number })}
                        </a>
                        <span className="tabular-nums">{money(d.grossCents, d.currency)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </Panel>
          )}
        </>
      )}
    </>
  );
}
