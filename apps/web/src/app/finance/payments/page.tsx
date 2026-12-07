"use client";

import { useCallback, useState, type FormEvent } from "react";
import { Alert, card, field, quiet, Shell, Title, useData, button } from "@/components/shell";
import { PaymentsTable, type Payment } from "@/components/finance";
import { api } from "@/lib/api";
import { money } from "@/lib/finance";
import { t, type MessageKey } from "@/lib/i18n";

interface List {
  payments: Payment[];
  total: number;
  netCents: number;
}
const KINDS = [
  "premium",
  "organisation_plan",
  "organisation_addon",
  "course_order",
  "course_feature",
  "organisation_sale",
  "other",
] as const;
const STATUSES = ["paid", "failed", "refunded", "void"] as const;
type Filter = { q?: string; kind?: string; status?: string; from?: string; to?: string };

/** Every payment of the platform's Stripe account, filtered, and the same rows as CSV for the books. */
export default function PaymentsPage() {
  return (
    <Shell>
      <PaymentsBody />
    </Shell>
  );
}

function PaymentsBody() {
  const [filter, setFilter] = useState<Filter>({});
  const [offset, setOffset] = useState(0);
  const query = new URLSearchParams(Object.entries(filter).filter(([, v]) => v) as [string, string][]).toString();
  const load = useCallback(
    () => api<List>(`/finance/payments?${query}${query ? "&" : ""}offset=${offset}`),
    [query, offset],
  );
  const { data, error } = useData(load);

  function apply(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string) => String(f.get(k) ?? "").trim() || undefined;
    setFilter({ q: get("q"), kind: get("kind"), status: get("status"), from: get("from"), to: get("to") });
    setOffset(0);
  }

  return (
    <>
      <Title title={t("payments.title")} intro={t("payments.intro")} />
      <form className="flex flex-wrap items-end gap-2 text-sm" onSubmit={apply}>
        <label className="grid gap-1">
          {t("payments.search")}
          <input className={field} name="q" type="search" maxLength={200} placeholder={t("payments.searchHint")} />
        </label>
        <label className="grid gap-1">
          {t("finance.what")}
          <select className={field} name="kind" defaultValue="">
            <option value="">{t("payments.all")}</option>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`finance.kinds.${k}` as MessageKey)}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          {t("finance.status")}
          <select className={field} name="status" defaultValue="">
            <option value="">{t("payments.all")}</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`finance.statuses.${s}` as MessageKey)}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          {t("payments.from")}
          <input className={field} name="from" type="date" />
        </label>
        <label className="grid gap-1">
          {t("payments.to")}
          <input className={field} name="to" type="date" />
        </label>
        <button className={button}>{t("payments.apply")}</button>
        {/* The session cookie goes along with a plain link; the API answers with the file. */}
        <a className={quiet} href={`/api/finance/payments.csv${query ? `?${query}` : ""}`} download>
          {t("payments.export")}
        </a>
      </form>
      <Alert text={error} />
      {data && (
        <section className={`${card} space-y-3 px-4 py-3`}>
          <p className="text-sm text-slate-600">
            {t("payments.summary", { count: data.total, amount: money(data.netCents) })}
          </p>
          <PaymentsTable payments={data.payments} />
          <div className="flex gap-2">
            <button
              type="button"
              className={quiet}
              disabled={!offset}
              onClick={() => setOffset(Math.max(0, offset - 100))}
            >
              {t("payments.previous")}
            </button>
            <button
              type="button"
              className={quiet}
              disabled={offset + 100 >= data.total}
              onClick={() => setOffset(offset + 100)}
            >
              {t("payments.next")}
            </button>
          </div>
        </section>
      )}
    </>
  );
}
