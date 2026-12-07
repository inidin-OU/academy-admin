"use client";

import { useCallback } from "react";
import Link from "next/link";
import { Stats } from "@/components/parts";
import { Alert, card, heading, number, Shell, Title, useData } from "@/components/shell";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";

interface Overview {
  consents: {
    kind: string;
    inForce: number;
    withdrawn: number;
    given30d: number;
    withdrawn30d: number;
    withdrawnVia: Record<string, number>;
  }[];
  restrictions: {
    restricted: number;
    profilingObjected: number;
    byPurpose: Record<string, number>;
    byGround: Record<string, number>;
    platform: { accounts: number; exceptions: number; lifts: number };
  };
  privacyTickets: { open: number; total: number };
}

/** Data protection on the platform, counted without names: the key figures on top, then consents, restrictions, objections, the privacy tickets. */
export default function PrivacyPage() {
  return (
    <Shell>
      <PrivacyBody />
    </Shell>
  );
}

function PrivacyBody() {
  const load = useCallback(() => api<Overview>("/privacy/overview"), []);
  const { data, error } = useData(load);
  const cell = "px-3 py-1.5 text-right tabular-nums";
  return (
    <>
      <Title title={t("privacy.title")} intro={t("privacy.intro")} />
      <Alert text={error} />
      {data && (
        <>
          <Stats
            items={[
              {
                label: t("privacy.stats.inForce"),
                value: number.format(data.consents.reduce((n, c) => n + c.inForce, 0)),
              },
              { label: t("privacy.stats.restricted"), value: number.format(data.restrictions.restricted) },
              { label: t("privacy.stats.objected"), value: number.format(data.restrictions.profilingObjected) },
              {
                label: t("privacy.stats.openTickets"),
                value: number.format(data.privacyTickets.open),
                warn: data.privacyTickets.open > 0,
              },
            ]}
          />
          <section>
            <h2 className={heading}>{t("privacy.consents")}</h2>
            <div className={`${card} overflow-x-auto`}>
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-slate-500">
                  <tr>
                    <th className="px-3 py-1.5">{t("privacy.kind")}</th>
                    <th className={cell}>{t("privacy.inForce")}</th>
                    <th className={cell}>{t("privacy.withdrawn")}</th>
                    <th className={cell}>{t("privacy.given30d")}</th>
                    <th className={cell}>{t("privacy.withdrawn30d")}</th>
                    <th className="px-3 py-1.5">{t("privacy.how")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.consents.map((c) => (
                    <tr key={c.kind}>
                      <td className="px-3 py-1.5">{t(`rights.consentKinds.${c.kind}` as MessageKey)}</td>
                      <td className={cell}>{number.format(c.inForce)}</td>
                      <td className={cell}>{number.format(c.withdrawn)}</td>
                      <td className={cell}>{number.format(c.given30d)}</td>
                      <td className={cell}>{number.format(c.withdrawn30d)}</td>
                      <td className="px-3 py-1.5 text-xs text-slate-600">
                        {Object.entries(c.withdrawnVia)
                          .map(([via, n]) => `${t(`rights.via.${via}` as MessageKey)}: ${number.format(n)}`)
                          .join(" · ") || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <h2 className={heading}>{t("privacy.restrictions")}</h2>
            <div className={`${card} space-y-1 px-4 py-3 text-sm`}>
              <p>
                {t("privacy.restrictedLine", {
                  restricted: number.format(data.restrictions.restricted),
                  objected: number.format(data.restrictions.profilingObjected),
                })}
              </p>
              <p className="text-slate-600">
                {t("privacy.byPurpose")}:{" "}
                {Object.entries(data.restrictions.byPurpose)
                  .map(([p, n]) => `${t(`rights.purposes.${p}` as MessageKey)} ${number.format(n)}`)
                  .join(" · ")}
              </p>
              {Object.keys(data.restrictions.byGround).length > 0 && (
                <p className="text-slate-600">
                  {t("privacy.byGround")}:{" "}
                  {Object.entries(data.restrictions.byGround)
                    .map(([g, n]) => `${t(`rights.grounds.${g}` as MessageKey)} ${number.format(n)}`)
                    .join(" · ")}
                </p>
              )}
              <p>
                {t("privacy.platformLine", {
                  accounts: number.format(data.restrictions.platform.accounts),
                  exceptions: number.format(data.restrictions.platform.exceptions),
                  lifts: number.format(data.restrictions.platform.lifts),
                })}
              </p>
            </div>
          </section>

          <section>
            <h2 className={heading}>{t("privacy.tickets")}</h2>
            <div className={`${card} px-4 py-3 text-sm`}>
              <p>
                {t("privacy.ticketsLine", {
                  open: number.format(data.privacyTickets.open),
                  total: number.format(data.privacyTickets.total),
                })}
              </p>
              <Link className="text-brand-600 underline" href="/tickets?category=privacy">
                {t("privacy.openTickets")}
              </Link>
            </div>
          </section>
        </>
      )}
    </>
  );
}
