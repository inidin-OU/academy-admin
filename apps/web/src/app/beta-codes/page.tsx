"use client";

import Link from "next/link";
import { useCallback, useState, type FormEvent } from "react";
import { CopyLine } from "@/components/copy-line";
import { FormDialog, useConfirm, useDialog } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { More } from "@/components/parts";
import { Alert, button, card, danger, field, quiet, Shell, Title, useMay, useData, when } from "@/components/shell";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { day as civilDay } from "@/lib/dates";

type Show = "open" | "used" | "all";
interface Code {
  id: string;
  code: string;
  note: string | null;
  plan: Plan;
  planUntil: string | null;
  createdAt: string;
  validUntil: string;
  usedAt: string | null;
  usedFor: "student" | "organisation" | null;
  organisation: string | null;
}
type Plan = "free" | "pro" | "business" | "enterprise";
const PLANS: Plan[] = ["free", "pro", "business", "enterprise"];
interface View {
  betaMode: boolean;
  counts: { open: number; used: number; expired: number };
  codes: Code[];
  betaPlans: { organisations: number; open: number; ends: string[] };
}
const planName = (p: Plan) => t(`organisations.plans.${p}` as MessageKey);
/** A calendar day (a code's last day, a plan's end) as "3 Dec 2026", the same day in every zone. */
const day = (iso: string) => civilDay(iso, { day: "numeric", month: "short", year: "numeric" });

/**
 * Settings → Beta codes (the portal's ADR 0401): while the closed beta is on, organisations and free
 * learners sign up only with an unused code, and the sign-up spends it. The team makes codes here
 * (several at once, with a note for itself, in a pop-up that then shows them to copy out), copies them
 * out to the people who asked, and deletes unused ones. A used code stays as the record of its
 * registration and names the organisation it opened, never the person. The beta plans' end is a
 * folded part below the codes.
 */
/** The codes and plans, or for accounting (betaCodes.planEnd alone) the beta plans without codes. */
const loadFor = (seesCodes: boolean, show: Show) =>
  seesCodes
    ? api<View>(`/beta-codes?show=${show}`)
    : api<Pick<View, "betaPlans">>("/beta-codes/plans").then((r) => r as View);

export default function BetaCodesPage() {
  return (
    <Shell>
      <Body />
    </Shell>
  );
}

function Body() {
  const [show, setShow] = useState<Show>("open");
  const seesCodes = useMay("betaCodes", "read");
  const load = useCallback(() => loadFor(seesCodes, show), [show, seesCodes]);
  const { data, error, busy, act, reload } = useData(load);
  const codes = seesCodes ? data : null;
  const write = useMay("betaCodes");
  const make = useDialog();
  const ask = useConfirm();

  async function remove(c: Code) {
    if (
      await ask.confirm({
        title: t("betaCodes.delete"),
        body: t("betaCodes.deleteConfirm", { code: c.code }),
        danger: true,
        confirmLabel: t("betaCodes.delete"),
      })
    )
      void act(() => api(`/beta-codes/${c.id}`, undefined, "DELETE"));
  }

  return (
    <>
      <Title
        title={t("betaCodes.title")}
        intro={t("betaCodes.intro")}
        actions={
          write && (
            <button type="button" className={button} disabled={busy} onClick={() => make.show()}>
              + {t("betaCodes.make")}
            </button>
          )
        }
      />
      <Alert text={error} />
      {codes && (
        <p
          className={`rounded-lg px-3 py-2 text-sm ${codes.betaMode ? "bg-teal-50 text-teal-800" : "bg-amber-50 text-amber-800"}`}
          data-testid="beta-mode"
        >
          {t(codes.betaMode ? "betaCodes.on" : "betaCodes.off")}{" "}
          <Link className="font-medium underline" href="/settings">
            {t("betaCodes.toSettings")}
          </Link>
        </p>
      )}
      {!write && codes && <p className="text-sm text-slate-500">{t("betaCodes.readOnly")}</p>}

      {codes && (
        <section className={`${card} px-4 py-3`}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-1" role="tablist">
              {(["open", "used", "all"] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  role="tab"
                  aria-selected={show === s}
                  onClick={() => setShow(s)}
                  className={`rounded-lg px-3 py-1 text-sm font-medium ${show === s ? "bg-brand-600 text-white" : "text-brand-600 hover:bg-slate-50"}`}
                >
                  {t(`betaCodes.show.${s}` as MessageKey)}
                </button>
              ))}
            </div>
            <span className="text-sm text-slate-500">
              {t("betaCodes.counts", { open: String(codes.counts.open), used: String(codes.counts.used) })}
              {codes.counts.expired > 0 && ` · ${t("betaCodes.expiredCount", { count: String(codes.counts.expired) })}`}
            </span>
          </div>
          {codes.codes.length === 0 ? (
            <p className="text-sm text-slate-500">{t("betaCodes.none")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-slate-500">
                  <tr>
                    <th className="py-1 pr-3 font-medium">{t("betaCodes.code")}</th>
                    <th className="py-1 pr-3 font-medium">{t("betaCodes.planCol")}</th>
                    <th className="py-1 pr-3 font-medium">{t("betaCodes.noteCol")}</th>
                    <th className="py-1 pr-3 font-medium">{t("betaCodes.made")}</th>
                    <th className="py-1 pr-3 font-medium">{t("betaCodes.usedCol")}</th>
                    <th className="py-1" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {codes.codes.map((c) => (
                    <tr key={c.id} className={c.usedAt ? "text-slate-500" : ""}>
                      <td className="py-1.5 pr-3">
                        {c.usedAt ? (
                          <code className="font-mono text-xs line-through">{c.code}</code>
                        ) : (
                          <CopyLine value={c.code} />
                        )}
                      </td>
                      <td className="py-1.5 pr-3 whitespace-nowrap">
                        {planName(c.plan)}
                        {c.planUntil && (
                          <span className="block text-xs text-slate-500">
                            {t("betaCodes.planUntilLine", { date: day(c.planUntil) })}
                          </span>
                        )}
                      </td>
                      <td className="py-1.5 pr-3">{c.note ?? "—"}</td>
                      <td className="py-1.5 pr-3 whitespace-nowrap">{when(c.createdAt)}</td>
                      <td className="py-1.5 pr-3">
                        <Used c={c} />
                      </td>
                      <td className="py-1.5 text-right">
                        {write && !c.usedAt && (
                          <button type="button" className={danger} disabled={busy} onClick={() => void remove(c)}>
                            {t("betaCodes.delete")}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {data && <BetaPlans plans={data.betaPlans} busy={busy} act={act} open={!seesCodes} />}

      {write && (
        <FormDialog
          {...make.props}
          title={t("betaCodes.make")}
          submitLabel={t("betaCodes.make")}
          onSubmit={async (f) => {
            const r = await api<{ created: { code: string }[] }>("/beta-codes", {
              count: Number(f.get("count")),
              note: String(f.get("note") ?? ""),
              plan: String(f.get("plan")),
              planUntil: String(f.get("planUntil") ?? ""),
            });
            await reload();
            const made = r.created.map((c) => c.code);
            return (
              <section className="space-y-2" data-testid="beta-made">
                <h3 className="font-semibold">{t("betaCodes.madeTitle")}</h3>
                <p className="text-sm text-slate-500">{t("betaCodes.madeHint")}</p>
                <div className="space-y-1">
                  {made.map((c) => (
                    <CopyLine key={c} value={c} large />
                  ))}
                </div>
                {made.length > 1 && (
                  <button
                    type="button"
                    className={quiet}
                    onClick={() => void navigator.clipboard?.writeText(made.join("\n"))}
                  >
                    {t("betaCodes.copyAll")}
                  </button>
                )}
              </section>
            );
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="font-medium">{t("betaCodes.count")}</span>
              <input
                className={field}
                type="number"
                name="count"
                min={1}
                max={100}
                step={1}
                defaultValue={1}
                required
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium">{t("betaCodes.plan")}</span>
              <select className={field} name="plan" defaultValue="enterprise" data-testid="beta-plan">
                {PLANS.map((p) => (
                  <option key={p} value={p}>
                    {planName(p)}
                  </option>
                ))}
              </select>
              <span className="text-slate-500">{t("betaCodes.planHint")}</span>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium">{t("betaCodes.planUntil")}</span>
              <input className={field} type="date" name="planUntil" />
              <span className="text-slate-500">{t("betaCodes.planUntilHint")}</span>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium">{t("betaCodes.note")}</span>
              <input className={field} name="note" maxLength={200} />
              <span className="text-slate-500">{t("betaCodes.noteHint")}</span>
            </label>
          </div>
          <p className="text-slate-500">{t("betaCodes.validity")}</p>
        </FormDialog>
      )}
      {ask.element}
    </>
  );
}

/** When a code was used and what it opened; an unused one until when it is valid, or since when it ran out. */
function Used({ c }: { c: Code }) {
  if (c.usedAt)
    return (
      <>
        <span className="whitespace-nowrap">{when(c.usedAt)}</span>
        <span className="block text-xs">
          {t(`betaCodes.usedBy.${c.usedFor}` as MessageKey)}
          {c.organisation ? `: ${c.organisation}` : ""}
        </span>
      </>
    );
  const valid = new Date(c.validUntil).getTime() > Date.now();
  return (
    <span className={`whitespace-nowrap text-xs ${valid ? "" : "text-red-700"}`}>
      {t(valid ? "betaCodes.validUntil" : "betaCodes.ranOut", { date: when(c.validUntil) })}
    </span>
  );
}

/**
 * The beta plans' end (finance's, betaCodes.planEnd): folded below the codes, or alone and open for
 * accounting, who sees no codes.
 */
function BetaPlans({
  plans,
  busy,
  act,
  open,
}: {
  plans: View["betaPlans"];
  busy: boolean;
  act: <R>(fn: () => Promise<R>) => Promise<R | undefined>;
  open: boolean;
}) {
  const finance = useMay("betaCodes.planEnd");
  const [ended, setEnded] = useState<number | null>(null);
  const ask = useConfirm();

  async function endPlans(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const until = String(new FormData(e.currentTarget).get("until") ?? "") || null;
    if (
      !until ||
      !(await ask.confirm({
        title: t("betaCodes.plans.set"),
        body: t("betaCodes.plans.confirm", { date: day(until) }),
        confirmLabel: t("betaCodes.plans.set"),
      }))
    )
      return;
    void act(() => api<{ organisations: number }>("/beta-codes/end-plans", { until })).then((r) => {
      if (r) setEnded(r.organisations);
    });
  }
  async function clearEnd() {
    if (
      await ask.confirm({
        title: t("betaCodes.plans.clear"),
        body: t("betaCodes.plans.confirmClear"),
        danger: true,
        confirmLabel: t("betaCodes.plans.clear"),
      })
    ) {
      void act(() => api<{ organisations: number }>("/beta-codes/end-plans", { until: null })).then((r) => {
        if (r) setEnded(r.organisations);
      });
    }
  }

  return (
    <>
      {ask.element}
      <Fold
        id="plans"
        card
        defaultOpen={open}
        testId="beta-plans"
        title={t("betaCodes.plans.title")}
        meta={[
          t("betaCodes.plans.counts", {
            organisations: String(plans.organisations),
            open: String(plans.open),
          }),
          plans.ends.length > 0 ? t("betaCodes.plans.ends", { dates: plans.ends.map(day).join(", ") }) : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      >
        <More text={t("betaCodes.plans.intro")} />
        <p className="text-sm">
          {t("betaCodes.plans.counts", {
            organisations: String(plans.organisations),
            open: String(plans.open),
          })}
          {plans.ends.length > 0 && (
            <span className="block text-slate-500">
              {t("betaCodes.plans.ends", { dates: plans.ends.map(day).join(", ") })}
            </span>
          )}
        </p>
        {ended !== null && (
          <p className="text-sm text-teal-700">{t("betaCodes.plans.done", { count: String(ended) })}</p>
        )}
        {finance ? (
          <form className="flex flex-wrap items-end gap-2 text-sm" onSubmit={(e) => void endPlans(e)}>
            <label className="flex flex-col gap-1">
              <span className="font-medium">{t("betaCodes.plans.until")}</span>
              <input className={field} type="date" name="until" required disabled={busy} />
            </label>
            <button className={button} disabled={busy || plans.organisations === 0}>
              {t("betaCodes.plans.set")}
            </button>
            {plans.ends.length > 0 && (
              <button type="button" className={quiet} disabled={busy} onClick={() => void clearEnd()}>
                {t("betaCodes.plans.clear")}
              </button>
            )}
            <p className="w-full text-amber-700">{t("betaCodes.plans.order")}</p>
          </form>
        ) : (
          <p className="text-sm text-slate-500">{t("betaCodes.plans.readOnly")}</p>
        )}
      </Fold>
    </>
  );
}
