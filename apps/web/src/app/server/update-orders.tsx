"use client";

/**
 * Server → Updates (ADR 0029): the dialog that confirms an order before it goes (a fresh second step: a passkey, or
 * the password and the code), and a server's last orders with their answers.
 */
import { useState } from "react";
import { ConfirmAgain } from "@/components/confirm-again";
import { Dialog } from "@/components/dialog";
import { button, quiet, when } from "@/components/shell";
import { t, type MessageKey } from "@/lib/i18n";
import type { Order } from "./update-model";

/** What waits for confirming: the sentence that says it, and what sends it. */
export interface Pending {
  text: string;
  send: () => Promise<unknown>;
}

/**
 * The order shown in words; it is sent only once the session is confirmed (within ten minutes of a second step,
 * which the API checks again).
 */
export function ConfirmOrder({ pending, onClose }: { pending: Pending | null; onClose: () => void }) {
  const [fresh, setFresh] = useState(false);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      await pending.send();
      onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={!!pending}
      onClose={onClose}
      title={t("serverUpdates.confirm.title")}
      footer={
        <>
          <button type="button" className={quiet} onClick={onClose}>
            {t("serverUpdates.confirm.cancel")}
          </button>
          <button type="button" className={button} disabled={!fresh || busy} onClick={() => void go()}>
            {t("serverUpdates.confirm.send")}
          </button>
        </>
      }
    >
      <p className="mb-3 text-sm font-medium">{pending?.text}</p>
      <ConfirmAgain hint={t("serverUpdates.confirm.hint")} mode="bare" titled={false} onFresh={() => setFresh(true)} />
    </Dialog>
  );
}

const TONE: Record<Order["state"], string> = {
  waiting: "text-slate-600",
  fetched: "text-amber-700",
  done: "text-emerald-700",
  refused: "text-red-700",
  failed: "text-red-700",
  expired: "text-slate-500",
};

/** A server's last orders, newest first: what was asked, its state, why it was refused, and its output. */
export function OrderList({ orders }: { orders: Order[] }) {
  if (orders.length === 0) return <p className="text-xs text-slate-500">{t("serverUpdates.noOrders")}</p>;
  return (
    <ul className="space-y-1 text-xs">
      {orders.map((o) => (
        <li key={o.id} className="rounded border border-slate-100 px-2 py-1">
          <span className="font-medium">{t(`serverUpdates.actions.${o.action}` as MessageKey)}</span>
          {o.packages.length > 0 && (
            <span className="text-slate-500"> · {t("serverUpdates.packageCount", { count: o.packages.length })}</span>
          )}
          {o.units.length > 0 && <span className="font-mono text-slate-500"> · {o.units.join(", ")}</span>}
          <span className={`ml-1 ${TONE[o.state]}`}>
            · {t(`serverUpdates.states.${o.state}` as MessageKey)} · {when(o.finishedAt ?? o.createdAt)}
          </span>
          {o.reason && <p className="text-red-700">{o.reason}</p>}
          {o.unitStates.length > 0 && (
            <p className="font-mono text-slate-600">{o.unitStates.map((u) => `${u.unit}: ${u.state}`).join(" · ")}</p>
          )}
          {o.output && (
            <details>
              <summary className="cursor-pointer text-slate-500">{t("serverUpdates.output")}</summary>
              <pre className="mt-1 max-h-64 overflow-auto bg-slate-50 p-2 whitespace-pre-wrap">{o.output}</pre>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}
