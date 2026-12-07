"use client";

import { useCallback } from "react";
import { Alert, button, field, number, useMay, useData, when } from "@/components/shell";
import { FormDialog, useDialog } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { More, Stats } from "@/components/parts";
import { api } from "@/lib/api";
import { money } from "@/lib/finance";
import { date } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";

/** A lot of course points (the portal's ADR 0437): Pro's month, points given back, a voucher's, or goodwill from the team. */
export interface PointLot {
  id: string;
  source: string;
  period: string | null;
  pointsTotal: number;
  pointsLeft: number;
  expiresAt: string;
  createdAt: string;
  reason: string | null;
  expired: boolean;
  givenBy: { name: string; email: string } | null;
}
/** Features bought later for a course, or with a course on request. */
export interface FeaturePurchase {
  id: string;
  with: "later" | "course";
  course: { id: string; title: string } | null;
  pay: string;
  points: number | null;
  amountCents: number | null;
  currency: string | null;
  status: string;
  createdAt: string;
  paidAt: string | null;
  features: { key: string; status: string }[];
}
/** null while the portal doesn't keep course features (its migration 0470). */
export interface CoursePoints {
  balance: number;
  lots: PointLot[];
  purchases: FeaturePurchase[];
}

const SOURCES = ["pro_month", "refund", "voucher", "goodwill"];
const FEATURES = ["read_aloud", "audio_narrated", "audio_dialog"];
const label = (group: string, key: string, known: readonly string[]) =>
  known.includes(key) ? t(`coursePoints.${group}.${key}` as MessageKey) : key;
const day = (at: string) => date(at);

/** A learner's course points: the balance, the lots, what they bought with them or with money, and goodwill points from the team. */
export function LearnerPoints({ accountId, name }: { accountId: string; name: string }) {
  const write = useMay("learners");
  const give = useDialog();
  const load = useCallback(() => api<{ points: CoursePoints | null }>(`/learners/${accountId}/points`), [accountId]);
  const { data, error, reload } = useData(load);
  const p = data?.points;
  const live = p?.lots.filter((l) => !l.expired) ?? [];
  const next = live.filter((l) => l.pointsLeft > 0).sort((a, b) => a.expiresAt.localeCompare(b.expiresAt))[0];
  return (
    <div className="space-y-3 text-sm">
      <Alert text={error} />
      {data && !p && <p className="text-slate-500">{t("coursePoints.outdated")}</p>}
      {p && (
        <>
          <More text={t("coursePoints.hint")} />
          <Stats
            items={[
              { label: t("coursePoints.balance"), value: number.format(p.balance) },
              { label: t("coursePoints.lotsLive"), value: number.format(live.length) },
              {
                label: t("coursePoints.nextExpiry"),
                value: next ? day(next.expiresAt) : "—",
                hint: next ? t("coursePoints.nextPoints", { points: next.pointsLeft }) : undefined,
              },
              { label: t("coursePoints.purchasesCount"), value: number.format(p.purchases.length) },
            ]}
          />
          {write && (
            <button type="button" className={button} onClick={() => give.show()}>
              {t("coursePoints.give")}
            </button>
          )}
          <Fold
            title={t("coursePoints.lots")}
            meta={t("coursePoints.lotsMeta", { count: p.lots.length, live: live.length })}
            open={live.length > 0}
          >
            {p.lots.length ? (
              <ul className="space-y-1">
                {p.lots.map((l) => (
                  <li key={l.id} className={l.expired ? "text-slate-400" : undefined}>
                    <span className="font-medium">{label("sources", l.source, SOURCES)}</span>
                    {l.period && <span> ({l.period.slice(0, 7)})</span>}
                    {" · "}
                    {t("coursePoints.leftOf", { left: l.pointsLeft, total: l.pointsTotal })}
                    {" · "}
                    {t(l.expired ? "coursePoints.expired" : "coursePoints.expires", { date: day(l.expiresAt) })}
                    {l.givenBy && (
                      <span className="text-slate-500">
                        {" "}
                        · {t("coursePoints.givenBy", { name: l.givenBy.name || l.givenBy.email })}
                      </span>
                    )}
                    {l.reason && <span className="block text-xs text-slate-500">{l.reason}</span>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-slate-500">{t("coursePoints.noLots")}</p>
            )}
          </Fold>
          <Fold title={t("coursePoints.purchases")} meta={String(p.purchases.length)}>
            {p.purchases.length ? (
              <ul className="space-y-1">
                {p.purchases.map((o) => (
                  <li key={o.id}>
                    <span className="font-medium">{o.course?.title || t("coursePoints.courseComing")}</span>
                    {" · "}
                    {o.features.map((f) => `${label("features", f.key, FEATURES)} (${f.status})`).join(", ") || "—"}
                    {" · "}
                    {o.pay === "points"
                      ? t("coursePoints.paidPoints", { points: o.points ?? 0 })
                      : o.amountCents !== null
                        ? money(o.amountCents, o.currency ?? "eur")
                        : o.pay}
                    {" · "}
                    {o.status}
                    <span className="text-slate-500">
                      {" "}
                      · {t(o.with === "course" ? "coursePoints.withCourse" : "coursePoints.later")} ·{" "}
                      {when(o.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-slate-500">{t("coursePoints.noPurchases")}</p>
            )}
          </Fold>
        </>
      )}
      <FormDialog
        {...give.props}
        title={t("coursePoints.give")}
        description={t("coursePoints.giveFor", { name })}
        submitLabel={t("coursePoints.giveSubmit")}
        onSubmit={async (f) => {
          await api(`/learners/${accountId}/points`, {
            points: Number(f.get("points")),
            days: Number(f.get("days")),
            reason: String(f.get("reason") ?? "").trim(),
          });
          await reload();
        }}
      >
        <p className="text-xs text-slate-500">{t("coursePoints.giveHint")}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1">
            {t("coursePoints.points")}
            <input className={field} name="points" type="number" min={1} max={200} required />
          </label>
          <label className="grid gap-1">
            {t("coursePoints.days")}
            <input className={field} name="days" type="number" min={1} max={365} required defaultValue={90} />
          </label>
        </div>
        <label className="grid gap-1">
          {t("coursePoints.reason")}
          <textarea className={field} name="reason" minLength={3} maxLength={500} required rows={3} />
        </label>
      </FormDialog>
    </div>
  );
}
