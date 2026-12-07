"use client";

import { useCallback } from "react";
import Link from "next/link";
import { Fact, Facts, Stats } from "@/components/parts";
import type { ProState } from "@/components/pro-by-hand";
import { number, useData, useMay, when } from "@/components/shell";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";

/** A platform account as registered (the API's accounts.ts): nothing else. */
export interface PlatformAccount {
  accountId: string;
  name: string;
  email: string;
  createdAt: string;
  status: "confirmed" | "unconfirmed" | "deletion_requested";
  plan: "free" | "pro";
}
/** One account opened: its registration, its second step and its Pro (the API's accountDetail). */
export type AccountDetail = PlatformAccount & ProState & { twoFactor: boolean };

/** The account's status and plan, as small badges. */
export function AccountBadges({ a }: { a: Pick<PlatformAccount, "status" | "plan"> }) {
  return (
    <>
      <span
        className={`rounded px-1.5 py-0.5 text-xs ${a.status === "deletion_requested" ? "bg-amber-100 text-amber-900" : "bg-slate-100"}`}
      >
        {t(`accounts.status.${a.status}` as MessageKey)}
      </span>
      <span
        className={`rounded px-1.5 py-0.5 text-xs ${a.plan === "pro" ? "bg-emerald-100 text-emerald-900" : "bg-slate-100"}`}
      >
        {t(`accounts.plan.${a.plan}` as MessageKey)}
      </span>
    </>
  );
}

/** What an account registered with, and where it stands. */
export function AccountFacts({ a }: { a: AccountDetail }) {
  return (
    <Facts>
      <Fact label={t("accounts.name")}>{a.name || "—"}</Fact>
      <Fact label={t("accounts.email")}>{a.email}</Fact>
      <Fact label={t("accounts.registeredLabel")}>{when(a.createdAt)}</Fact>
      <Fact label={t("accounts.statusLabel")}>{t(`accounts.status.${a.status}` as MessageKey)}</Fact>
      <Fact label={t("accounts.planLabel")}>{t(`accounts.plan.${a.plan}` as MessageKey)}</Fact>
      <Fact label={t("accounts.secondStep")}>
        {a.twoFactor ? t("accounts.secondStepOn") : t("accounts.secondStepOff")}
      </Fact>
    </Facts>
  );
}

/** The platform's accounts in figures (the API's /accounts/stats): no names. */
interface Figures {
  total: number;
  pro: number;
  free: number;
  newThisMonth: number;
  newLastMonth: number;
  active30d: number;
  deletionRequested: number;
}

/**
 * How many accounts the platform has, for operations, administrators and auditors (ADR 0022); those
 * who may see the accounts themselves get the way to the list.
 */
export function AccountFigures() {
  const may = useMay("accounts.stats", "read");
  const list = useMay("accounts", "read");
  const load = useCallback(
    () => (may ? api<{ figures: Figures }>("/accounts/stats").then((r) => r.figures) : Promise.resolve(null)),
    [may],
  );
  const { data } = useData(load);
  if (!may || !data) return null;
  return (
    <section className="space-y-2" aria-label={t("accounts.figuresTitle")}>
      <div className="flex flex-wrap items-baseline gap-3">
        <h2 className="text-sm font-semibold text-slate-700">{t("accounts.figuresTitle")}</h2>
        {list && (
          <Link className="text-sm text-brand-600 hover:underline" href="/accounts">
            {t("accounts.openList")}
          </Link>
        )}
      </div>
      <Stats
        items={[
          { label: t("accounts.figures.total"), value: number.format(data.total) },
          { label: t("accounts.figures.pro"), value: number.format(data.pro) },
          { label: t("accounts.figures.free"), value: number.format(data.free) },
          {
            label: t("accounts.figures.newThisMonth"),
            value: number.format(data.newThisMonth),
            hint: `${t("accounts.figures.newLastMonth")}: ${number.format(data.newLastMonth)}`,
          },
          { label: t("accounts.figures.active30d"), value: number.format(data.active30d) },
          {
            label: t("accounts.figures.deletionRequested"),
            value: number.format(data.deletionRequested),
            warn: data.deletionRequested > 0,
          },
        ]}
      />
    </section>
  );
}
