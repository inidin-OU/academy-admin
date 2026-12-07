"use client";

/** The marketplace's state in a line, and the term changes announced to organisations. */
import Link from "next/link";
import { card, quiet, when } from "@/components/shell";
import { useConfirm } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { More } from "@/components/parts";
import { t, type MessageKey } from "@/lib/i18n";
import { euros, percent, type MarketplaceView, type SaleModel, type TermKey } from "@/lib/marketplace";
import { pk } from "./common";

/** A term's value as the page shows it. */
function termValue(k: TermKey, v: string | number | null | undefined): string {
  if (v === null || v === undefined) return t("marketplace.terms.default");
  if (k === "commissionBps") return `${percent(Number(v))} %`;
  if (k === "commissionFixedCents") return `${euros(Number(v))} €`;
  if (k === "holdDays") return t("marketplace.terms.days", { n: Number(v) });
  if (k === "saleModel") return t(`marketplace.models.${v as SaleModel}`);
  return t(`marketplace.terms.values.${String(v)}` as MessageKey);
}

/**
 * The changes of the terms announced to the organisations (the portal's ADR 0331, P2B Art. 3): while
 * the marketplace is on, a new sale model, commission, holding period, payout interval or rule for
 * refunds and disputes takes effect 15 days after the portal mailed the organisations it affects.
 * Administrators withdraw one before then.
 */
export function TermChanges({
  view,
  admin,
  busy,
  withdraw,
}: {
  view: MarketplaceView;
  admin: boolean;
  busy: boolean;
  withdraw: (id: string) => Promise<unknown>;
}) {
  const ask = useConfirm();
  if (!view.termChanges.length)
    return view.enabled ? <More text={t("marketplace.terms.rule")} className="text-xs text-slate-500" /> : null;
  const coming = view.termChanges
    .filter((c) => c.status === "announcing" || c.status === "announced")
    .map((c) => c.effectiveAt)
    .filter((d): d is string => !!d)
    .sort();
  return (
    <Fold
      title={`${t("marketplace.terms.title")} (${view.termChanges.length})`}
      tone={coming.length ? "warn" : "default"}
      meta={coming.length ? t("marketplace.terms.next", { date: when(coming[0]) }) : undefined}
    >
      {ask.element}
      <More text={t("marketplace.terms.rule")} className="text-slate-600" />
      <ul className="divide-y divide-slate-100">
        {view.termChanges.map((c) => (
          <li key={c.id} className="flex flex-wrap items-start justify-between gap-3 py-2">
            <div className="space-y-0.5">
              <p className="font-medium">{c.organisation ?? t("marketplace.terms.defaults")}</p>
              {(Object.keys(c.terms) as TermKey[]).map((k) => (
                <p key={k}>
                  {t(`marketplace.terms.keys.${k}` as MessageKey)}: {termValue(k, c.previous[k])} →{" "}
                  {termValue(k, c.terms[k])}
                </p>
              ))}
              <p className="text-xs text-slate-500">
                {t(`marketplace.terms.status.${c.status}` as MessageKey, {
                  date: when(c.effectiveAt ?? c.appliedAt ?? c.cancelledAt),
                  sent: when(c.notifiedAt),
                  n: c.notified ?? 0,
                })}
                {" · "}
                {t("marketplace.terms.by", { email: c.requestedBy, date: when(c.requestedAt) })}
              </p>
            </div>
            {admin && (c.status === "announcing" || c.status === "announced") && (
              <button
                type="button"
                className={quiet}
                disabled={busy}
                onClick={() =>
                  void ask
                    .confirm({
                      title: t("marketplace.terms.withdraw"),
                      body: t("marketplace.terms.confirmWithdraw"),
                      confirmLabel: t("marketplace.terms.withdraw"),
                    })
                    .then((ok) => {
                      if (ok) void withdraw(c.id);
                    })
                }
              >
                {t("marketplace.terms.withdraw")}
              </button>
            )}
          </li>
        ))}
      </ul>
    </Fold>
  );
}

/** Where the marketplace stands, above every tab: on or off, how it sells, the ways money goes out, and the pages of its daily work. */
export function StatusLine({ view }: { view: MarketplaceView }) {
  const ways = view.payouts.providers.map((x) => t(pk(`providers.${x}`))).join(", ");
  return (
    <div className={`${card} flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm`}>
      <span
        className={`rounded px-2 py-0.5 text-xs font-semibold ${view.enabled ? "bg-emerald-100 text-emerald-900" : "bg-slate-100"}`}
      >
        {t(view.enabled ? "marketplace.on" : "marketplace.off")}
      </span>
      <span className="text-slate-600">
        {view.saleModel ? t(`marketplace.models.${view.saleModel}`) : t("marketplace.noModel")}
      </span>
      <span className="text-slate-600">{ways ? t("marketplace.waysAre", { ways }) : t("marketplace.noWays")}</span>
      <span className="flex-1" />
      <Link className="text-brand-600 hover:underline" href="/finance/marketplace/balances">
        {t("pages.marketplaceBalances")}
      </Link>
      <Link className="text-brand-600 hover:underline" href="/finance/marketplace/runs">
        {t("pages.payoutRuns")}
      </Link>
    </div>
  );
}
