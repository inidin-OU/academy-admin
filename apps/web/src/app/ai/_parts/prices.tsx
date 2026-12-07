"use client";

/** List prices from the price sync, and the prices card. */
import { Fold } from "@/components/fold";
import { More } from "@/components/parts";
import { Alert, field, quiet, when } from "@/components/shell";
import {
  belowListPrice,
  type ListPrice,
  type ModelPrice,
  money,
  PRICE_FLAGGED,
  PRICE_SOURCES,
  type PriceSource,
  type PriceView,
} from "@/lib/ai";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { useContext, useState } from "react";
import { ListPrices } from "./price-context";
import { aiError, tk } from "./common";
import { STATUS_TONE } from "./price-status";

export function ListPriceLine({
  price,
  busy,
  onApply,
}: {
  price: ModelPrice;
  busy: boolean;
  onApply: (source: "confident" | PriceSource) => void;
}) {
  const shownPrice = (p: ListPrice) => t("ai.providers.modelPrice", { input: money(p.input), output: money(p.output) });
  const listed = PRICE_SOURCES.filter((s) => price.sources[s]);
  const flagged = PRICE_FLAGGED.includes(price.status);
  return (
    <span className="mt-0.5 block text-xs text-slate-500" data-testid="ai-list-price">
      <span className={`mr-1 rounded px-1.5 py-0.5 ${STATUS_TONE[price.status]}`}>
        {tk(`ai.prices.status.${price.status}`)}
      </span>
      {price.confident
        ? t("ai.prices.list", { price: shownPrice(price.confident), date: when(price.checkedAt) })
        : listed.map((s) => `${tk(`ai.prices.sources.${s}`)}: ${shownPrice(price.sources[s]!)}`).join(" · ")}
      {price.confident && flagged && listed.length > 0 && (
        <span className="block">
          {listed.map((s) => `${tk(`ai.prices.sources.${s}`)}: ${shownPrice(price.sources[s]!)}`).join(" · ")}
        </span>
      )}
      {flagged && (
        <span className="mt-1 flex flex-wrap gap-1">
          {price.confident ? (
            <button
              type="button"
              className={`${quiet} px-2 py-0.5 text-xs`}
              disabled={busy}
              onClick={() => onApply("confident")}
            >
              {t("ai.prices.apply")}
            </button>
          ) : (
            listed.map((s) => (
              <button
                key={s}
                type="button"
                className={`${quiet} px-2 py-0.5 text-xs`}
                disabled={busy}
                onClick={() => onApply(s)}
              >
                {t("ai.prices.applyFrom", { source: tk(`ai.prices.sources.${s}`) })}
              </button>
            ))
          )}
        </span>
      )}
    </span>
  );
}

/** The price sync at a glance: the last run, what it found, its two settings, and running it now. */
export function PricesCard({ prices, onPrices }: { prices: PriceView | null; onPrices: (p: PriceView) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tolerance, setTolerance] = useState<string | null>(null);
  const run = async (fn: () => Promise<{ prices: PriceView }>) => {
    setBusy(true);
    setError(null);
    try {
      onPrices((await fn()).prices);
    } catch (e) {
      setError(aiError(e));
    } finally {
      setBusy(false);
    }
  };
  if (!prices) return null;
  const c = prices.run.counts;
  const flagged = PRICE_FLAGGED.reduce((n, s) => n + (c[s] ?? 0), 0);
  return (
    <Fold
      testId="ai-prices"
      title={t("ai.prices.title")}
      tone={flagged || prices.run.error ? "warn" : "default"}
      meta={
        prices.run.finishedAt
          ? t("ai.prices.metaLine", { date: when(prices.run.finishedAt), flagged })
          : t("ai.prices.never")
      }
      aside={
        <button
          type="button"
          className={quiet}
          disabled={busy}
          onClick={() => void run(() => api("/ai/prices/sync", {}))}
        >
          {busy ? t("ai.prices.syncing") : t("ai.prices.sync")}
        </button>
      }
    >
      <More text={t("ai.prices.hint")} className="text-xs text-slate-500" />
      <p className="text-xs">
        {prices.run.finishedAt
          ? t("ai.prices.last", {
              date: when(prices.run.finishedAt),
              models: c.models ?? 0,
              found: c.found ?? 0,
              applied: c.applied ?? 0,
              flagged,
            })
          : t("ai.prices.never")}
        {prices.run.usdPerEur &&
          prices.run.rateDate &&
          ` ${t("ai.prices.rate", { rate: prices.run.usdPerEur, date: prices.run.rateDate })}`}
      </p>
      {prices.run.error && (
        <p className="text-xs text-amber-800">{t("ai.prices.error", { error: prices.run.error })}</p>
      )}
      <div className="flex flex-wrap items-center gap-4 text-xs">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className="size-4"
            checked={prices.settings.autoApply}
            disabled={busy}
            onChange={(e) =>
              void run(() => api("/ai/prices/settings", undefined, "PUT", { autoApply: e.target.checked }))
            }
          />
          {t("ai.prices.autoApply")}
        </label>
        <label className="flex items-center gap-2">
          {t("ai.prices.tolerance")}
          <input
            className={`${field} w-20`}
            type="number"
            min={1}
            max={50}
            step={1}
            value={tolerance ?? String(Math.round(prices.settings.tolerance * 100))}
            onChange={(e) => setTolerance(e.target.value)}
            onBlur={() => {
              if (tolerance !== null && Number(tolerance) >= 1)
                void run(() =>
                  api("/ai/prices/settings", undefined, "PUT", { tolerance: Number(tolerance) / 100 }),
                ).then(() => setTolerance(null));
            }}
          />
          %
        </label>
      </div>
      <Alert text={error} />
    </Fold>
  );
}

/** A price far below the model's list price: most likely the cache price entered for the model's own (it steers the course factory's choice and its cost caps). */
export function ListPriceNote({
  model,
  input,
  output,
}: {
  model: string;
  input: number | null;
  output: number | null;
}) {
  const list = belowListPrice(model, input, output, useContext(ListPrices));
  if (!list) return null;
  return (
    <span className="mt-0.5 block text-xs text-amber-800">
      {t("ai.providers.belowListPrice", { input: money(list.input), output: money(list.output) })}
    </span>
  );
}
