"use client";

import { useState } from "react";
import { Alert, card, field, Shell, Title, useMay, useData } from "@/components/shell";
import { FormDialog, useConfirm, useDialog } from "@/components/dialog";
import { CopyLine } from "@/components/copy-line";
import { Chips, ListToolbar, matches } from "@/components/parts";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { VOUCHER_KINDS, voucherBody, type VoucherKind } from "@/lib/vouchers";
import { VoucherRow, type Voucher } from "./voucher-row";

const load = () => api<{ vouchers: Voucher[] }>("/vouchers");

/** The platform's vouchers: a percentage or an amount off Pro, a plan or a course on request, or course points handed out free. */
export default function VouchersPage() {
  return (
    <Shell>
      <VouchersBody />
    </Shell>
  );
}

function VouchersBody() {
  const { data, error, busy, act, reload } = useData(load);
  const write = useMay("billing");
  const make = useDialog();
  const ask = useConfirm();
  const [q, setQ] = useState("");
  const [state, setState] = useState<"active" | "revoked" | "all">("all");
  const [off, setOff] = useState<"percent" | "amount">("percent");
  const [duration, setDuration] = useState<"once" | "months">("once");
  const [who, setWho] = useState<"anyone" | "learner" | "organisation">("anyone");
  const [kind, setKind] = useState<VoucherKind>("all");
  const [open, setOpen] = useState<string | null>(null);
  // Points are handed out free: no discount, redeemed once, never for an organisation.
  const points = kind === "points";
  async function create(f: FormData) {
    const r = await api<{ voucher: Voucher }>(
      "/vouchers",
      voucherBody((k) => String(f.get(k) ?? "").trim(), { kind, off, duration, who }),
    );
    await reload();
    return (
      <div className="space-y-2">
        <p role="status" className="text-emerald-800">
          {t("vouchers.made", { code: r.voucher.code })}
        </p>
        <CopyLine value={r.voucher.code} large />
      </div>
    );
  }
  const shown =
    data?.vouchers.filter(
      (v) =>
        (state === "all" || (state === "revoked" ? !!v.revokedAt : !v.revokedAt)) &&
        matches(q, v.code, v.note, v.learner?.name, v.learner?.email, v.organisation?.name, v.organisation?.slug),
    ) ?? [];

  return (
    <>
      {ask.element}
      <Title title={t("vouchers.title")} intro={t("vouchers.intro")} />
      <Alert text={error} />
      {write && (
        <FormDialog
          {...make.props}
          title={t("vouchers.new")}
          size="lg"
          submitLabel={t("vouchers.create")}
          onSubmit={create}
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="grid gap-1">
              {t("vouchers.code")}
              <input
                className={field}
                name="code"
                maxLength={32}
                pattern="[A-Za-z0-9-]{4,32}"
                placeholder={t("vouchers.codeHint")}
              />
            </label>
            <label className="grid gap-1">
              {t("vouchers.appliesTo")}
              <select
                className={field}
                name="appliesTo"
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value as VoucherKind);
                  if (e.target.value === "points" && who === "organisation") setWho("anyone");
                }}
              >
                {VOUCHER_KINDS.map((a) => (
                  <option key={a} value={a}>
                    {t(`vouchers.kinds.${a}` as MessageKey)}
                  </option>
                ))}
              </select>
            </label>
            {points ? (
              <>
                <label className="grid gap-1">
                  {t("vouchers.points")}
                  <input className={field} name="points" type="number" min={1} max={200} required />
                </label>
                <label className="grid gap-1">
                  {t("vouchers.pointsDays")}
                  <input
                    className={field}
                    name="pointsDays"
                    type="number"
                    min={1}
                    max={365}
                    required
                    defaultValue={90}
                  />
                </label>
                <p className="text-xs text-slate-500 sm:col-span-3">{t("vouchers.pointsHint")}</p>
              </>
            ) : (
              <>
                <label className="grid gap-1">
                  {t("vouchers.off")}
                  <select
                    className={field}
                    value={off}
                    onChange={(e) => setOff(e.target.value as "percent" | "amount")}
                  >
                    <option value="percent">{t("vouchers.percent")}</option>
                    <option value="amount">{t("vouchers.amount")}</option>
                  </select>
                </label>
                {off === "percent" ? (
                  <label className="grid gap-1">
                    {t("vouchers.percent")}
                    <input className={field} name="percent" type="number" min={1} max={100} required />
                  </label>
                ) : (
                  <label className="grid gap-1">
                    {t("vouchers.amount")}
                    <input className={field} name="amount" inputMode="decimal" required placeholder="10.00" />
                  </label>
                )}
              </>
            )}
            <label className="grid gap-1">
              {t("vouchers.who")}
              <select className={field} value={who} onChange={(e) => setWho(e.target.value as typeof who)}>
                <option value="anyone">{t("vouchers.anyone")}</option>
                <option value="learner">{t("vouchers.learner")}</option>
                {!points && <option value="organisation">{t("vouchers.organisation")}</option>}
              </select>
            </label>
            {who !== "anyone" && (
              <label className="grid gap-1">
                {t(who === "learner" ? "vouchers.learnerEmail" : "vouchers.organisationSlug")}
                <input
                  className={field}
                  name="target"
                  required
                  maxLength={200}
                  type={who === "learner" ? "email" : "text"}
                />
              </label>
            )}
            {!points && (
              <label className="grid gap-1">
                {t("vouchers.duration")}
                <select
                  className={field}
                  value={duration}
                  onChange={(e) => setDuration(e.target.value as "once" | "months")}
                >
                  <option value="once">{t("vouchers.once")}</option>
                  <option value="months">{t("vouchers.months")}</option>
                </select>
              </label>
            )}
            {!points && duration === "months" && (
              <label className="grid gap-1">
                {t("vouchers.monthsCount")}
                <input className={field} name="months" type="number" min={1} max={36} required />
              </label>
            )}
            <label className="grid gap-1">
              {t("vouchers.validUntil")}
              <input className={field} name="validUntil" type="date" />
            </label>
            <label className="grid gap-1">
              {t("vouchers.max")}
              <input
                className={field}
                name="max"
                type="number"
                min={1}
                max={100000}
                placeholder={t("vouchers.maxHint")}
              />
            </label>
            <label className="grid gap-1 sm:col-span-2">
              {t("vouchers.note")}
              <input className={field} name="note" maxLength={200} />
            </label>
          </div>
        </FormDialog>
      )}
      <ListToolbar
        search={{ value: q, onChange: setQ, placeholder: t("vouchers.search") }}
        count={data ? shown.length : undefined}
        filters={
          <Chips
            label={t("vouchers.title")}
            value={state}
            onChange={setState}
            options={[
              { key: "all", label: t("ui.all") },
              { key: "active", label: t("vouchers.notRevoked") },
              { key: "revoked", label: t("vouchers.revoked") },
            ]}
          />
        }
        add={write && { label: t("vouchers.new"), onClick: () => make.show() }}
      />
      {data && !data.vouchers.length && <p className="text-sm text-slate-500">{t("vouchers.none")}</p>}
      {data && data.vouchers.length > 0 && (
        <ul className={`${card} divide-y divide-slate-100 text-sm`}>
          {shown.map((v) => (
            <VoucherRow
              key={v.id}
              v={v}
              open={open === v.id}
              onOpen={() => setOpen(open === v.id ? null : v.id)}
              canRevoke={write && !v.revokedAt}
              busy={busy}
              onRevoke={() =>
                void ask
                  .confirm({
                    title: t("vouchers.revoke"),
                    body: t("vouchers.revokeConfirm", { code: v.code }),
                    confirmLabel: t("vouchers.revoke"),
                    danger: true,
                  })
                  .then((ok) => {
                    if (ok) void act(() => api(`/vouchers/${v.id}/revoke`, {}));
                  })
              }
            />
          ))}
        </ul>
      )}
    </>
  );
}
