"use client";

import { useState } from "react";
import { Alert, button, card, field, quiet, Shell, Title, useMay, useData, when } from "@/components/shell";
import { FormDialog, useDialog } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { Chips, Count, Fact, Facts, More } from "@/components/parts";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { api } from "@/lib/api";
import { centsOf, money } from "@/lib/finance";
import { t, type MessageKey } from "@/lib/i18n";

interface Settings {
  monthCents: number;
  yearCents: number | null;
  currency: string;
  trialDays: number;
  termsUrl: string | null;
  termlyTerms: boolean;
  stripe: boolean;
  webhook: { found: boolean; missing: string[]; error: boolean } | null;
  updatedAt: string;
}
interface Termination {
  id: string;
  kind: "cancel" | "withdraw";
  contract: "premium" | "organisation" | "academy";
  reference: string;
  name: string;
  email: string;
  extraordinary: boolean;
  reason: string;
  receivedAt: string;
  outcome: string;
  effectiveAt: string | null;
  needsReview: boolean;
  handledAt: string | null;
  forwarded: { organisation: string | null; ticket: string | null }[];
}
const loadSettings = () => api<Settings>("/premium");
const loadTerminations = () => api<{ terminations: Termination[] }>("/premium/terminations");
const TABS = ["settings", "terminations"] as const;

/** Pro for the platform's free learners: its prices, trial and terms, and the cancellations and withdrawals that came in. */
export default function PremiumPage() {
  return (
    <Shell>
      <PremiumBody />
    </Shell>
  );
}

function PremiumBody() {
  const { data, error, reload } = useData(loadSettings);
  const terms = useData(loadTerminations);
  const write = useMay("finance");
  const [tab, setTab] = useTab(TABS);
  const prices = useDialog();
  const review = terms.data?.terminations.filter((r) => r.needsReview && !r.handledAt).length;

  return (
    <>
      <Title title={t("premium.title")} intro={t("premium.intro")} />
      <Alert text={error} />
      <Tabs
        tabs={TABS}
        value={tab}
        onPick={setTab}
        label={(k) => t(k === "settings" ? "premium.settings" : "premium.terminations")}
        badge={(k) => (k === "terminations" && review ? <Count n={review} warn /> : null)}
      />
      {tab === "settings" && data && (
        <Panel id="settings">
          <section className={`${card} space-y-3 px-4 py-4 text-sm`}>
            <Facts>
              <Fact label="Stripe">
                {data.stripe ? t("premium.stripeOn") : t("premium.stripeOff")}
                {data.webhook &&
                  ` · ${data.webhook.error ? t("providers.webhookError") : data.webhook.found ? (data.webhook.missing.length ? t("providers.webhookMissing", { events: data.webhook.missing.join(", ") }) : t("providers.webhookOk")) : t("providers.webhookNone")}`}
              </Fact>
              <Fact label={t("premium.pricesLabel")}>
                {t("premium.now", {
                  month: money(data.monthCents, data.currency),
                  year: data.yearCents ? money(data.yearCents, data.currency) : "—",
                  trial: data.trialDays,
                })}
              </Fact>
              <Fact label={t("premium.terms")}>
                {data.termsUrl ? (
                  <a className="break-all underline" href={data.termsUrl} target="_blank" rel="noreferrer">
                    {data.termsUrl}
                  </a>
                ) : data.termlyTerms ? (
                  t("premium.termly")
                ) : (
                  t("premium.noTerms")
                )}
              </Fact>
            </Facts>
            {write && (
              <button type="button" className={button} onClick={() => prices.show()}>
                {t("premium.editPrices")}
              </button>
            )}
            <p className="text-xs text-slate-500">
              {t("premium.updated", { at: when(data.updatedAt) })} · {t("premium.takesEffect")}
            </p>
          </section>
          <FormDialog
            {...prices.props}
            title={t("premium.editPrices")}
            submitLabel={t("premium.save")}
            onSubmit={async (f) => {
              const month = centsOf(String(f.get("month") ?? "")),
                year = centsOf(String(f.get("year") ?? ""));
              await api("/premium", undefined, "PUT", {
                monthCents: month ?? 0,
                yearCents: year,
                trialDays: Number(f.get("trial") || 0),
                termsUrl: String(f.get("terms") ?? "").trim() || null,
              });
              await reload();
            }}
          >
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="grid gap-1">
                {t("premium.month")}
                <input
                  className={field}
                  name="month"
                  inputMode="decimal"
                  required
                  defaultValue={(data.monthCents / 100).toFixed(2)}
                />
              </label>
              <label className="grid gap-1">
                {t("premium.year")}
                <input
                  className={field}
                  name="year"
                  inputMode="decimal"
                  defaultValue={data.yearCents ? (data.yearCents / 100).toFixed(2) : ""}
                />
              </label>
              <label className="grid gap-1">
                {t("premium.trial")}
                <input className={field} name="trial" type="number" min={0} max={60} defaultValue={data.trialDays} />
              </label>
            </div>
            <label className="grid gap-1">
              {t("premium.terms")}
              <input
                className={field}
                name="terms"
                type="url"
                maxLength={500}
                placeholder="https://"
                defaultValue={data.termsUrl ?? ""}
              />
            </label>
          </FormDialog>
        </Panel>
      )}
      {tab === "terminations" && (
        <Panel id="terminations">
          <Terminations write={write} state={terms} />
        </Panel>
      )}
    </>
  );
}

/** Cancellations and withdrawals that came in, one line each; the details open on a click. */
function Terminations({
  write,
  state,
}: {
  write: boolean;
  state: ReturnType<typeof useData<{ terminations: Termination[] }>>;
}) {
  const { data, error, busy, act } = state;
  const [only, setOnly] = useState<"review" | "all">("all");
  const open = (r: Termination) => r.needsReview && !r.handledAt;
  const list = data?.terminations.filter((r) => only === "all" || open(r)) ?? [];
  return (
    <section className="space-y-3 text-sm">
      <More text={t("premium.terminationsIntro")} className="text-slate-600" />
      <Alert text={error} />
      {data && data.terminations.length > 0 && (
        <Chips
          label={t("premium.terminations")}
          value={only}
          onChange={setOnly}
          options={[
            { key: "all", label: t("ui.all"), count: data.terminations.length },
            { key: "review", label: t("premium.needsReviewShort"), count: data.terminations.filter(open).length },
          ]}
        />
      )}
      {data && !data.terminations.length && <p className="text-slate-500">{t("premium.noTerminations")}</p>}
      <div className="space-y-2">
        {list.map((r) => (
          <Fold
            key={r.id}
            title={r.name}
            tone={open(r) ? "warn" : "default"}
            meta={[
              t(
                r.kind === "withdraw"
                  ? "premium.withdraw"
                  : r.extraordinary
                    ? "premium.extraordinary"
                    : "premium.cancel",
              ),
              t(`premium.contracts.${r.contract}` as MessageKey),
              t(`premium.outcomes.${r.outcome}` as MessageKey),
              when(r.receivedAt),
            ].join(" · ")}
            aside={
              open(r) ? (
                <>
                  {
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">
                      {t("premium.needsReviewShort")}
                    </span>
                  }
                  {write && (
                    <button
                      type="button"
                      className={quiet}
                      disabled={busy}
                      onClick={() => void act(() => api(`/premium/terminations/${r.id}/handled`, {}))}
                    >
                      {t("premium.handled")}
                    </button>
                  )}
                </>
              ) : r.handledAt ? (
                <span className="text-xs text-slate-500">{t("premium.handledAt", { at: when(r.handledAt) })}</span>
              ) : null
            }
          >
            <p className="text-slate-600">{r.email}</p>
            {r.effectiveAt && (
              <p className="text-xs text-slate-500">{t("premium.effective", { at: when(r.effectiveAt) })}</p>
            )}
            {r.reference && <p className="text-slate-600">{t("premium.reference", { text: r.reference })}</p>}
            {r.forwarded.map((f, i) => (
              <p key={i} className="text-xs text-slate-500">
                {t("premium.forwardedTo", { organisation: f.organisation ?? "?", ticket: f.ticket ?? "?" })}
              </p>
            ))}
            {r.reason && <p className="text-slate-600">{r.reason}</p>}
            {open(r) && <p className="text-amber-800">{t("premium.needsReview")}</p>}
          </Fold>
        ))}
      </div>
    </section>
  );
}
