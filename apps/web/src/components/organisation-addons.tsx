"use client";

import { useCallback, useEffect, useState } from "react";
import { field, number, quiet, when } from "@/components/shell";
import { FormDialog, useDialog } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { api } from "@/lib/api";
import { money } from "@/lib/finance";
import { date } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";

/** As the console's GET /api/organisations/:id/addons answers (addons.ts); each part null while the portal doesn't keep it yet. */
export interface AddonInfo {
  catalogue:
    | {
        key: string;
        kind: "recurring" | "one_time" | "on_request";
        maxQuantity: number;
        plans: string[];
        published: boolean;
      }[]
    | null;
  manual: { plan: string; addons: Record<string, number> } | null;
  orders:
    | {
        id: string;
        addon: string;
        quantity: number;
        amountCents: number | null;
        currency: string;
        status: string;
        message: string;
        createdAt: string;
        paidAt: string | null;
      }[]
    | null;
  runCredits: {
    left: number;
    packs: {
      id: string;
      runs: number;
      left: number;
      expiresAt: string;
      note: string;
      fromOrder: boolean;
      createdAt: string;
    }[];
  } | null;
}

/** An organisation's add-ons, for those who read the finance area; null while loading or for anyone else. */
export function useOrganisationAddons(orgId: string) {
  const [info, setInfo] = useState<AddonInfo | null>(null);
  const reload = useCallback(
    () => api<AddonInfo>(`/organisations/${orgId}/addons`).then(setInfo, () => setInfo(null)),
    [orgId],
  );
  useEffect(() => void reload(), [reload]);
  return { info, setInfo, reload };
}

const recurring = (info: AddonInfo | null) => info?.catalogue?.filter((a) => a.kind === "recurring") ?? [];

/**
 * The recurring add-ons given with a plan set by hand, as fields of the plan's form (`addon.<key>`).
 * Nothing while the portal doesn't keep add-ons.
 */
export function GivenAddonFields({ info, disabled }: { info: AddonInfo | null; disabled: boolean }) {
  const list = recurring(info);
  if (!list.length) return null;
  return (
    <fieldset className="flex flex-wrap items-end gap-2">
      <legend className="mb-1 font-medium">{t("organisations.addons.given")}</legend>
      {list.map((a) => (
        <label key={a.key} className="grid gap-1">
          {t(`pricing.addons.names.${a.key}` as MessageKey)}
          <input
            className={`${field} w-28`}
            name={`addon.${a.key}`}
            type="number"
            min={0}
            max={a.maxQuantity}
            defaultValue={info?.manual?.addons[a.key] ?? 0}
            disabled={disabled}
          />
        </label>
      ))}
      <p className="w-full text-xs text-slate-500">{t("organisations.addons.givenHint")}</p>
    </fieldset>
  );
}

/** The add-ons from the plan's form, for PUT /organisations/:id/plan; undefined (unchanged) where the form had none. */
export function givenAddonsOf(f: FormData, info: AddonInfo | null): Record<string, number> | undefined {
  const list = recurring(info);
  if (!list.length) return undefined;
  return Object.fromEntries(list.map((a) => [a.key, Math.max(0, Math.round(Number(f.get(`addon.${a.key}`) || 0)))]));
}

/** What the organisation bought or asked for, its packs of course factory runs, and giving it runs (in a dialog). */
export function OrganisationAddons({
  orgId,
  info,
  canWrite,
  onChange,
}: {
  orgId: string;
  info: AddonInfo | null;
  canWrite: boolean;
  onChange: (next: AddonInfo) => void;
}) {
  const give = useDialog();
  if (!info || (!info.orders && !info.runCredits)) return null;
  const name = (key: string) => t(`pricing.addons.names.${key}` as MessageKey);
  return (
    <div className="space-y-3 text-sm">
      {info.runCredits && (
        <Fold
          title={t("organisations.addons.packs")}
          meta={t("organisations.addons.runsLeft", { runs: number.format(info.runCredits.left) })}
          aside={
            canWrite && (
              <button type="button" className={quiet} onClick={() => give.show()}>
                {t("organisations.addons.give")}
              </button>
            )
          }
        >
          {info.runCredits.packs.length === 0 ? (
            <p className="text-slate-500">{t("organisations.addons.noPacks")}</p>
          ) : (
            <ul className="space-y-0.5 text-slate-600">
              {info.runCredits.packs.map((p) => (
                <li key={p.id}>
                  {t("organisations.addons.pack", {
                    left: number.format(p.left),
                    runs: number.format(p.runs),
                    until: date(p.expiresAt),
                  })}
                  {" · "}
                  {p.fromOrder ? t("organisations.addons.bought") : p.note || t("organisations.addons.givenByTeam")}
                </li>
              ))}
            </ul>
          )}
        </Fold>
      )}
      <FormDialog
        {...give.props}
        title={t("organisations.addons.give")}
        submitLabel={t("organisations.addons.give")}
        onSubmit={async (f) => {
          onChange(
            await api<AddonInfo>(`/organisations/${orgId}/run-credits`, {
              runs: Number(f.get("runs") || 0),
              note: String(f.get("note") ?? "").trim(),
            }),
          );
        }}
      >
        <label className="grid gap-1">
          {t("organisations.addons.runs")}
          <input className={`${field} w-28`} name="runs" type="number" min={1} max={10000} required autoFocus />
        </label>
        <label className="grid gap-1">
          {t("organisations.addons.why")}
          <input className={field} name="note" maxLength={500} required />
        </label>
      </FormDialog>
      {info.orders && (
        <Fold
          title={t("organisations.addons.orders")}
          meta={String(info.orders.length)}
          open={info.orders.some((o) => o.status === "requested")}
        >
          {info.orders.length === 0 ? (
            <p className="text-slate-500">{t("organisations.addons.noOrders")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead className="text-xs text-slate-500">
                  <tr>
                    <th className="py-1 font-normal">{t("organisations.addons.addon")}</th>
                    <th className="font-normal">{t("organisations.addons.quantity")}</th>
                    <th className="font-normal">{t("organisations.addons.amount")}</th>
                    <th className="font-normal">{t("organisations.addons.status")}</th>
                    <th className="font-normal">{t("organisations.created")}</th>
                  </tr>
                </thead>
                <tbody>
                  {info.orders.map((o) => (
                    <tr key={o.id} className="border-t border-slate-100">
                      <td className="py-1">{name(o.addon)}</td>
                      <td className="tabular-nums">{number.format(o.quantity)}</td>
                      <td className="tabular-nums">
                        {o.amountCents === null ? t("organisations.addons.toQuote") : money(o.amountCents, o.currency)}
                      </td>
                      <td>{t(`organisations.addons.statuses.${o.status}` as MessageKey)}</td>
                      <td>{when(o.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Fold>
      )}
    </div>
  );
}
