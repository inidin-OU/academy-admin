"use client";

import { useEffect, useState } from "react";
import { Alert, button, card, field, quiet, Shell, Title, useData, useMay } from "@/components/shell";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { bps, TAX_KINDS, type TaxKind, type TaxRate } from "@/lib/marketplace";

const load = () => api<{ rates: TaxRate[] }>("/marketplace/tax-rates");
type Row = { country: string; kind: TaxKind; percent: string; note: string };
const rowsOf = (rates: TaxRate[]): Row[] =>
  rates.map((r) => ({ country: r.country, kind: r.kind, note: r.note ?? "", percent: String(r.rateBps / 100) }));

/**
 * The tax rates the host keeps for Academy's own invoices (the portal's ADR 0205, M6b): per country
 * ('*' for any other) and kind of sale. Prices are gross; no country's rules are built in. The
 * platform's administrators change them, finance reads them.
 */
export default function TaxRatesPage() {
  return (
    <Shell>
      <TaxRatesBody />
    </Shell>
  );
}

function TaxRatesBody() {
  const { data, setData, error, busy, act } = useData(load);
  const admin = useMay("marketplace.settings");
  const [rows, setRows] = useState<Row[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (data) setRows(rowsOf(data.rates));
  }, [data]);
  const change = (i: number, patch: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  async function save() {
    setNotice(null);
    const saved = await act(() =>
      api<{ rates: TaxRate[] }>("/marketplace/tax-rates", undefined, "PUT", {
        rates: rows.map((r) => ({
          country: r.country.trim() || "*",
          kind: r.kind,
          rateBps: bps(r.percent),
          note: r.note.trim() || null,
        })),
      }),
    );
    if (saved) {
      setData(saved);
      setNotice(t("taxRates.saved"));
    }
  }

  return (
    <>
      <Title title={t("taxRates.title")} intro={t("taxRates.intro")} />
      <Alert text={error} />
      {data && (
        <section className={`${card} space-y-3 px-4 py-4 text-sm`}>
          {rows.length === 0 && <p className="text-slate-500">{t("taxRates.none")}</p>}
          {rows.map((r, i) => (
            <div key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-[6rem_10rem_6rem_1fr_auto] sm:items-end">
              <label className="grid gap-1">
                {t("taxRates.country")}
                <input
                  className={field}
                  maxLength={2}
                  value={r.country}
                  disabled={!admin}
                  onChange={(e) => change(i, { country: e.target.value.toUpperCase() })}
                />
              </label>
              <label className="grid gap-1">
                {t("taxRates.kind")}
                <select
                  className={field}
                  value={r.kind}
                  disabled={!admin}
                  onChange={(e) => change(i, { kind: e.target.value as TaxKind })}
                >
                  {TAX_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {t(`taxRates.kinds.${k === "*" ? "any" : k}`)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1">
                {t("taxRates.rate")}
                <input
                  className={field}
                  inputMode="decimal"
                  value={r.percent}
                  disabled={!admin}
                  onChange={(e) => change(i, { percent: e.target.value })}
                />
              </label>
              <label className="grid gap-1">
                {t("taxRates.note")}
                <input
                  className={field}
                  maxLength={300}
                  value={r.note}
                  disabled={!admin}
                  onChange={(e) => change(i, { note: e.target.value })}
                />
              </label>
              {admin && (
                <button type="button" className={quiet} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                  {t("taxRates.remove")}
                </button>
              )}
            </div>
          ))}
          {admin ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={quiet}
                onClick={() => setRows([...rows, { country: "*", kind: "*", note: "", percent: "0" }])}
              >
                {t("taxRates.add")}
              </button>
              <button type="button" className={button} disabled={busy} onClick={() => void save()}>
                {t("taxRates.save")}
              </button>
            </div>
          ) : (
            <p className="text-xs text-slate-500">{t("marketplace.adminsOnly")}</p>
          )}
          {notice && (
            <p role="status" className="text-emerald-800">
              {notice}
            </p>
          )}
        </section>
      )}
    </>
  );
}
