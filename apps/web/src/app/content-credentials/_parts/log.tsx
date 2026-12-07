"use client";

/** The log: what the portal signed, refused or let through, grouped, and the latest files. */
import { Fold } from "@/components/fold";
import { More } from "@/components/parts";
import { Alert, card, useData } from "@/components/shell";
import { t } from "@/lib/i18n";
import { came, loadLog, moment, size, tone } from "./model";
import { useRefresh } from "./use-refresh";

export function LogSection() {
  const { data, error, reload } = useData(loadLog);
  useRefresh(reload);
  const cell = "px-2 py-1.5 align-top";
  return (
    <section className="space-y-3 text-sm">
      <More text={t("contentCredentials.logIntro")} className="text-slate-600" />
      <Alert text={error} />
      {!data ? null : !data.available ? (
        <p className="text-slate-600">{t("contentCredentials.logNotYet")}</p>
      ) : !data.groups.length ? (
        <p className="text-slate-600">{t("contentCredentials.logNone")}</p>
      ) : (
        <>
          <p
            className={data.refused24h ? "rounded-lg bg-red-50 px-3 py-2 text-red-900" : "text-slate-700"}
            role="status"
          >
            {data.lastSigned
              ? t("contentCredentials.lastSigned", { at: moment(data.lastSigned) })
              : t("contentCredentials.lastSignedNever")}{" "}
            {data.refused24h
              ? t("contentCredentials.refused24h", { n: String(data.refused24h) })
              : t("contentCredentials.refusedNone")}
          </p>
          <div className={`${card} overflow-x-auto px-2 py-1`}>
            <table className="w-full text-left">
              <thead className="text-xs text-slate-500">
                <tr>
                  <th className={cell}>{t("contentCredentials.logKind")}</th>
                  <th className={cell}>{t("contentCredentials.logGenerator")}</th>
                  <th className={cell}>{t("contentCredentials.logCame")}</th>
                  <th className={cell}>{t("contentCredentials.logLeft")}</th>
                  <th className={`${cell} text-right`}>{t("contentCredentials.logFiles")}</th>
                  <th className={cell}>{t("contentCredentials.logLast")}</th>
                </tr>
              </thead>
              <tbody>
                {data.groups.map((g, i) => (
                  <tr key={i} className="border-t border-slate-100">
                    <td className={cell}>
                      {t(`contentCredentials.kinds.${g.kind}`)}
                      <span className="block text-xs text-slate-500">{g.mediaType ?? ""}</span>
                    </td>
                    <td className={`${cell} break-all`}>{g.generator}</td>
                    <td className={cell}>{came(g)}</td>
                    <td className={`${cell} ${tone(g.outcome)}`}>
                      {t(`contentCredentials.left.${g.outcome}`)}
                      {g.reason ? <span className="block text-xs text-slate-500">{g.reason}</span> : null}
                    </td>
                    <td className={`${cell} text-right tabular-nums`}>{g.files}</td>
                    <td className={`${cell} whitespace-nowrap`}>{moment(g.last)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Fold
            id="recent"
            title={t("contentCredentials.logRecent")}
            meta={t("contentCredentials.recentCount", { n: String(data.recent.length) })}
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-slate-500">
                  <tr>
                    <th className={cell}>{t("contentCredentials.logWhen")}</th>
                    <th className={cell}>{t("contentCredentials.logKind")}</th>
                    <th className={cell}>{t("contentCredentials.logGenerator")}</th>
                    <th className={cell}>{t("contentCredentials.logSize")}</th>
                    <th className={cell}>{t("contentCredentials.logCame")}</th>
                    <th className={cell}>{t("contentCredentials.logLeft")}</th>
                    <th className={cell}>{t("contentCredentials.logWhy")}</th>
                    <th className={cell}>{t("contentCredentials.logMode")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recent.map((l, i) => (
                    <tr key={i} className="border-t border-slate-100">
                      <td className={`${cell} whitespace-nowrap`}>{moment(l.at)}</td>
                      <td className={cell}>{t(`contentCredentials.kinds.${l.kind}`)}</td>
                      <td className={`${cell} break-all`}>{l.generator}</td>
                      <td className={`${cell} whitespace-nowrap`}>{size(l.bytes)}</td>
                      <td className={cell}>{came(l)}</td>
                      <td className={`${cell} ${tone(l.outcome)}`}>{t(`contentCredentials.left.${l.outcome}`)}</td>
                      <td className={cell}>{l.reason ?? ""}</td>
                      <td className={`${cell} whitespace-nowrap`}>
                        {l.mode}, {l.keySource}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Fold>
        </>
      )}
    </section>
  );
}
