"use client";

/** The add-ons tab: the add-ons for organisations. */
import { Fold } from "@/components/fold";
import { More } from "@/components/parts";
import { Panel } from "@/components/tabs";
import { ADDON_EFFECTS, calculateAddon, euro, type PricingCosts } from "@/lib/finance";
import { t, type MessageKey } from "@/lib/i18n";
import { HOURLY, int, PLANS, without, type Addon, type View } from "./model";
import { NumberInput } from "./number-input";

/** An add-on's price, cost and margins, monthly and yearly, and the lowest price for the target margin. */
function AddonCalc({ a, r, c, per }: { a: Addon; r: ReturnType<typeof calculateAddon>; c: PricingCosts; per: string }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-lg bg-slate-50 p-3 text-xs sm:grid-cols-4">
      <dt className="text-slate-500">{t(`pricing.addons.calc.price${per}` as MessageKey)}</dt>
      <dd>{r.price ? euro(r.price) : "–"}</dd>
      <dt className="text-slate-500">{t("pricing.addons.calc.cost")}</dt>
      <dd>{euro(r.cost)}</dd>
      <dt className="text-slate-500">{t("pricing.calc.payment")}</dt>
      <dd>{r.price ? euro(r.payment) : "–"}</dd>
      <dt className="text-slate-500">{t("pricing.addons.calc.margin")}</dt>
      <dd>
        {r.margin === null ? (
          "–"
        ) : (
          <span className={r.margin < c.targetMargin ? "font-semibold text-red-700" : "text-emerald-800"}>
            {r.margin} %
          </span>
        )}
      </dd>
      {a.kind === "recurring" && (
        <>
          <dt className="text-slate-500">{t("pricing.addons.calc.marginYearly")}</dt>
          <dd>
            {r.marginYearly === null ? (
              "–"
            ) : (
              <span className={r.marginYearly < c.targetMargin ? "font-semibold text-red-700" : "text-emerald-800"}>
                {r.marginYearly} %
              </span>
            )}
          </dd>
        </>
      )}
      <dt className="text-slate-500">{t("pricing.addons.calc.minPrice", { target: c.targetMargin })}</dt>
      <dd>{Number.isFinite(r.minPrice) ? euro(r.minPrice) : "–"}</dd>
    </dl>
  );
}

/** One add-on: its prices by kind, how many, its cost, the plans it is for, what it adds, and its margins. */
function AddonFold({
  a,
  c,
  write,
  setAddon,
}: {
  a: Addon;
  c: PricingCosts;
  write: boolean;
  setAddon: (key: string, patch: Partial<Addon>) => void;
}) {
  const r = calculateAddon(a, c),
    hourly = HOURLY.includes(a.key);
  const effects = ADDON_EFFECTS.filter((q) => a.effect[q]).map(
    (q) => `+${a.effect[q]} ${t(`pricing.quota.${q}` as MessageKey)}`,
  );
  const per = a.kind === "recurring" ? "Month" : hourly ? "Hour" : "Once";
  return (
    <Fold
      key={a.key}
      title={
        <>
          {t(`pricing.addons.names.${a.key}` as MessageKey)}{" "}
          <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-normal">
            {t(`pricing.addons.kinds.${a.kind}` as MessageKey)}
          </span>
          {a.orderable === false && (
            <span
              className="ml-1 rounded bg-amber-50 px-1.5 py-0.5 text-xs font-normal text-amber-800"
              data-testid={`addon-not-orderable-${a.key}`}
            >
              {t("pricing.addons.notOrderable")}
            </span>
          )}
        </>
      }
      tone={r.margin !== null && r.margin < c.targetMargin ? "warn" : "default"}
      meta={[
        r.price ? `${euro(r.price)} ${t(`pricing.meta.per${per}` as MessageKey)}` : t("pricing.meta.noPrice"),
        r.margin !== null && Number.isFinite(r.margin) && t("pricing.meta.addonMargin", { margin: r.margin }),
      ]
        .filter(Boolean)
        .join(" · ")}
      aside={
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            disabled={!write || (a.orderable === false && !a.published)}
            checked={a.published}
            onChange={(e) => setAddon(a.key, { published: e.target.checked })}
          />
          {t("pricing.addons.published")}
        </label>
      }
    >
      <p className="text-xs text-slate-500">{t(`pricing.addons.kindHints.${a.kind}` as MessageKey)}</p>
      {a.orderable === false && <p className="text-xs text-amber-700">{t("pricing.addons.notOrderableHint")}</p>}
      <div className="grid gap-3 sm:grid-cols-3">
        {a.kind === "recurring" ? (
          <>
            <NumberInput
              label={t("pricing.addons.monthly")}
              scale={100}
              disabled={!write}
              value={a.monthlyCents}
              onChange={(v) => setAddon(a.key, { monthlyCents: Math.max(0, int(v)) })}
            />
            <NumberInput
              label={t("pricing.addons.yearly")}
              scale={100}
              optional
              disabled={!write}
              value={a.yearlyCents}
              onChange={(v) => setAddon(a.key, { yearlyCents: v === null ? null : Math.max(0, Math.round(v)) })}
            />
          </>
        ) : a.kind === "one_time" ? (
          <NumberInput
            label={t("pricing.addons.once")}
            scale={100}
            disabled={!write}
            value={a.onceCents}
            onChange={(v) => setAddon(a.key, { onceCents: Math.max(0, int(v)) })}
          />
        ) : (
          <NumberInput
            label={t(hourly ? "pricing.addons.hourly" : "pricing.addons.quoted")}
            scale={100}
            optional
            disabled={!write}
            value={a.onceCents}
            onChange={(v) => setAddon(a.key, { onceCents: v === null ? null : Math.max(0, Math.round(v)) })}
          />
        )}
        <NumberInput
          label={t("pricing.addons.maxQuantity")}
          disabled={!write}
          value={a.maxQuantity}
          onChange={(v) => setAddon(a.key, { maxQuantity: Math.min(1000, Math.max(1, int(v))) })}
        />
        <NumberInput
          label={t(`pricing.addons.cost${per}` as MessageKey)}
          scale={100}
          disabled={!write}
          value={a.costCents}
          onChange={(v) => setAddon(a.key, { costCents: int(v) })}
        />
      </div>
      <fieldset className="flex flex-wrap gap-x-4 gap-y-1">
        <legend className="mb-1 text-sm font-medium">{t("pricing.addons.plans")}</legend>
        {PLANS.map((k) => (
          <label key={k} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              disabled={!write}
              checked={a.plans.includes(k)}
              onChange={(e) =>
                setAddon(a.key, {
                  plans: e.target.checked
                    ? PLANS.filter((x) => x === k || a.plans.includes(x))
                    : a.plans.filter((x) => x !== k),
                })
              }
            />
            {t(`organisations.plans.${k}` as MessageKey)}
          </label>
        ))}
      </fieldset>
      <Fold
        title={t("pricing.addons.effect")}
        meta={effects.length ? effects.join(", ") : t("pricing.addons.noEffect")}
      >
        <More text={t("pricing.addons.effectHint")} className="text-xs text-slate-500" />
        <div className="grid gap-3 sm:grid-cols-3">
          {ADDON_EFFECTS.map((q) => (
            <NumberInput
              key={q}
              label={t(`pricing.quota.${q}` as MessageKey)}
              optional
              disabled={!write}
              value={a.effect[q] ?? null}
              onChange={(v) =>
                setAddon(a.key, {
                  effect: v === null || int(v) === 0 ? without(a.effect, q) : { ...a.effect, [q]: int(v) },
                })
              }
            />
          ))}
        </div>
      </Fold>
      <AddonCalc a={a} r={r} c={c} per={per} />
    </Fold>
  );
}

/** The add-ons for organisations, one fold each. */
export function AddonsTab({
  view,
  write,
  setAddon,
}: {
  view: View;
  write: boolean;
  setAddon: (key: string, patch: Partial<Addon>) => void;
}) {
  const c = view.costs;
  return (
    <Panel id="addons">
      <More text={t("pricing.addons.hint")} />
      {view.addons === null && <p className="text-sm text-slate-500">{t("pricing.addons.outdated")}</p>}
      {view.addons?.map((a) => (
        <AddonFold key={a.key} a={a} c={c} write={write} setAddon={setAddon} />
      ))}
    </Panel>
  );
}
