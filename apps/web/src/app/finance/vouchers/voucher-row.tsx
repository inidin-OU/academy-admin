"use client";

import { number, quiet, when } from "@/components/shell";
import { Fact, Facts, SummaryRow } from "@/components/parts";
import { money } from "@/lib/finance";
import { t, type MessageKey } from "@/lib/i18n";

export interface Voucher {
  id: string;
  code: string;
  percentOff: number | null;
  amountOffCents: number | null;
  currency: string | null;
  appliesTo: string;
  learner: { id: string; name: string; email: string } | null;
  organisation: { id: string; name: string; slug: string } | null;
  duration: "once" | "months";
  durationMonths: number | null;
  validUntil: string | null;
  maxRedemptions: number | null;
  redeemed: number;
  note: string;
  createdAt: string;
  revokedAt: string | null;
  active: boolean;
  /** A voucher of points: how many, and the days they last once redeemed (null for the others, or on a portal without them). */
  points?: number | null;
  pointsDays?: number | null;
}

/** What a voucher is worth: points and their days, or the discount and how long it runs on a subscription. */
function terms(v: Voucher) {
  if (v.appliesTo === "points") return t("vouchers.pointsTerms", { points: v.points ?? 0, days: v.pointsDays ?? 0 });
  const off = v.percentOff !== null ? `${v.percentOff} %` : money(v.amountOffCents ?? 0, v.currency ?? "eur");
  const runs =
    v.duration === "months" ? t("vouchers.forMonths", { months: v.durationMonths ?? 0 }) : t("vouchers.once");
  return `${off} · ${runs}`;
}

function target(v: Voucher) {
  if (v.learner) return `${t("vouchers.learner")}: ${v.learner.name || v.learner.email}`;
  if (v.organisation) return `${t("vouchers.organisation")}: ${v.organisation.name}`;
  return t("vouchers.anyone");
}

/**
 * One voucher as one line: its code, state and value. A click opens what it is for, who may redeem
 * it, how often it was, until when, and its note.
 */
export function VoucherRow({
  v,
  open,
  onOpen,
  canRevoke,
  busy,
  onRevoke,
}: {
  v: Voucher;
  open: boolean;
  onOpen: () => void;
  canRevoke: boolean;
  busy: boolean;
  onRevoke: () => void;
}) {
  return (
    <SummaryRow
      testId="voucher-row"
      title={<code className="font-semibold">{v.code}</code>}
      badges={
        <span
          className={`rounded px-1.5 py-0.5 text-xs ${v.active ? "bg-emerald-100 text-emerald-900" : "bg-slate-100"}`}
        >
          {t(v.revokedAt ? "vouchers.revoked" : v.active ? "vouchers.active" : "vouchers.inactive")}
        </span>
      }
      meta={`${terms(v)} · ${t(`vouchers.kinds.${v.appliesTo}` as MessageKey)}`}
      onOpen={onOpen}
      selected={open}
      aside={
        canRevoke && (
          <button type="button" className={quiet} disabled={busy} onClick={onRevoke}>
            {t("vouchers.revoke")}
          </button>
        )
      }
    >
      {open && (
        <Facts>
          <Fact label={t("vouchers.appliesTo")}>{t(`vouchers.kinds.${v.appliesTo}` as MessageKey)}</Fact>
          <Fact label={t("vouchers.who")}>{target(v)}</Fact>
          <Fact label={t("vouchers.max")}>
            {t("vouchers.redeemed", {
              count: number.format(v.redeemed),
              max: v.maxRedemptions === null ? "∞" : number.format(v.maxRedemptions),
            })}
          </Fact>
          <Fact label={t("vouchers.validUntil")}>{v.validUntil ? when(v.validUntil) : "–"}</Fact>
          {v.note && <Fact label={t("vouchers.note")}>{v.note}</Fact>}
        </Facts>
      )}
    </SummaryRow>
  );
}
