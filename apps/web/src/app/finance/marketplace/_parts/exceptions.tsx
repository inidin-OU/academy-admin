"use client";

/** The exceptions tab: other ways or terms than the defaults, per organisation. */
import { button, card, quiet, when } from "@/components/shell";
import { More } from "@/components/parts";
import { RemoveException } from "../remove-exception";
import { t } from "@/lib/i18n";
import { euros, percent, type MarketplaceException, type MarketplaceView } from "@/lib/marketplace";
import { ExceptionDialog } from "./exception-dialog";
import { providerName, useExceptionForm } from "./exception-form";

const way = (v: boolean | null) =>
  t(
    v === null
      ? "marketplace.exceptions.byDefault"
      : v
        ? "marketplace.exceptions.allowed"
        : "marketplace.exceptions.notAllowed",
  );

/** What an exception changes, in a line, with edit and remove for admins. */
function ExceptionLine({
  x,
  view,
  admin,
  busy,
  act,
  edit,
}: {
  x: MarketplaceException;
  view: MarketplaceView;
  admin: boolean;
  busy: boolean;
  act: <R>(fn: () => Promise<R>) => Promise<R | undefined>;
  edit: (x: MarketplaceException) => void;
}) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-2 py-2">
      <div className="min-w-0">
        <p className="font-medium">
          {x.name} <span className="text-xs font-normal text-slate-500">{x.slug}</span>
        </p>
        <p className="text-xs text-slate-500">
          {t("marketplace.exceptions.ownIs", { value: way(x.allowOwn) })} ·{" "}
          {t("marketplace.exceptions.marketplaceIs", { value: way(x.allowMarketplace) })}
          {x.saleModel && (
            <> · {t("marketplace.exceptions.modelIs", { value: t(`marketplace.models.${x.saleModel}`) })}</>
          )}
          {(x.commissionBps !== null || x.commissionFixedCents !== null) && (
            <>
              {" "}
              ·{" "}
              {t("marketplace.exceptions.commissionIs", {
                percent: percent(x.commissionBps ?? view.payouts.commission.bps),
                fixed: euros(x.commissionFixedCents ?? view.payouts.commission.fixedCents),
              })}
            </>
          )}
          {x.providers && (
            <>
              {" "}
              ·{" "}
              {t("marketplace.exceptions.providersIs", {
                value: x.providers.map(providerName).join(", ") || "–",
              })}
            </>
          )}
          {x.current && <> · {t(`marketplace.exceptions.current.${x.current}`)}</>}
          {x.updatedAt && <> · {when(x.updatedAt)}</>}
        </p>
        {x.note && <p className="text-xs text-slate-600">{x.note}</p>}
      </div>
      {admin && (
        <div className="flex gap-2">
          <button type="button" className={quiet} disabled={busy} onClick={() => edit(x)}>
            {t("marketplace.exceptions.edit")}
          </button>
          <RemoveException x={x} enabled={view.enabled} busy={busy} act={act} />
        </div>
      )}
    </li>
  );
}

/** Exceptions per organisation: other ways or terms than the defaults. */
export function Exceptions({
  view,
  admin,
  busy,
  act,
}: {
  view: MarketplaceView;
  admin: boolean;
  busy: boolean;
  act: <R>(fn: () => Promise<R>) => Promise<R | undefined>;
}) {
  const f = useExceptionForm(admin);
  const { reset, setFormOpen, edit } = f;

  return (
    <section className={`${card} space-y-4 px-4 py-4 text-sm`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold text-slate-900">{t("marketplace.exceptions.title")}</h2>
          <More
            text={t(view.enabled ? "marketplace.exceptions.intro" : "marketplace.exceptions.introOff")}
            className="text-slate-600"
          />
        </div>
        {admin && (
          <button
            type="button"
            className={button}
            onClick={() => {
              reset();
              setFormOpen(true);
            }}
          >
            + {t("marketplace.exceptions.add")}
          </button>
        )}
      </div>
      {view.exceptions.length === 0 ? (
        <p className="text-slate-500">{t("marketplace.exceptions.none")}</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {view.exceptions.map((x) => (
            <ExceptionLine key={x.tenantId} x={x} view={view} admin={admin} busy={busy} act={act} edit={edit} />
          ))}
        </ul>
      )}
      {admin && <ExceptionDialog f={f} view={view} act={act} />}
    </section>
  );
}
