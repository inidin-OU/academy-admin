"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Alert, button, card, field, Shell, Title, useData, useMay, when } from "@/components/shell";
import { FormDialog, useDialog } from "@/components/dialog";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { TicketBadges, type TicketSummary } from "@/components/tickets";

const FILTERS = ["active", "all", "new", "open", "waiting", "resolved", "closed"] as const;
/** As the API's tickets.ts; "privacy" are the portal's data protection notices about platform accounts. */
const CATEGORIES = [
  "question",
  "problem",
  "access",
  "billing",
  "content",
  "other",
  "report",
  "server",
  "complaint",
  "privacy",
  "data_request",
] as const;

/** The platform's queue of support tickets. */
export default function TicketsPage() {
  return (
    <Shell>
      <TicketsBody />
    </Shell>
  );
}

function TicketsBody() {
  const [status, setStatus] = useState<(typeof FILTERS)[number]>("active");
  const [category, setCategory] = useState<(typeof CATEGORIES)[number] | "">("");
  useEffect(() => {
    const c = new URLSearchParams(window.location.search).get("category");
    if (c && (CATEGORIES as readonly string[]).includes(c)) setCategory(c as (typeof CATEGORIES)[number]);
  }, []);
  const load = useCallback(
    () =>
      api<{ tickets: TicketSummary[] }>(`/tickets?status=${status}${category ? `&category=${category}` : ""}`).then(
        (r) => r.tickets,
      ),
    [status, category],
  );
  const { data, error, reload } = useData(load);
  const write = useMay("tickets");
  const forAccount = useDialog();
  const [sent, setSent] = useState(false);
  return (
    <>
      <Title
        title={t("tickets.title")}
        intro={t("tickets.intro")}
        actions={
          write && (
            <button type="button" className={button} onClick={() => forAccount.show()}>
              {t("tickets.forAccount.open")}
            </button>
          )
        }
      />
      {sent && (
        <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          {t("tickets.forAccount.done")}
        </p>
      )}
      <FormDialog
        {...forAccount.props}
        title={t("tickets.forAccount.title")}
        description={t("tickets.forAccount.hint")}
        submitLabel={t("tickets.forAccount.submit")}
        onSubmit={async (f) => {
          await api("/tickets/for-account", {
            email: String(f.get("email") ?? ""),
            subject: String(f.get("subject") ?? ""),
            category: String(f.get("category") ?? "access"),
            body: String(f.get("body") ?? ""),
          });
          setSent(true);
          await reload();
        }}
      >
        <label className="grid gap-1">
          {t("tickets.forAccount.email")}
          <input className={field} name="email" type="email" required maxLength={320} />
        </label>
        <label className="grid gap-1">
          {t("tickets.forAccount.subject")}
          <input className={field} name="subject" required minLength={3} maxLength={200} />
        </label>
        <label className="grid gap-1">
          {t("tickets.forAccount.category")}
          <select className={field} name="category" defaultValue="access">
            {(["access", "question", "problem", "billing", "data_request", "other"] as const).map((c) => (
              <option key={c} value={c}>
                {t(`tickets.category.${c}` as MessageKey)}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          {t("tickets.forAccount.body")}
          <textarea className={field} name="body" required rows={5} maxLength={20000} />
        </label>
      </FormDialog>
      <div className="flex flex-wrap gap-4">
        <label className="flex items-center gap-2 text-sm">
          {t("tickets.filter")}
          <select
            className={field}
            value={status}
            onChange={(e) => setStatus(e.target.value as (typeof FILTERS)[number])}
          >
            {FILTERS.map((f) => (
              <option key={f} value={f}>
                {t(`tickets.filters.${f}` as MessageKey)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          {t("tickets.categoryFilter")}
          <select
            className={field}
            value={category}
            onChange={(e) => setCategory(e.target.value as (typeof CATEGORIES)[number] | "")}
          >
            <option value="">{t("tickets.allCategories")}</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {t(`tickets.category.${c}` as MessageKey)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <Alert text={error} />
      {data && data.length === 0 && <p className="text-sm text-slate-500">{t("tickets.none")}</p>}
      {data && data.length > 0 && (
        <ul className={`${card} divide-y divide-slate-100 text-sm`}>
          {data.map((tk) => (
            <li key={tk.id}>
              <Link
                href={`/tickets/${tk.id}`}
                className="flex flex-wrap items-baseline gap-x-3 px-4 py-3 hover:bg-slate-50"
              >
                <span className="tabular-nums text-slate-500">{t("tickets.number", { number: tk.number })}</span>
                <span className="font-semibold">{tk.subject}</span>
                <TicketBadges ticket={tk} />
                <span className="text-slate-600">
                  {tk.reporter.name || tk.reporter.email}
                  {tk.organisation && ` · ${tk.organisation.name}`}
                </span>
                <span className="text-xs text-slate-400">{when(tk.updatedAt)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
