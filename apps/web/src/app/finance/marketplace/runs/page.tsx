"use client";

/** The payout runs page: runs prepared, released and paid out, each folded with its payouts and actions. */
import { useState } from "react";
import { button, quiet, Shell, Title, useMay, useData, when } from "@/components/shell";
import { Dialog, useConfirm, useDialog } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { Chips, More } from "@/components/parts";
import { api } from "@/lib/api";
import { RunsNotices } from "./scheduler";
import { money } from "@/lib/finance";
import { errorText, t, type MessageKey } from "@/lib/i18n";
import { follow, type Job, type Pending } from "@/lib/jobs";
import {
  PROVIDERS,
  runTotal,
  type Payout,
  type PayoutRun,
  type Provider,
  type ReleasedPayout,
} from "@/lib/marketplace";

const load = () => api<{ runs: PayoutRun[] }>("/marketplace/runs");
/** Who released a run: a team member, "automatic release", or nobody named (a release the console's log doesn't know). */
const releasedText = (r: PayoutRun) =>
  r.releasedAt &&
  t(r.releasedBy || r.releasedAutomatically ? "payoutRuns.releasedAt" : "payoutRuns.releasedAtNobody", {
    date: when(r.releasedAt),
    name: r.releasedBy ?? t("payoutRuns.automatic"),
  });
const TONE: Record<Payout["status"], string> = {
  prepared: "bg-sky-100 text-sky-900",
  withheld: "bg-amber-100 text-amber-900",
  released: "bg-sky-100 text-sky-900",
  paid: "bg-emerald-100 text-emerald-900",
  failed: "bg-amber-100 text-amber-900",
  cancelled: "bg-slate-100",
};

/**
 * Payout runs (the portal's ADR 0205, M4): prepare a run of the available shares, release it, take
 * the SEPA file to the bank and mark payouts paid or failed. The console releases manual and
 * Stripe runs itself; the portal releases Mollie, Mangopay, Adyen and Viva runs for it (a platform
 * job), and mails the sellers a run withheld when asked. Accounting acts, auditors read.
 */
export default function PayoutRunsPage() {
  return (
    <Shell>
      <RunsBody />
    </Shell>
  );
}

function RunsBody() {
  const { data, setData, error, busy, act, reload } = useData(load);
  const write = useMay("marketplace");
  // What the portal's release reported per payout, by run.
  const [released, setReleased] = useState<Record<string, ReleasedPayout[]>>({});
  const [show, setShow] = useState<"all" | PayoutRun["status"]>("all");
  const prepare = useDialog();
  const ask = useConfirm();
  const sure = (body: string) => ask.confirm({ title: t("payoutRuns.title"), body });
  /** Asks the portal and follows its job; the page shows its outcome per payout. */
  const viaPortal = async (runId: string, path: string, confirm: string) => {
    if (!(await sure(confirm))) return;
    void act(async () => {
      const r = await api<{ runs: PayoutRun[]; job?: Job | Pending }>(path, {});
      setData({ runs: r.runs });
      if (!r.job) return;
      const out = await follow<{ payouts?: ReleasedPayout[] }>(r.job).finally(() => void reload());
      if (out.payouts) setReleased((x) => ({ ...x, [runId]: out.payouts! }));
    });
  };
  const run = async (fn: () => Promise<{ runs: PayoutRun[] }>, confirm?: string) => {
    if (confirm && !(await sure(confirm))) return;
    void act(fn).then((r) => {
      if (r) setData(r);
    });
  };
  const withheld = (w: string) =>
    w === "self_billing"
      ? t("marketplace.selfBilling")
      : w.endsWith("_account")
        ? t(`payoutRuns.withheld.${w}` as MessageKey)
        : t(`marketplace.fields.${w}` as MessageKey);
  const pending = (r: PayoutRun) => r.releaseJob?.status === "queued" || r.releaseJob?.status === "running";
  const open = (p: Provider) => !!data?.runs.some((r) => r.status === "prepared" && r.provider === p);

  return (
    <>
      {ask.element}
      <Title
        title={t("payoutRuns.title")}
        intro={t("payoutRuns.intro")}
        actions={
          write &&
          PROVIDERS.some((p) => !open(p)) && (
            <button type="button" className={button} disabled={busy} onClick={() => prepare.show()}>
              + {t("payoutRuns.prepareRun")}
            </button>
          )
        }
      />
      <RunsNotices error={error} />
      <Dialog {...prepare.props} title={t("payoutRuns.prepareRun")}>
        <More text={t("payoutRuns.byPortal")} />
        <div className="flex flex-wrap gap-2">
          {PROVIDERS.filter((p) => !open(p)).map((p) => (
            <button
              key={p}
              type="button"
              className={p === "manual" ? button : quiet}
              disabled={busy}
              onClick={() => {
                prepare.close();
                void run(() => api("/marketplace/runs", { provider: p }));
              }}
            >
              {t(`payoutRuns.prepare.${p}`)}
            </button>
          ))}
        </div>
      </Dialog>
      {data && data.runs.length > 0 && (
        <Chips
          label={t("payoutRuns.show")}
          value={show}
          onChange={setShow}
          options={(["all", "prepared", "released", "cancelled"] as const).map((k) => ({
            key: k,
            label: k === "all" ? t("ui.all") : t(`payoutRuns.runStatus.${k}`),
            count: k === "all" ? data.runs.length : data.runs.filter((r) => r.status === k).length,
          }))}
        />
      )}
      {data && data.runs.length === 0 && <p className="text-sm text-slate-500">{t("payoutRuns.none")}</p>}
      {data && data.runs.length > 0 && (
        <ul className="space-y-2">
          {data.runs
            .filter((r) => show === "all" || r.status === show)
            .map((r) => (
              <RunItem
                key={r.id}
                r={r}
                parts={{ write, busy, released: released[r.id], ask, run, viaPortal, withheld, pending }}
              />
            ))}
        </ul>
      )}
    </>
  );
}

/** What a run's parts share from the page: the right to act, the busy state, the portal's outcome and the actions. */
interface RunParts {
  write: boolean;
  busy: boolean;
  released: ReleasedPayout[] | undefined;
  ask: ReturnType<typeof useConfirm>;
  run: (fn: () => Promise<{ runs: PayoutRun[] }>, confirm?: string) => Promise<void>;
  viaPortal: (runId: string, path: string, confirm: string) => Promise<void>;
  withheld: (w: string) => string;
  pending: (r: PayoutRun) => boolean;
}

/** One payout run, folded: number, provider, total and state; inside, its payouts, the portal's outcome and actions. */
function RunItem({ r, parts }: { r: PayoutRun; parts: RunParts }) {
  const { released, pending } = parts;
  const total = runTotal(r),
    currency = r.payouts[0]?.currency ?? "eur";
  const held = r.payouts.filter((p) => p.status === "withheld").length;
  return (
    <li>
      <Fold
        open={r.status === "prepared" || pending(r) || !!released}
        tone={held > 0 && r.status !== "cancelled" ? "warn" : "default"}
        title={
          <>
            {t("payoutRuns.run", { number: r.number })} · {t(`payoutRuns.provider.${r.provider}`)} ·{" "}
            <span className="tabular-nums">{money(total, currency)}</span>
          </>
        }
        meta={[
          t("payoutRuns.payoutsCount", { count: r.payouts.length }),
          held > 0 && t("payoutRuns.withheldCount", { count: held }),
          t("payoutRuns.preparedAt", {
            date: when(r.preparedAt),
            name: r.preparedBy ?? t("payoutRuns.scheduled"),
          }),
          releasedText(r),
        ]
          .filter(Boolean)
          .join(" · ")}
        aside={
          <span
            className={`rounded px-1.5 py-0.5 text-xs ${r.status === "released" ? "bg-emerald-100 text-emerald-900" : r.status === "prepared" ? "bg-sky-100 text-sky-900" : "bg-slate-100"}`}
          >
            {t(`payoutRuns.runStatus.${r.status}`)}
          </span>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <tbody className="divide-y divide-slate-100">
              {r.payouts.map((p) => (
                <PayoutRow key={p.id} p={p} parts={parts} />
              ))}
            </tbody>
          </table>
        </div>
        {released && <ReleasedList r={r} list={released} />}
        {pending(r) && (
          <p role="status" className="text-xs text-sky-900">
            {t("payoutRuns.portalReleasing")}
          </p>
        )}
        {r.releaseJob?.status === "failed" && r.status === "prepared" && (
          <p role="alert" className="text-xs text-amber-900">
            {t("payoutRuns.portalFailed", {
              error: errorText(
                r.releaseJob.error === "interrupted" ? "job_interrupted" : (r.releaseJob.error ?? "job_failed"),
              ),
            })}
          </p>
        )}
        <RunActions r={r} total={total} currency={currency} parts={parts} />
      </Fold>
    </li>
  );
}

/** A payout of a run: seller, amount, state and what holds it back, its statement, and marking it paid or failed. */
function PayoutRow({ p, parts }: { p: Payout; parts: RunParts }) {
  const { write, busy, ask, run, withheld } = parts;
  return (
    <tr>
      <td className="py-1.5 pr-3">
        {p.name} <span className="text-xs text-slate-500">{p.slug}</span>
      </td>
      <td className="py-1.5 pr-3 text-right tabular-nums">{money(p.amountCents, p.currency)}</td>
      <td className="py-1.5 pr-3">
        <span className={`rounded px-1.5 py-0.5 text-xs ${TONE[p.status]}`}>{t(`payoutRuns.status.${p.status}`)}</span>
        {p.withheld.length > 0 && (
          <span className="ml-2 text-xs text-amber-800">{p.withheld.map(withheld).join(", ")}</span>
        )}
        {p.failedReason && <span className="ml-2 text-xs text-red-700">{p.failedReason}</span>}
      </td>
      <td className="py-1.5 pr-3 text-xs text-slate-500">{p.statementNumber ?? ""}</td>
      <td className="space-x-2 whitespace-nowrap py-1.5 text-right">
        {p.statementNumber && (
          <a className="text-sm underline" href={`/api/marketplace/payouts/${p.id}/statement.pdf`}>
            {t("payoutRuns.statement")}
          </a>
        )}
        {write && p.status === "released" && (
          <>
            <button
              type="button"
              className={quiet}
              disabled={busy}
              onClick={() => void run(() => api(`/marketplace/payouts/${p.id}/mark`, { paid: true }))}
            >
              {t("payoutRuns.markPaid")}
            </button>
            <button
              type="button"
              className={quiet}
              disabled={busy}
              onClick={() =>
                void ask
                  .prompt({
                    title: `${t("payoutRuns.markFailed")}: ${p.name}`,
                    confirmLabel: t("payoutRuns.markFailed"),
                    reason: { label: t("payoutRuns.failReason"), maxLength: 500 },
                  })
                  .then((reason) => {
                    if (reason !== null)
                      void run(() =>
                        api(`/marketplace/payouts/${p.id}/mark`, {
                          paid: false,
                          ...(reason.trim() ? { reason: reason.trim() } : {}),
                        }),
                      );
                  })
              }
            >
              {t("payoutRuns.markFailed")}
            </button>
          </>
        )}
      </td>
    </tr>
  );
}

/** What the portal's release reported per payout of a run. */
function ReleasedList({ r, list }: { r: PayoutRun; list: ReleasedPayout[] }) {
  return (
    <div role="status" className="rounded-lg bg-slate-50 px-3 py-2 text-xs">
      <p className="font-medium">{t("payoutRuns.releasedByPortal")}</p>
      <ul className="space-y-0.5">
        {list.map((p) => (
          <li key={p.payoutId}>
            {r.payouts.find((x) => x.id === p.payoutId)?.name ?? p.tenantId} · {money(p.amountCents, p.currency)} ·{" "}
            {t(`payoutRuns.status.${p.status}` as MessageKey)}
            {p.providerReference && <span className="font-mono text-slate-500"> · {p.providerReference}</span>}
            {p.failedReason && <span className="text-red-700"> · {p.failedReason}</span>}
            {p.status === "released" && !p.providerReference && (
              <span className="text-amber-800"> · {t("payoutRuns.noReference")}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A run's actions: release (here or by the portal), cancel, remind withheld sellers, the SEPA file and the CSV. */
function RunActions({ r, total, currency, parts }: { r: PayoutRun; total: number; currency: string; parts: RunParts }) {
  const { write, busy, run, viaPortal, pending } = parts;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {write && r.status === "prepared" && !pending(r) && (
        <>
          {r.releasedHere ? (
            <button
              type="button"
              className={button}
              disabled={busy}
              onClick={() =>
                void run(
                  () => api(`/marketplace/runs/${r.id}/release`, {}),
                  t(r.provider === "stripe" ? "payoutRuns.releaseStripeConfirm" : "payoutRuns.releaseConfirm", {
                    amount: money(total, currency),
                  }),
                )
              }
            >
              {t("payoutRuns.release")}
            </button>
          ) : (
            <button
              type="button"
              className={button}
              disabled={busy}
              onClick={() =>
                void viaPortal(
                  r.id,
                  `/marketplace/runs/${r.id}/release`,
                  t("payoutRuns.releasePortalConfirm", {
                    amount: money(total, currency),
                    provider: t(`payoutRuns.provider.${r.provider}`),
                  }),
                )
              }
            >
              {t("payoutRuns.release")}
            </button>
          )}
          <button
            type="button"
            className={quiet}
            disabled={busy}
            onClick={() => void run(() => api(`/marketplace/runs/${r.id}/cancel`, {}), t("payoutRuns.cancelConfirm"))}
          >
            {t("payoutRuns.cancel")}
          </button>
        </>
      )}
      {write &&
        r.status !== "cancelled" &&
        r.payouts.some((p) => p.status === "withheld") &&
        (r.reminded ? (
          <span className="text-xs text-slate-500">{t("payoutRuns.reminded")}</span>
        ) : (
          <button
            type="button"
            className={quiet}
            disabled={busy}
            onClick={() =>
              void viaPortal(
                r.id,
                `/marketplace/runs/${r.id}/remind`,
                t("payoutRuns.remindConfirm", {
                  count: r.payouts.filter((p) => p.status === "withheld").length,
                }),
              )
            }
          >
            {t("payoutRuns.remind")}
          </button>
        ))}
      {write && r.status === "released" && r.provider === "manual" && (
        <a className={quiet} href={`/api/marketplace/runs/${r.id}/sepa.xml`}>
          {t("payoutRuns.sepa")}
        </a>
      )}
      <a className={quiet} href={`/api/marketplace/runs/${r.id}/payouts.csv`}>
        {t("payoutRuns.csv")}
      </a>
    </div>
  );
}
