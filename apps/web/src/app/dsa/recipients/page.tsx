"use client";

import { Fold } from "@/components/fold";
import { Alert, card, number, Shell, Title, useData, when } from "@/components/shell";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { month } from "@/lib/dates";

interface Month {
  month: string;
  recipients: number;
  outsideEu: number;
  unknown: number;
  excluded: number;
  inEu: number;
  computedAt: string;
}
interface Numbers {
  months: Month[];
  window: string[];
  counted: string[];
  missing: string[];
  averageInEu: number | null;
  averageKnownInEu: number | null;
  firstMonth: string | null;
  method: string[];
}
const load = () => api<Numbers>("/dsa/recipients");
const monthName = (m: string) => month(m);

/**
 * The user numbers under Art. 24(3) DSA (the portal's ADR 0331): the average monthly active recipients
 * in the EU over the last six full months, as the portal counts them every hour, with the method and a
 * CSV for an answer to the Digital Services Coordinator or the Commission. The method is folded below.
 */
export default function DsaRecipientsPage() {
  return (
    <Shell>
      <Body />
    </Shell>
  );
}

function Body() {
  const { data, error } = useData(load);
  const cell = "px-3 py-1.5 text-right tabular-nums";
  return (
    <>
      <Title title={t("dsaRecipients.title")} intro={t("dsaRecipients.intro")} />
      <Alert text={error} />
      {data && (
        <>
          <section className={`${card} space-y-1 px-4 py-4 text-sm`}>
            <p className="text-3xl font-bold text-brand-600">
              {data.averageInEu === null ? "—" : number.format(data.averageInEu)}
            </p>
            <p>
              {t("dsaRecipients.average", {
                from: monthName(data.window[0]!),
                to: monthName(data.window[data.window.length - 1]!),
              })}
            </p>
            {data.averageKnownInEu !== null && (
              <p className="text-slate-500">{t("dsaRecipients.known", { n: number.format(data.averageKnownInEu) })}</p>
            )}
            {data.missing.length > 0 && (
              <p className="text-amber-800">
                {t("dsaRecipients.missing", { n: data.counted.length, months: data.missing.map(monthName).join(", ") })}
              </p>
            )}
            {data.firstMonth && (
              <p className="text-slate-500">{t("dsaRecipients.first", { month: monthName(data.firstMonth) })}</p>
            )}
            <p>
              <a className="text-brand-600 hover:underline" href="/api/dsa/recipients.csv">
                {t("dsaRecipients.csv")}
              </a>
            </p>
          </section>
          <section className={`${card} overflow-x-auto`}>
            <table className="w-full text-sm">
              <thead className="text-xs text-slate-500">
                <tr>
                  <th className="px-3 py-1.5 text-left">{t("dsaRecipients.month")}</th>
                  <th className={cell}>{t("dsaRecipients.inEu")}</th>
                  <th className={cell}>{t("dsaRecipients.unknown")}</th>
                  <th className={cell}>{t("dsaRecipients.outsideEu")}</th>
                  <th className={cell}>{t("dsaRecipients.excluded")}</th>
                  <th className="px-3 py-1.5 text-left">{t("dsaRecipients.computed")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.months.map((m) => (
                  <tr key={m.month} className={data.counted.includes(m.month) ? "" : "text-slate-400"}>
                    <td className="px-3 py-1.5">{monthName(m.month)}</td>
                    <td className={cell}>{number.format(m.inEu)}</td>
                    <td className={cell}>{number.format(m.unknown)}</td>
                    <td className={cell}>{number.format(m.outsideEu)}</td>
                    <td className={cell}>{number.format(m.excluded)}</td>
                    <td className="px-3 py-1.5 text-xs">{when(m.computedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <Fold card title={t("dsaRecipients.method")} meta={t("dsaRecipients.methodMeta", { n: data.method.length })}>
            {data.method.map((m) => (
              <p key={m}>{m}</p>
            ))}
          </Fold>
        </>
      )}
    </>
  );
}
