"use client";

import { useCallback, useState, type FormEvent } from "react";
import Link from "next/link";
import { LearnerPoints } from "@/components/course-points";
import { PaymentsTable, type Payment } from "@/components/finance";
import { Alert, button, field, number, quiet, Shell, Title, useData, when } from "@/components/shell";
import { Dialog } from "@/components/dialog";
import { Fact, Facts, More, Rows, Stats, SummaryRow } from "@/components/parts";
import { Panel, Tabs, useLocalTab } from "@/components/tabs";
import { TicketBadges, type TicketSummary } from "@/components/tickets";
import { api, ApiError, read } from "@/lib/api";
import { money as euros } from "@/lib/finance";
import { t, type MessageKey } from "@/lib/i18n";
import { date } from "@/lib/dates";

interface Learner {
  accountId: string;
  email: string;
  name: string;
  createdAt: string;
  lastSignInAt: string | null;
  organisations: number;
  twoFactor: boolean;
  premium: boolean;
  until: string | null;
  note: string;
  source: "manual" | "subscription" | null;
  subscription: {
    interval: string;
    amountCents: number;
    currency: string;
    status: string;
    periodEnd: string | null;
    cancelAtPeriodEnd: boolean;
  } | null;
  paidCents: number;
  lastPaymentAt: string | null;
}
/** The learner as a customer (the API's /finance/customers/:id); none while they bought nothing. */
interface Money {
  customer: { paidCents: number; openCents: number; purchases: number; lastPaymentAt: string | null };
  subscriptions: {
    id: string;
    status: string;
    interval: "month" | "year";
    amountCents: number;
    periodEnd: string | null;
    cancelAtPeriodEnd: boolean;
    createdAt: string;
  }[];
  payments: Payment[];
}
/** The platform's accounts in figures (the API's accountFigures): no names. */
interface Figures {
  total: number;
  pro: number;
  free: number;
  newThisMonth: number;
  newLastMonth: number;
  active30d: number;
  deletionRequested: number;
}
interface List {
  learners: Learner[];
  paying: number;
  figures: Figures;
}
const TABS = ["plan", "money", "points", "tickets"] as const;

/**
 * The paying accounts (ADR 0022): platform accounts with Pro now or anything paid, for finance and
 * auditors, without a purpose; the free ones only as figures. Pro by hand is support's (from the
 * person's ticket) and administrators' (Accounts).
 */
export default function LearnersPage() {
  return (
    <Shell>
      <LearnersBody />
    </Shell>
  );
}

function LearnersBody() {
  const [q, setQ] = useState("");
  const load = useCallback(() => read<List>("/learners", q ? { "x-academy-search": encodeURIComponent(q) } : {}), [q]);
  const { data, error } = useData(load);
  const [open, setOpen] = useState<string | null>(null);
  const learner = data?.learners.find((l) => l.accountId === open);

  function search(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setQ(String(new FormData(e.currentTarget).get("q") ?? "").trim());
  }

  return (
    <>
      <Title title={t("learners.title")} intro={t("learners.intro")} />
      {data && (
        <Stats
          items={[
            { label: t("learners.figures.paying"), value: number.format(data.paying) },
            { label: t("learners.figures.pro"), value: number.format(data.figures.pro) },
            { label: t("learners.figures.free"), value: number.format(data.figures.free) },
            { label: t("learners.figures.total"), value: number.format(data.figures.total) },
          ]}
        />
      )}
      <More text={t("learners.freeAsFigures")} />
      <form className="flex flex-wrap gap-2" onSubmit={search}>
        <input
          className={`${field} min-w-64 flex-1`}
          name="q"
          type="search"
          maxLength={200}
          placeholder={t("learners.search")}
          aria-label={t("learners.search")}
        />
        <button className={button}>{t("people.find")}</button>
      </form>
      <Alert text={error} />
      {data && (
        <Rows empty={t("learners.none")}>
          {data.learners.map((l) => (
            <SummaryRow
              key={l.accountId}
              title={l.name || l.email}
              onOpen={() => setOpen(l.accountId)}
              badges={<Billing l={l} />}
              meta={`${l.email} · ${l.lastPaymentAt ? t("learners.lastPayment", { at: when(l.lastPaymentAt) }) : t("people.created", { at: when(l.createdAt) })}`}
            />
          ))}
        </Rows>
      )}
      <Dialog
        open={!!learner}
        onClose={() => setOpen(null)}
        size="xl"
        title={learner ? learner.name || learner.email : ""}
        description={learner?.email}
      >
        {learner && <LearnerDetail key={learner.accountId} l={learner} />}
      </Dialog>
    </>
  );
}

/** A paying account in the dialog: Plan, Payments, Course points, Support tickets. */
function LearnerDetail({ l }: { l: Learner }) {
  const [tab, setTab] = useLocalTab(TABS, "plan");
  const money = (cents: number, currency: string) =>
    new Intl.NumberFormat("en-GB", { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);
  return (
    <div className="space-y-4">
      <Tabs prefix="learner-" tabs={TABS} value={tab} onPick={setTab} label={(k) => t(`learners.blocks.${k}`)} />
      {tab === "plan" && (
        <Panel prefix="learner-" id="plan">
          <Facts>
            <Fact label={t("learners.blocks.plan")}>
              {l.premium
                ? l.source === "manual"
                  ? t("learners.planManual", { until: l.until ?? t("learners.untilEnded") })
                  : t("learners.planBought")
                : t("learners.planFree")}
            </Fact>
            {l.subscription && (
              <Fact label={t("learners.subscriptionLabel")}>
                {t("learners.subscription", {
                  status: l.subscription.status,
                  amount: money(l.subscription.amountCents, l.subscription.currency),
                  interval: l.subscription.interval,
                })}
                {l.subscription.periodEnd &&
                  ` · ${t(l.subscription.cancelAtPeriodEnd ? "learners.endsAt" : "learners.periodEnd", { at: when(l.subscription.periodEnd) })}`}
              </Fact>
            )}
            {l.note && <Fact label={t("learners.note")}>{l.note}</Fact>}
          </Facts>
          <More text={t("learners.proBySupport")} />
        </Panel>
      )}
      {tab === "money" && (
        <Panel prefix="learner-" id="money">
          <LearnerMoney learner={l} />
        </Panel>
      )}
      {tab === "points" && (
        <Panel prefix="learner-" id="points">
          <LearnerPoints accountId={l.accountId} name={l.name || l.email} />
        </Panel>
      )}
      {tab === "tickets" && (
        <Panel prefix="learner-" id="tickets">
          <LearnerTickets learner={l} />
        </Panel>
      )}
    </div>
  );
}

/** What the learner paid: totals, the subscriptions, the newest payments with their invoices, and the way to all of it. */
function LearnerMoney({ learner: l }: { learner: Learner }) {
  const load = useCallback(
    () =>
      api<Money>(`/finance/customers/${l.accountId}`).catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 404) return null;
        throw err;
      }),
    [l.accountId],
  );
  const { data, error } = useData(load);
  const refunded = data?.payments.reduce((sum, p) => sum + p.refundedCents, 0) ?? 0;
  const failed = data?.payments.filter((p) => p.status === "failed").length ?? 0;
  return (
    <div className="space-y-3 text-sm">
      <Alert text={error} />
      {data === null && <p className="text-slate-500">{t("learners.noPurchases")}</p>}
      {data && (
        <>
          <Stats
            items={[
              { label: t("learners.figures.paid"), value: euros(data.customer.paidCents) },
              { label: t("learners.figures.refunded"), value: euros(refunded) },
              {
                label: t("learners.figures.open"),
                value: euros(data.customer.openCents),
                warn: data.customer.openCents > 0,
              },
              {
                label: t("learners.figures.payments"),
                value: number.format(data.payments.length),
                hint: failed ? t("learners.figures.failed", { count: failed }) : undefined,
                warn: failed > 0,
              },
            ]}
          />
          {data.customer.lastPaymentAt && (
            <p className="text-xs text-slate-500">
              {t("learners.lastPayment", { at: when(data.customer.lastPaymentAt) })}
            </p>
          )}
          {data.subscriptions.length > 0 && (
            <ul className="space-y-0.5 text-slate-600">
              {data.subscriptions.map((s) => (
                <li key={s.id}>
                  {t("learners.subscriptionHistory", {
                    amount: euros(s.amountCents),
                    interval: s.interval,
                    status: s.status,
                    since: date(s.createdAt),
                  })}
                </li>
              ))}
            </ul>
          )}
          <PaymentsTable payments={data.payments.slice(0, 5)} customer={false} />
        </>
      )}
      <div className="flex flex-wrap gap-2 text-sm">
        <Link className={quiet} href={`/finance/customers?id=${l.accountId}`}>
          {t("learners.allPurchases")}
        </Link>
        <Link className={quiet} href={`/finance/payments?q=${encodeURIComponent(l.email)}`}>
          {t("learners.inLedger")}
        </Link>
      </div>
    </div>
  );
}

/** The learner's support tickets (for those who read support), newest first, each linked. */
function LearnerTickets({ learner: l }: { learner: Learner }) {
  const load = useCallback(
    () =>
      api<{ tickets: TicketSummary[] }>(`/tickets?status=all&account=${l.accountId}`).catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 403) return null;
        throw err;
      }),
    [l.accountId],
  );
  const { data, error } = useData(load);
  if (data === null) return null;
  const tickets = [...(data?.tickets ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return (
    <div className="space-y-2 text-sm">
      <Alert text={error} />
      {data && !tickets.length && <p className="text-slate-500">{t("learners.noTickets")}</p>}
      {tickets.length > 0 && (
        <ul className="space-y-1">
          {tickets.slice(0, 8).map((tk) => (
            <li key={tk.id} className="flex flex-wrap items-center gap-2">
              <Link className="font-medium text-brand-600 hover:underline" href={`/tickets/${tk.id}`}>
                #{tk.number} {tk.subject}
              </Link>
              <TicketBadges ticket={tk} />
              <span className="text-xs text-slate-500">{when(tk.updatedAt)}</span>
            </li>
          ))}
        </ul>
      )}
      {tickets.length > 8 && (
        <p className="text-xs text-slate-500">{t("learners.moreTickets", { count: tickets.length - 8 })}</p>
      )}
    </div>
  );
}

/** A learner's plan and what they paid, as accounting sees it in the list. */
function Billing({ l }: { l: Learner }) {
  return (
    <>
      <span
        className={`rounded px-1.5 py-0.5 text-xs ${l.premium ? "bg-emerald-100 text-emerald-900" : "bg-slate-100"}`}
      >
        {l.premium ? t("learners.premium") : t("learners.free")}
        {l.source && ` · ${t(`learners.sources.${l.source}` as MessageKey)}`}
        {l.until && ` · ${t("learners.until", { date: l.until })}`}
      </span>
      {l.paidCents > 0 && (
        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">
          {t("learners.paid", { amount: euros(l.paidCents) })}
        </span>
      )}
    </>
  );
}
