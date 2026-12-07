"use client";

import { More } from "@/components/parts";
import { useCallback, useState } from "react";
import { Alert, card, field, quiet, Shell, Title, useMay, useData } from "@/components/shell";
import { api } from "@/lib/api";
import { money } from "@/lib/finance";
import { t } from "@/lib/i18n";
import { sumQuarters, type SellerReportRow } from "@/lib/marketplace";

/**
 * The yearly sellers' report (the portal's ADR 0205, M7): per organisation its marketplace sales,
 * what was paid or credited, the commission, the tax and the number of sales. Everyone in finance
 * reads the figures; the files with full tax numbers and IBANs are accounting's.
 */
export default function SellerReportPage() {
  return (
    <Shell>
      <ReportBody />
    </Shell>
  );
}

function ReportBody() {
  // Unchosen: the company's year before this one, as the server says (UTC), not the browser's.
  const [chosen, setYear] = useState<number | null>(null);
  const load = useCallback(
    () =>
      api<{ year: number; currentYear: number; sellers: SellerReportRow[] }>(
        `/marketplace/seller-report${chosen === null ? "" : `?year=${chosen}`}`,
      ),
    [chosen],
  );
  const { data, error } = useData(load);
  const year = chosen ?? data?.year ?? null;
  const thisYear = data?.currentYear ?? null;
  const write = useMay("marketplace");
  const cell = "py-1.5 pr-3 text-right tabular-nums";

  return (
    <>
      <Title title={t("sellerReport.title")} intro={t("sellerReport.intro")} />
      <Alert text={error} />
      <div className="flex flex-wrap items-end gap-3 text-sm">
        {year !== null && thisYear !== null && (
          <label className="grid gap-1">
            {t("sellerReport.year")}
            <select className={field} value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {[0, 1, 2, 3, 4].map((d) => (
                <option key={d} value={thisYear - d}>
                  {thisYear - d}
                </option>
              ))}
            </select>
          </label>
        )}
        {write && data && data.sellers.length > 0 && (
          <span className="ml-auto flex gap-2">
            <a className={quiet} href={`/api/marketplace/seller-report.csv?year=${year}`}>
              {t("sellerReport.csv")}
            </a>
            <a className={quiet} href={`/api/marketplace/seller-report.xml?year=${year}`}>
              {t("sellerReport.xml")}
            </a>
          </span>
        )}
      </div>
      {data && data.year === year && (
        <section className={`${card} px-4 py-3 text-sm`}>
          {data.sellers.length === 0 ? (
            <p className="text-slate-500">{t("sellerReport.none")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead className="text-xs text-slate-500">
                  <tr>
                    <th scope="col" className="py-1 pr-3 font-medium">
                      {t("sellerReport.organisation")}
                    </th>
                    <th scope="col" className="py-1 pr-3 text-right font-medium">
                      {t("sellerReport.gross")}
                    </th>
                    <th scope="col" className="py-1 pr-3 text-right font-medium">
                      {t("sellerReport.consideration")}
                    </th>
                    <th scope="col" className="py-1 pr-3 text-right font-medium">
                      {t("sellerReport.fees")}
                    </th>
                    <th scope="col" className="py-1 pr-3 text-right font-medium">
                      {t("sellerReport.tax")}
                    </th>
                    <th scope="col" className="py-1 pr-3 text-right font-medium">
                      {t("sellerReport.activities")}
                    </th>
                    <th scope="col" className="py-1 font-medium">
                      {t("sellerReport.seller")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.sellers.map((s) => {
                    const y = sumQuarters(s.quarters);
                    return (
                      <tr key={s.tenantId}>
                        <td className="py-1.5 pr-3">
                          {s.legalName ?? s.name} <span className="text-xs text-slate-500">{s.country ?? ""}</span>
                        </td>
                        <td className={cell}>{money(y.grossCents, s.currency)}</td>
                        <td className={`${cell} font-medium`}>{money(y.considerationCents, s.currency)}</td>
                        <td className={cell}>{money(y.feesCents, s.currency)}</td>
                        <td className={cell}>{money(y.taxCents, s.currency)}</td>
                        <td className={cell}>{y.activities}</td>
                        <td className="py-1.5 text-xs">
                          {s.missing.length === 0 ? (
                            <span className="text-emerald-800">{t("sellerReport.complete")}</span>
                          ) : (
                            <span className="text-amber-800">
                              {s.missing.map((f) => t(`marketplace.fields.${f}`)).join(", ")}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      <More text={t("sellerReport.note")} className="text-xs text-slate-500" />
    </>
  );
}
