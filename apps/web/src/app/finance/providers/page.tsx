"use client";

import { useCallback, useState, type ReactNode } from "react";
import { Alert, button, card, Shell, Title, useMay, useData } from "@/components/shell";
import { Dialog } from "@/components/dialog";
import { More } from "@/components/parts";
import { t, type MessageKey } from "@/lib/i18n";
import { AdyenKeys, AdyenSection } from "./adyen";
import { MangopayKeys, MangopaySection } from "./mangopay";
import { MollieKeys, MollieSection } from "./mollie";
import { StripeKeys, StripeSection } from "./stripe";
import { KEYS, loadAll, NAMES, type All, type Frame, type Key, type KeysProps } from "./types";
import { VivaKeys, VivaSection } from "./viva";

/** A connected provider's part, and its keys dialog for adding it. */
const SECTION: Record<Key, (d: All, f: Frame) => ReactNode> = {
  stripe: (d, f) => d.stripe && <StripeSection key="stripe" s={d.stripe} frame={f} />,
  mollie: (d, f) => d.mollie && <MollieSection key="mollie" m={d.mollie} frame={f} />,
  mangopay: (d, f) => d.mangopay && <MangopaySection key="mangopay" m={d.mangopay} frame={f} />,
  adyen: (d, f) => d.adyen && <AdyenSection key="adyen" a={d.adyen} frame={f} />,
  viva: (d, f) => d.viva && <VivaSection key="viva" v={d.viva} frame={f} />,
};
const ADD: Record<Key, (d: All, p: KeysProps) => ReactNode> = {
  stripe: (d, p) => d.stripe && <StripeKeys s={d.stripe} {...p} />,
  mollie: (d, p) => d.mollie && <MollieKeys m={d.mollie} {...p} />,
  mangopay: (d, p) => d.mangopay && <MangopayKeys m={d.mangopay} {...p} />,
  adyen: (d, p) => d.adyen && <AdyenKeys key={p.open ? "open" : "closed"} a={d.adyen} {...p} />,
  viva: (d, p) => d.viva && <VivaKeys key={p.open ? "open" : "closed"} v={d.viva} {...p} />,
};

/**
 * The platform's accounts at the payment providers. Only connected ones are listed, each folded to
 * its state; "Add payment provider" offers the others in a dialog: pick one, then its setup as steps.
 * An opened provider shows its facts and addresses; "Change keys" opens its keys in a dialog.
 */
export default function ProvidersPage() {
  return (
    <Shell>
      <ProvidersBody />
    </Shell>
  );
}

function ProvidersBody() {
  const write = useMay("finance");
  const load = useCallback(loadAll, []);
  const { data, error, busy, act, reload } = useData(load);
  const [adding, setAdding] = useState<Key | "pick" | null>(null);
  const [open, setOpen] = useState<Key | null>(null);
  const [notice, setNotice] = useState<{ key: Key; text: string } | null>(null);
  const connected = data ? KEYS.filter((k) => data[k]?.configured) : [];
  const free = data ? KEYS.filter((k) => data[k] && !data[k].configured) : [];
  const frame = (k: Key): Frame => ({
    write,
    busy,
    act,
    reload,
    error: open === k ? error : null,
    open: open === k,
    onToggle: (o) => setOpen(o ? k : null),
    notice: notice?.key === k ? notice.text : null,
    onNotice: (text) => setNotice(text ? { key: k, text } : null),
  });
  // Connected: the one just added is listed, open, with its webhook addresses to copy.
  const added = (k: Key) => (text?: string) => {
    setAdding(null);
    setOpen(k);
    setNotice(text ? { key: k, text } : null);
  };

  return (
    <>
      <Title title={t("providers.title")} intro={t("providers.intro")} />
      {!data && <Alert text={error} />}
      {data && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-slate-900">
              {t("providers.connectedTitle", { count: connected.length })}
            </h2>
            {write && free.length > 0 && (
              <button type="button" className={button} onClick={() => setAdding("pick")}>
                + {t("providers.add")}
              </button>
            )}
          </div>
          <PickDialog open={adding === "pick"} free={free} onPick={setAdding} onClose={() => setAdding(null)} />
          {adding &&
            adding !== "pick" &&
            ADD[adding](data, {
              open: true,
              adding: true,
              onClose: () => setAdding(null),
              reload,
              onSaved: added(adding),
            })}
          {connected.length === 0 && (
            <div className={`${card} px-4 py-6 text-center text-sm text-slate-500`}>
              <p>{t("providers.none")}</p>
              {!write && <p className="mt-1 text-xs">{t("providers.readOnly")}</p>}
            </div>
          )}
          <div className="space-y-3">{connected.map((k) => SECTION[k](data, frame(k)))}</div>
          {connected.length > 0 && <More text={t("providers.takesEffect")} className="text-xs text-slate-500" />}
        </>
      )}
    </>
  );
}

/** Adding, first step: which provider. */
function PickDialog({
  open,
  free,
  onPick,
  onClose,
}: {
  open: boolean;
  free: Key[];
  onPick: (k: Key) => void;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onClose={onClose} size="lg" title={t("providers.pickTitle")}>
      <ul className="grid gap-2 sm:grid-cols-2" aria-label={t("providers.pickTitle")}>
        {free.map((k) => (
          <li key={k}>
            <button
              type="button"
              className="h-full w-full rounded-xl border border-slate-200 px-3 py-2.5 text-left hover:border-brand-500 hover:bg-slate-50"
              onClick={() => onPick(k)}
            >
              <span className="block font-semibold">{NAMES[k]}</span>
              <span className="block text-xs text-slate-500">{t(`providers.${k}.pick` as MessageKey)}</span>
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
