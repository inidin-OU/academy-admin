"use client";

import Link from "next/link";
import { money } from "@/lib/finance";
import { t, type MessageKey } from "@/lib/i18n";
import { CopyLine } from "@/components/copy-line";
import { date } from "@/lib/dates";

/** A row of the platform's payments ledger, as the API sends it. */
export interface Payment {
  id: string;
  stripeId: string;
  kind: string;
  description: string;
  accountId: string | null;
  tenantId: string | null;
  organisation: string | null;
  customerName: string | null;
  customerEmail: string | null;
  amountCents: number;
  taxCents: number;
  refundedCents: number;
  currency: string;
  status: "paid" | "failed" | "refunded" | "void";
  invoiceUrl: string | null;
  live: boolean;
  occurredAt: string;
}

const tone: Record<Payment["status"], string> = {
  paid: "bg-emerald-100 text-emerald-900",
  failed: "bg-amber-100 text-amber-900",
  refunded: "bg-slate-100",
  void: "bg-slate-100",
};

/** The payments of the overview, the list and a customer. */
export function PaymentsTable({ payments, customer = true }: { payments: Payment[]; customer?: boolean }) {
  if (!payments.length) return <p className="text-sm text-slate-500">{t("finance.noPayments")}</p>;
  const cell = "px-2 py-1.5 text-left align-top";
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-xs text-slate-500">
            <th scope="col" className={cell}>
              {t("finance.date")}
            </th>
            {customer && (
              <th scope="col" className={cell}>
                {t("finance.customer")}
              </th>
            )}
            <th scope="col" className={cell}>
              {t("finance.what")}
            </th>
            <th scope="col" className={`${cell} text-right`}>
              {t("finance.amount")}
            </th>
            <th scope="col" className={cell}>
              {t("finance.status")}
            </th>
          </tr>
        </thead>
        <tbody>
          {payments.map((p) => (
            <tr key={p.id} className="border-t border-slate-100">
              <td className={`${cell} whitespace-nowrap`}>{date(p.occurredAt)}</td>
              {customer && (
                <td className={cell}>
                  {p.accountId ? (
                    <Link className="font-medium hover:underline" href={`/finance/customers?id=${p.accountId}`}>
                      {p.customerName || p.customerEmail}
                    </Link>
                  ) : (
                    <span className="font-medium">{p.organisation ?? p.customerName ?? p.customerEmail ?? "—"}</span>
                  )}
                  {p.customerEmail && p.accountId && (
                    <span className="block text-xs text-slate-500">{p.customerEmail}</span>
                  )}
                </td>
              )}
              <td className={cell}>
                {t(`finance.kinds.${p.kind}` as MessageKey)}
                {p.description && <span className="block text-xs text-slate-500">{p.description}</span>}
              </td>
              <td className={`${cell} whitespace-nowrap text-right`}>
                {money(p.amountCents, p.currency)}
                {p.taxCents > 0 && (
                  <span className="block text-xs text-slate-500">
                    {t("finance.tax", { amount: money(p.taxCents, p.currency) })}
                  </span>
                )}
                {p.refundedCents > 0 && (
                  <span className="block text-xs text-slate-500">
                    {t("finance.refunded", { amount: money(p.refundedCents, p.currency) })}
                  </span>
                )}
              </td>
              <td className={cell}>
                <span className={`rounded px-1.5 py-0.5 text-xs ${tone[p.status]}`}>
                  {t(`finance.statuses.${p.status}` as MessageKey)}
                </span>
                {!p.live && <span className="ml-1 text-xs text-slate-400">{t("finance.test")}</span>}
                {p.invoiceUrl && (
                  <a className="block text-xs hover:underline" href={p.invoiceUrl} target="_blank" rel="noreferrer">
                    {t("finance.invoice")}
                  </a>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** An address to copy into a provider's dashboard; "not known" while the console lacks the portal's address. */
export function Copyable({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="grid gap-1 text-sm">
      <span className="text-slate-500">{label}</span>
      {value ? (
        <CopyLine value={value} label={label} />
      ) : (
        <span className="text-amber-800">{t("providers.portalUrlUnknown")}</span>
      )}
    </div>
  );
}
