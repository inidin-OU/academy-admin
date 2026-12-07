"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert, button, card, field, Shell, Title, useData, when } from "@/components/shell";
import { Dialog } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { PaymentsTable, type Payment } from "@/components/finance";
import { api, read } from "@/lib/api";
import { money } from "@/lib/finance";
import { t, type MessageKey } from "@/lib/i18n";
import { date } from "@/lib/dates";

interface Customer {
  accountId: string;
  name: string;
  email: string;
  paidCents: number;
  openCents: number;
  purchases: number;
  lastPaymentAt: string | null;
  premium: {
    status: string;
    interval: "month" | "year";
    amountCents: number;
    periodEnd: string | null;
    cancelAtPeriodEnd: boolean;
  } | null;
}
interface Detail {
  customer: Customer;
  subscriptions: {
    id: string;
    status: string;
    interval: "month" | "year";
    amountCents: number;
    periodEnd: string | null;
    cancelAtPeriodEnd: boolean;
    createdAt: string;
  }[];
  /** Course features bought later with money (the portal's ADR 0437); missing from an older console API. */
  features?: {
    id: string;
    courseTitle: string;
    features: string[];
    amountCents: number | null;
    status: string;
    createdAt: string;
    paidAt: string | null;
  }[];
  courses: {
    id: string;
    size: string;
    amountCents: number | null;
    status: string;
    createdAt: string;
    paidAt: string | null;
  }[];
  payments: Payment[];
}

/** Everyone who bought from the platform: what they booked, paid and still owe. */
export default function CustomersPage() {
  return (
    <Shell>
      <CustomersBody />
    </Shell>
  );
}

function CustomersBody() {
  const [q, setQ] = useState("");
  const [openOnly, setOpenOnly] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => setOpen(new URLSearchParams(window.location.search).get("id")), []);
  const load = useCallback(
    () =>
      read<{ customers: Customer[] }>(
        `/finance/customers?open=${openOnly ? "1" : ""}`,
        q ? { "x-academy-search": encodeURIComponent(q) } : {},
      ),
    [q, openOnly],
  );
  const { data, error } = useData(load);
  const list = data?.customers;

  return (
    <>
      <Title title={t("customers.title")} intro={t("customers.intro")} />
      <form
        className="flex flex-wrap items-center gap-2 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(String(new FormData(e.currentTarget).get("q") ?? "").trim());
        }}
      >
        <input
          className={`${field} min-w-64 flex-1`}
          name="q"
          type="search"
          maxLength={200}
          placeholder={t("customers.search")}
          aria-label={t("customers.search")}
        />
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} />
          {t("customers.openOnly")}
        </label>
        <button className={button}>{t("payments.apply")}</button>
      </form>
      <Alert text={error} />
      {list && !list.length && <p className="text-sm text-slate-500">{t("customers.none")}</p>}
      {list && list.length > 0 && (
        <ul className={`${card} divide-y divide-slate-100 text-sm`}>
          {list.map((c) => (
            <li key={c.accountId} className="px-4 py-3">
              <button
                type="button"
                className="flex w-full flex-wrap items-center gap-3 text-left"
                onClick={() => setOpen(c.accountId)}
              >
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{c.name || c.email}</span>
                  <span className="block text-xs text-slate-500">
                    {c.email}
                    {c.lastPaymentAt && ` · ${t("customers.lastPayment", { at: when(c.lastPaymentAt) })}`}
                  </span>
                </span>
                {c.premium && (
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">
                    {t("customers.premium", { status: c.premium.status })}
                  </span>
                )}
                <span>{t("customers.paid", { amount: money(c.paidCents) })}</span>
                {c.openCents > 0 && (
                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">
                    {t("customers.open", { amount: money(c.openCents) })}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {/* ?id= opens a customer, as Free learners links it. */}
      <Dialog open={!!open} onClose={() => setOpen(null)} size="lg" title={t("customers.title")}>
        {open && <CustomerDetail key={open} accountId={open} />}
      </Dialog>
    </>
  );
}

function CustomerDetail({ accountId }: { accountId: string }) {
  const load = useCallback(() => api<Detail>(`/finance/customers/${accountId}`), [accountId]);
  const { data: d, error } = useData(load);
  if (!d) return <Alert text={error} />;
  const features = d.features ?? [];
  return (
    <div className="space-y-3 text-sm">
      <p className="font-semibold">
        {d.customer.name || d.customer.email} <span className="font-normal text-slate-500">{d.customer.email}</span>
      </p>
      <Fold title={t("finance.subscriptions")} meta={String(d.subscriptions.length)} open={d.subscriptions.length > 0}>
        {d.subscriptions.length ? (
          <ul className="space-y-1">
            {d.subscriptions.map((s) => (
              <li key={s.id}>
                {t("customers.subscriptionLine", {
                  amount: money(s.amountCents),
                  interval: t(s.interval === "year" ? "customers.year" : "customers.month"),
                  status: s.status,
                })}
                {s.periodEnd && (
                  <span className="text-slate-500">
                    {" "}
                    · {t(s.cancelAtPeriodEnd ? "customers.endsOn" : "customers.renewsOn", { date: date(s.periodEnd) })}
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-slate-500">—</p>
        )}
      </Fold>
      <Fold title={t("customers.purchases")} meta={String(features.length + d.courses.length)}>
        {features.length + d.courses.length ? (
          <ul className="space-y-1">
            {features.map((f) => (
              <li key={f.id}>
                {t("customers.featureLine", {
                  course: f.courseTitle || "—",
                  features:
                    f.features.map((k) => t(`pricing.courseFeatures.names.${k}` as MessageKey)).join(", ") || "—",
                  amount: f.amountCents === null ? "—" : money(f.amountCents),
                  status: f.status,
                  date: date(f.createdAt),
                })}
              </li>
            ))}
            {d.courses.map((c) => (
              <li key={c.id}>
                {t("customers.courseLine", {
                  size: c.size,
                  amount: c.amountCents === null ? "—" : money(c.amountCents),
                  status: c.status,
                  date: date(c.createdAt),
                })}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-slate-500">—</p>
        )}
      </Fold>
      <Fold title={t("pages.payments")} meta={String(d.payments.length)} open>
        <PaymentsTable payments={d.payments} customer={false} />
      </Fold>
    </div>
  );
}
