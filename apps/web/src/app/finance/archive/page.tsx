"use client";

import { Panel, Tabs, useTab } from "@/components/tabs";
import { useCallback, useState } from "react";
import { noPurpose, PurposeBar, purposeHeaders, purposeReady, type AccessPurpose } from "@/components/access-purpose";
import { Alert, button, card, field, number, quiet, Shell, Title, useData, when } from "@/components/shell";
import { api, ApiError, read } from "@/lib/api";
import { errorText, t, type MessageKey } from "@/lib/i18n";
import { date } from "@/lib/dates";

const SOURCES = [
  "marketplace_invoices",
  "marketplace_commission_invoices",
  "marketplace_payouts",
  "marketplace_entries",
  "orders",
  "course_offer_payments",
  "course_orders",
  "course_feature_orders",
] as const;

interface Year {
  source: string;
  year: number;
  records: number;
  goesAt: string;
}
interface Record_ {
  id: string;
  source: string;
  sourceId: string;
  tenantId: string | null;
  accountId: string | null;
  organisation: Record<string, string> | null;
  record: Record<string, unknown>;
  occurredAt: string;
  reason: string;
  archivedAt: string;
}

/** The figures a record names, whichever table it came from. */
function figures(r: Record<string, unknown>): string {
  const cents = (r.gross_cents ?? r.amount_cents ?? r.share_cents) as number | undefined;
  const currency = typeof r.currency === "string" ? r.currency.toUpperCase() : "";
  const parts = [
    typeof r.number === "string" ? r.number : null,
    typeof cents === "number" ? `${(cents / 100).toFixed(2)} ${currency}` : null,
    typeof r.buyer_name === "string" ? r.buyer_name : typeof r.buyerName === "string" ? r.buyerName : null,
    typeof r.item === "string" && r.item ? r.item : null,
  ];
  return parts.filter(Boolean).join(" · ") || "—";
}

/**
 * The accounting archive (the portal's ADR 0324): invoices, orders and payments of erased accounts and
 * organisations, kept seven years after their financial year. The platform's accounting role alone;
 * the records name buyers, so they open with a stated purpose.
 */
const TABS = ["years", "records"] as const;

export default function ArchivePage() {
  return (
    <Shell>
      <ArchiveBody />
    </Shell>
  );
}

function ArchiveBody() {
  const loadSummary = useCallback(() => api<{ years: Year[] }>("/finance/archive/summary"), []);
  const { data: summary, error } = useData(loadSummary);
  const [access, setAccess] = useState<AccessPurpose>(noPurpose);
  const [source, setSource] = useState("");
  const [year, setYear] = useState("");
  const [records, setRecords] = useState<Record_[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [tab, setTab] = useTab(TABS);

  const show = async () => {
    setFailed(null);
    const query = new URLSearchParams({ ...(source ? { source } : {}), ...(year ? { year } : {}) }).toString();
    try {
      setRecords(
        (await read<{ records: Record_[] }>(`/finance/archive${query ? `?${query}` : ""}`, purposeHeaders(access)))
          .records,
      );
    } catch (err) {
      setFailed(errorText(err instanceof ApiError ? err.code : "error"));
    }
  };

  return (
    <>
      <Title title={t("archive.title")} intro={t("archive.intro")} />
      <Alert text={error} />
      <Tabs
        tabs={TABS}
        value={tab}
        onPick={setTab}
        label={(k) => t(k === "years" ? "archive.byYear" : "archive.recordsTab")}
      />
      {tab === "years" && summary && (
        <section>
          <div className={`${card} overflow-x-auto`}>
            {summary.years.length === 0 ? (
              <p className="px-4 py-3 text-sm text-slate-500">{t("archive.empty")}</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-slate-500">
                  <tr>
                    <th className="px-3 py-1.5">{t("archive.year")}</th>
                    <th className="px-3 py-1.5">{t("archive.source")}</th>
                    <th className="px-3 py-1.5 text-right">{t("archive.records")}</th>
                    <th className="px-3 py-1.5">{t("archive.goes")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {summary.years.map((y) => (
                    <tr key={`${y.year}-${y.source}`}>
                      <td className="px-3 py-1.5">{y.year}</td>
                      <td className="px-3 py-1.5">{t(`archive.sources.${y.source}` as MessageKey)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{number.format(y.records)}</td>
                      <td className="px-3 py-1.5">{date(y.goesAt, { dateStyle: "medium" })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      )}

      {tab === "records" && (
        <Panel id="records">
          <PurposeBar value={access} onChange={setAccess} />
          <section className={`${card} space-y-3 px-4 py-3 text-sm`}>
            <div className="flex flex-wrap items-end gap-3">
              <label className="grid gap-1">
                {t("archive.source")}
                <select className={field} value={source} onChange={(e) => setSource(e.target.value)}>
                  <option value="">{t("archive.allSources")}</option>
                  {SOURCES.map((s) => (
                    <option key={s} value={s}>
                      {t(`archive.sources.${s}` as MessageKey)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1">
                {t("archive.year")}
                <input
                  className={`${field} w-28`}
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={4}
                  value={year}
                  onChange={(e) => setYear(e.target.value.replace(/\D/g, ""))}
                  placeholder="2026"
                />
              </label>
              <button type="button" className={button} disabled={!purposeReady(access)} onClick={() => void show()}>
                {t("archive.show")}
              </button>
            </div>
            <Alert text={failed} />
            {records &&
              (records.length === 0 ? (
                <p className="text-slate-500">{t("archive.none")}</p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {records.map((r) => (
                    <li key={r.id} className="py-2">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p>
                          <span className="font-medium">{t(`archive.sources.${r.source}` as MessageKey)}</span>
                          <span className="text-slate-600">
                            {" "}
                            · {date(r.occurredAt)} · {figures(r.record)}
                          </span>
                        </p>
                        <button type="button" className={quiet} onClick={() => setOpen(open === r.id ? null : r.id)}>
                          {open === r.id ? t("archive.hide") : t("archive.details")}
                        </button>
                      </div>
                      <p className="text-xs text-slate-500">
                        {t(`archive.reasons.${r.reason}` as MessageKey)}
                        {r.organisation?.name ? ` · ${r.organisation.name}` : ""} ·{" "}
                        {t("archive.archivedAt", { at: when(r.archivedAt) })}
                      </p>
                      {open === r.id && (
                        <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-slate-50 p-3 text-xs">
                          {JSON.stringify({ organisation: r.organisation, record: r.record }, null, 2)}
                        </pre>
                      )}
                    </li>
                  ))}
                </ul>
              ))}
          </section>
        </Panel>
      )}
    </>
  );
}
