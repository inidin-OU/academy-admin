"use client";

import Link from "next/link";
import { useState } from "react";
import { Alert, button, card, field, number, quiet, Shell, Title, useMay, useData, when } from "@/components/shell";
import { Dialog, useConfirm, useDialog } from "@/components/dialog";
import { Count, More, Rows, SummaryRow } from "@/components/parts";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { api, ApiError } from "@/lib/api";
import { centsOf, money } from "@/lib/finance";
import { errorText, t, type MessageKey } from "@/lib/i18n";

interface Line {
  description: string;
  quantity: number;
  unitCents: number;
}
interface Request {
  id: string;
  organisation: { id: string; name: string } | null;
  addon: string;
  quantity: number;
  currency: string;
  message: string;
  ticket: { id: string; number: string | null } | null;
  requestedBy: string | null;
  createdAt: string;
  unitCents: number | null;
  started: { lines: Line[]; invoiceMade: boolean } | null;
}
interface Invoice {
  orderId: string;
  organisation: { id: string; name: string } | null;
  lines: Line[];
  amountCents: number;
  currency: string;
  invoiceId: string | null;
  number: string | null;
  hostedUrl: string | null;
  stripeStatus: string | null;
  live: boolean;
  state: "sending" | "sent";
  sentAt: string | null;
  checkedAt: string | null;
}
interface View {
  available: boolean;
  requests: Request[];
  invoices: Invoice[];
}
const load = () => api<View>("/finance/addon-requests");
const addonName = (key: string) => t(`pricing.addons.names.${key}` as MessageKey);

/** Add-ons organisations asked for (hours, Enterprise onboarding): the team enters the lines and sends a Stripe invoice. */
export default function AddonInvoicesPage() {
  return (
    <Shell>
      <Body />
    </Shell>
  );
}

function Body() {
  const { data, error, reload } = useData(load);
  const write = useMay("addonInvoices");
  const [tab, setTab] = useTab(TABS);
  const writing = useDialog<Request>();
  const [checked, setChecked] = useState<Record<string, Invoice>>({});
  const [checkError, setCheckError] = useState<string | null>(null);

  async function check(id: string) {
    setCheckError(null);
    try {
      const r = await api<{ invoice: Invoice }>(`/finance/addon-invoices/${id}`);
      setChecked((c) => ({ ...c, [id]: r.invoice }));
    } catch (err) {
      setCheckError(errorText(err instanceof ApiError ? err.code : "error"));
    }
  }

  return (
    <>
      <Title title={t("addonInvoices.title")} intro={t("addonInvoices.intro")} />
      <Alert text={error} />
      {data && !data.available && <p className="text-sm text-slate-500">{t("addonInvoices.outdated")}</p>}
      {data?.available && (
        <>
          <Tabs
            tabs={TABS}
            value={tab}
            onPick={setTab}
            label={(k) => t(k === "waiting" ? "addonInvoices.waiting" : "addonInvoices.sent")}
            badge={(k) => (
              <Count n={k === "waiting" ? data.requests.length : data.invoices.length} warn={k === "waiting"} />
            )}
          />
          {tab === "waiting" && (
            <Panel id="waiting">
              <Rows empty={t("addonInvoices.noRequests")}>
                {data.requests.map((r) => (
                  <SummaryRow
                    key={r.id}
                    title={r.organisation?.name ?? "—"}
                    onOpen={() => writing.show(r)}
                    badges={
                      <>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">{addonName(r.addon)}</span>
                        {r.started && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">
                            {t("addonInvoices.started")}
                          </span>
                        )}
                      </>
                    }
                    meta={[
                      t("addonInvoices.about", { quantity: number.format(r.quantity) }),
                      t("addonInvoices.asked", { at: when(r.createdAt), by: r.requestedBy ?? "—" }),
                    ].join(" · ")}
                    aside={
                      <>
                        {r.ticket && (
                          <Link className="text-sm text-brand-600 hover:underline" href={`/tickets/${r.ticket.id}`}>
                            {t("addonInvoices.ticket", { number: r.ticket.number ?? "" })}
                          </Link>
                        )}
                        <button type="button" className={quiet} onClick={() => writing.show(r)}>
                          {write ? t(r.started ? "addonInvoices.sendAgain" : "addonInvoices.write") : t("ui.open")}
                        </button>
                      </>
                    }
                  />
                ))}
              </Rows>
              <Dialog
                {...writing.props}
                size="lg"
                title={
                  writing.value ? `${writing.value.organisation?.name ?? "—"} · ${addonName(writing.value.addon)}` : ""
                }
              >
                {writing.value && (
                  <RequestCard
                    key={writing.value.id}
                    r={writing.value}
                    write={write}
                    send={async (lines) => {
                      await api(`/finance/addon-requests/${writing.value!.id}/invoice`, { lines });
                      writing.close();
                      await reload();
                    }}
                  />
                )}
              </Dialog>
            </Panel>
          )}
          {tab === "sent" && (
            <Panel id="sent">
              <section className={`${card} space-y-2 px-4 py-3 text-sm`}>
                <Alert text={checkError} />
                {data.invoices.length === 0 ? (
                  <p className="text-slate-500">{t("addonInvoices.noInvoices")}</p>
                ) : (
                  <table className="w-full text-left">
                    <thead className="text-xs text-slate-500">
                      <tr>
                        <th className="py-1 font-normal">{t("addonInvoices.organisation")}</th>
                        <th className="font-normal">{t("addonInvoices.number")}</th>
                        <th className="font-normal">{t("addonInvoices.net")}</th>
                        <th className="font-normal">{t("addonInvoices.status")}</th>
                        <th className="font-normal">{t("addonInvoices.sentAt")}</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {data.invoices.map((i0) => {
                        const i = checked[i0.orderId] ?? i0;
                        return (
                          <tr key={i.orderId} className="border-t border-slate-100">
                            <td className="py-1">
                              {i.organisation?.name ?? "—"}
                              {!i.live && (
                                <span className="ml-1 rounded bg-amber-100 px-1 text-xs">
                                  {t("addonInvoices.test")}
                                </span>
                              )}
                            </td>
                            <td>
                              {i.hostedUrl ? (
                                <a
                                  className="text-brand-600 hover:underline"
                                  href={i.hostedUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  {i.number ?? t("addonInvoices.open")}
                                </a>
                              ) : (
                                (i.number ?? "—")
                              )}
                            </td>
                            <td className="tabular-nums">{money(i.amountCents, i.currency)}</td>
                            <td>
                              {i.stripeStatus ? t(`addonInvoices.statuses.${i.stripeStatus}` as MessageKey) : "—"}
                              {i.checkedAt && (
                                <span className="block text-xs text-slate-500">
                                  {t("addonInvoices.checked", { at: when(i.checkedAt) })}
                                </span>
                              )}
                            </td>
                            <td>{when(i.sentAt)}</td>
                            <td>
                              <button type="button" className={quiet} onClick={() => void check(i.orderId)}>
                                {t("addonInvoices.check")}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </section>
            </Panel>
          )}
        </>
      )}
    </>
  );
}

const TABS = ["waiting", "sent"] as const;

/** A request with its invoice lines: net, the catalogue's price as the default. */
function RequestCard({ r, write, send }: { r: Request; write: boolean; send: (lines: Line[]) => Promise<unknown> }) {
  const ask = useConfirm();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const first: Line[] = r.started?.lines ?? [
    { description: addonName(r.addon), quantity: r.quantity, unitCents: r.unitCents ?? 0 },
  ];
  const [lines, setLines] = useState<{ description: string; quantity: string; unit: string }[]>(
    first.map((l) => ({
      description: l.description,
      quantity: String(l.quantity),
      unit: (l.unitCents / 100).toFixed(2),
    })),
  );
  const fixed = !!r.started?.invoiceMade;
  const parsed = lines.map((l) => ({
    description: l.description.trim(),
    quantity: Number(l.quantity),
    unitCents: centsOf(l.unit) ?? 0,
  }));
  const ok = parsed.every(
    (l) => l.description.length >= 2 && Number.isInteger(l.quantity) && l.quantity >= 1 && l.unitCents >= 1,
  );
  const sum = parsed.reduce((n, l) => n + (Number.isFinite(l.quantity) ? l.quantity * l.unitCents : 0), 0);
  const set = (i: number, patch: Partial<(typeof lines)[number]>) =>
    setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  async function submit() {
    if (
      !(await ask.confirm({
        title: t(r.started ? "addonInvoices.sendAgain" : "addonInvoices.send"),
        body: t("addonInvoices.confirm", { organisation: r.organisation?.name ?? "—", amount: money(sum, r.currency) }),
      }))
    )
      return;
    setBusy(true);
    setFailed(null);
    try {
      await send(parsed);
    } catch (err) {
      setFailed(errorText(err instanceof ApiError ? err.code : "error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 text-sm">
      {ask.element}
      <div className="flex flex-wrap items-baseline gap-x-3">
        <span className="text-slate-600">{t("addonInvoices.about", { quantity: number.format(r.quantity) })}</span>
        <span className="text-slate-500">
          {t("addonInvoices.asked", { at: when(r.createdAt), by: r.requestedBy ?? "—" })}
        </span>
        {r.ticket && (
          <Link className="text-brand-600 hover:underline" href={`/tickets/${r.ticket.id}`}>
            {t("addonInvoices.ticket", { number: r.ticket.number ?? "" })}
          </Link>
        )}
      </div>
      {r.message && <p className="whitespace-pre-wrap rounded-lg bg-slate-50 px-3 py-2 text-slate-700">{r.message}</p>}
      {fixed && <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">{t("addonInvoices.fixed")}</p>}
      <div className="space-y-2">
        {lines.map((l, i) => (
          <div key={i} className="flex flex-wrap items-end gap-2">
            <label className="grid min-w-64 flex-1 gap-1">
              {t("addonInvoices.description")}
              <input
                className={field}
                value={l.description}
                maxLength={500}
                disabled={!write || fixed}
                onChange={(e) => set(i, { description: e.target.value })}
              />
            </label>
            <label className="grid gap-1">
              {t("addonInvoices.quantity")}
              <input
                className={`${field} w-24`}
                inputMode="numeric"
                value={l.quantity}
                disabled={!write || fixed}
                onChange={(e) => set(i, { quantity: e.target.value })}
              />
            </label>
            <label className="grid gap-1">
              {t("addonInvoices.unit")}
              <input
                className={`${field} w-32`}
                inputMode="decimal"
                value={l.unit}
                disabled={!write || fixed}
                onChange={(e) => set(i, { unit: e.target.value })}
              />
            </label>
            {write && !fixed && lines.length > 1 && (
              <button type="button" className={quiet} onClick={() => setLines(lines.filter((_, j) => j !== i))}>
                {t("addonInvoices.removeLine")}
              </button>
            )}
          </div>
        ))}
        {write && !fixed && lines.length < 20 && (
          <button
            type="button"
            className={quiet}
            onClick={() => setLines([...lines, { description: "", quantity: "1", unit: "" }])}
          >
            {t("addonInvoices.addLine")}
          </button>
        )}
      </div>
      <p className="font-medium">{t("addonInvoices.total", { amount: money(sum, r.currency) })}</p>
      <More text={t("addonInvoices.sendHint")} className="text-xs text-slate-500" />
      <Alert text={failed} />
      {write && (
        <button type="button" className={button} disabled={busy || !ok} onClick={() => void submit()}>
          {t(r.started ? "addonInvoices.sendAgain" : "addonInvoices.send")}
        </button>
      )}
    </div>
  );
}
