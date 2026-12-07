"use client";

import Link from "next/link";
import { More } from "@/components/parts";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { Alert, card, heading, number, Shell, Title, useData } from "@/components/shell";
import { PaymentsTable, type Payment } from "@/components/finance";
import { api } from "@/lib/api";
import { euro, money } from "@/lib/finance";
import { t, type MessageKey } from "@/lib/i18n";

interface Overview {
  mrrCents: number;
  revenueThisMonthCents: number;
  revenueLastMonthCents: number;
  byKind: { kind: string; netCents: number; count: number }[];
  premium: { active: number; trialing: number; pastDue: number; ending: number };
  organisationPlans: { active: number; pastDue: number; ending: number };
  overdueCents: number;
  failedLast30Days: { count: number; cents: number };
  refundedLast30Days: { count: number; cents: number };
  latest: Payment[];
}
interface Languages {
  charsPerHour: { topics: number; median: number | null; low: number | null; high: number | null };
  orders: { language: string; count: number; last30Days: number; done: number }[];
  spread: { languages: number; available: number; ordered: number }[];
  translations: { language: string; jobs: number; chars: number; costEur: number; viaModel: number }[];
  deeplPerMillionEur: number;
  actualPerMillionEur: number | null;
}
const loadOverview = () => api<Overview>("/finance/overview");
const loadLanguages = () => api<Languages>("/finance/languages");
const TABS = ["overview", "latest", "languages"] as const;

/** The platform's own money: recurring revenue, this month, what is open or failed, the latest payments. */
export default function FinancePage() {
  return (
    <Shell>
      <FinanceBody />
    </Shell>
  );
}

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className={`${card} px-4 py-3`}>
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="text-2xl font-semibold">{value}</p>
      {hint && <p className="text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

function FinanceBody() {
  const { data, error } = useData(loadOverview);
  const [tab, setTab] = useTab(TABS);
  return (
    <>
      <Title title={t("finance.title")} intro={t("finance.intro")} />
      <Alert text={error} />
      {data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Tile label={t("finance.mrr")} value={money(data.mrrCents)} hint={t("finance.mrrHint")} />
            <Tile
              label={t("finance.thisMonth")}
              value={money(data.revenueThisMonthCents)}
              hint={t("finance.lastMonth", { amount: money(data.revenueLastMonthCents) })}
            />
            <Tile
              label={t("finance.overdue")}
              value={money(data.overdueCents)}
              hint={t("finance.overdueHint", { premium: data.premium.pastDue, plans: data.organisationPlans.pastDue })}
            />
            <Tile
              label={t("finance.failed")}
              value={money(data.failedLast30Days.cents)}
              hint={t("finance.failedHint", {
                count: data.failedLast30Days.count,
                refunded: money(data.refundedLast30Days.cents),
              })}
            />
          </div>
          <Tabs
            tabs={TABS}
            value={tab}
            onPick={setTab}
            label={(k) =>
              t(
                k === "overview"
                  ? "finance.tabs.overview"
                  : k === "latest"
                    ? "finance.latest"
                    : "finance.languages.title",
              )
            }
          />
          {tab === "overview" && (
            <Panel id="overview">
              <div className="grid gap-3 lg:grid-cols-2">
                <section className={`${card} px-4 py-3 text-sm`}>
                  <h2 className={heading}>{t("finance.subscriptions")}</h2>
                  <dl className="grid grid-cols-2 gap-y-1">
                    <dt className="text-slate-500">{t("finance.premiumActive")}</dt>
                    <dd>{number.format(data.premium.active)}</dd>
                    <dt className="text-slate-500">{t("finance.premiumTrialing")}</dt>
                    <dd>{number.format(data.premium.trialing)}</dd>
                    <dt className="text-slate-500">{t("finance.plansActive")}</dt>
                    <dd>{number.format(data.organisationPlans.active)}</dd>
                    <dt className="text-slate-500">{t("finance.ending")}</dt>
                    <dd>{number.format(data.premium.ending + data.organisationPlans.ending)}</dd>
                  </dl>
                </section>
                <section className={`${card} px-4 py-3 text-sm`}>
                  <h2 className={heading}>{t("finance.byKind")}</h2>
                  {data.byKind.length ? (
                    <ul className="space-y-1">
                      {data.byKind.map((k) => (
                        <li key={k.kind} className="flex justify-between gap-3">
                          <span>
                            {t(`finance.kinds.${k.kind}` as MessageKey)}{" "}
                            <span className="text-slate-500">({number.format(k.count)})</span>
                          </span>
                          <span className="font-medium">{money(k.netCents)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-slate-500">{t("finance.noPayments")}</p>
                  )}
                </section>
              </div>
            </Panel>
          )}
          {tab === "latest" && (
            <Panel id="latest">
              <section className={`${card} space-y-2 px-4 py-3`}>
                <div className="flex flex-wrap items-baseline justify-end gap-2">
                  <Link href="/finance/payments" className="text-sm font-medium hover:underline">
                    {t("finance.allPayments")} →
                  </Link>
                </div>
                <PaymentsTable payments={data.latest} />
              </section>
            </Panel>
          )}
          {tab === "languages" && (
            <Panel id="languages">
              <LanguagesCard />
            </Panel>
          )}
        </>
      )}
    </>
  );
}

/** What the languages cost and bring (the portal's ADR 0256): the measurements for its price report. */
function LanguagesCard() {
  const { data, error } = useData(loadLanguages);
  return (
    <section className={`${card} space-y-3 px-4 py-3 text-sm`}>
      <More text={t("finance.languages.intro")} className="text-slate-600" />
      <Alert text={error} />
      {data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Tile
              label={t("finance.languages.charsPerHour")}
              value={data.charsPerHour.median === null ? "–" : number.format(data.charsPerHour.median)}
              hint={
                data.charsPerHour.median === null
                  ? t("finance.languages.noTopics")
                  : t("finance.languages.charsPerHourHint", {
                      topics: data.charsPerHour.topics,
                      low: number.format(data.charsPerHour.low ?? 0),
                      high: number.format(data.charsPerHour.high ?? 0),
                    })
              }
            />
            <Tile
              label={t("finance.languages.perMillion")}
              value={data.actualPerMillionEur === null ? "–" : euro(data.actualPerMillionEur)}
              hint={
                data.actualPerMillionEur === null
                  ? t("finance.languages.noTranslations")
                  : t("finance.languages.perMillionHint", { price: euro(data.deeplPerMillionEur) })
              }
            />
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            <div>
              <h3 className="font-semibold">{t("finance.languages.orders")}</h3>
              {data.orders.length ? (
                <ul className="space-y-1">
                  {data.orders.map((o) => (
                    <li key={o.language} className="flex justify-between gap-3">
                      <span>{o.language}</span>
                      <span className="text-slate-500">
                        {t("finance.languages.ordersRow", { count: o.count, last30: o.last30Days, done: o.done })}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-slate-500">{t("finance.languages.noOrders")}</p>
              )}
            </div>
            <div>
              <h3 className="font-semibold">{t("finance.languages.spread")}</h3>
              <ul className="space-y-1">
                {data.spread.map((s) => (
                  <li key={s.languages}>
                    {t("finance.languages.spreadRow", {
                      languages: s.languages === 4 ? "4+" : s.languages,
                      available: s.available,
                      ordered: s.ordered,
                    })}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="font-semibold">{t("finance.languages.translations")}</h3>
              {data.translations.length ? (
                <ul className="space-y-1">
                  {data.translations.map((r) => (
                    <li key={r.language}>
                      <div className="flex justify-between gap-3">
                        <span>{r.language}</span>
                        <span className="text-slate-500">
                          {t("finance.languages.translationsRow", {
                            jobs: r.jobs,
                            chars: number.format(r.chars),
                            cost: euro(r.costEur),
                          })}
                        </span>
                      </div>
                      {r.viaModel > 0 && (
                        <div className="text-xs text-slate-500">
                          {t("finance.languages.viaModel", { count: r.viaModel })}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-slate-500">{t("finance.languages.noTranslations")}</p>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
