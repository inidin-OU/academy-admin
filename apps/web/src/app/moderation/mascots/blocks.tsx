"use client";

/** The blocks of an organisation's set: one block's line, and the pop-ups that block a part or lift a block. */
import { type ReactNode } from "react";
import { FormDialog, useConfirm } from "@/components/dialog";
import { field, when } from "@/components/shell";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { type BlockView, type Detail, type Target } from "./model";

const whatOf = (b: { part: BlockView["part"]; key: string | null }) =>
  b.part === "set"
    ? t("orgMascots.blockedSet")
    : b.part === "slot"
      ? t("orgMascots.blockedSlot", { key: b.key ?? "" })
      : t("orgMascots.blockedSpeech", { key: b.key ?? "" });

/** One block: what, since when and by whom, the reasons, the statement; lifted ones with their note. */
export function BlockLine({ block: b, children }: { block: BlockView; children?: ReactNode }) {
  return (
    <div className={`space-y-1 rounded-lg border p-3 ${b.lifted ? "border-slate-200" : "border-red-200 bg-red-50/40"}`}>
      <p className="flex flex-wrap items-center gap-2 font-medium">
        {whatOf(b)} {children}
      </p>
      <p className="text-xs text-slate-500">
        {t("orgMascots.blockedSince", { at: when(b.blockedAt), by: b.blockedBy })}
        {b.version && <> · {t("orgMascots.blockedVersion", { version: b.version })}</>}
        {b.statement !== null && <> · {t("orgMascots.statement", { ref: b.statement })}</>}
      </p>
      <p>{b.facts}</p>
      <p className="text-xs text-slate-600">
        {t(`orgMascots.grounds.${b.ground}`)}: {b.rule}
      </p>
      {b.lifted && (
        <p className="text-xs text-slate-600">
          {t("orgMascots.liftedBy", { at: when(b.lifted.at), by: b.lifted.by ?? "—", note: b.lifted.note ?? "" })}
          {" · "}
          {b.lifted.notifiedAt
            ? t("orgMascots.liftTold", { at: when(b.lifted.notifiedAt) })
            : t("orgMascots.liftPending")}
        </p>
      )}
    </div>
  );
}

/** The reason for a block, in a pop-up over the set: it becomes the organisation's statement of reasons. Nothing of the set is touched. */
export function BlockForm({
  id,
  target,
  close,
  blocked,
}: {
  id: string;
  target: Target | null;
  close: () => void;
  blocked: (view: Detail, ref: number) => Promise<void>;
}) {
  const ask = useConfirm();
  const title = !target
    ? ""
    : target.part === "set"
      ? t("orgMascots.blockTitle.set")
      : t(`orgMascots.blockTitle.${target.part}`, { key: target.key });

  async function submit(f: FormData) {
    if (!target) return false;
    if (
      !(await ask.confirm({ title, body: t("orgMascots.confirm"), confirmLabel: t("orgMascots.block"), danger: true }))
    )
      return false;
    const out = await api<{ statement: { ref: number }; view: Detail }>(`/organisation-mascots/${id}/blocks`, {
      part: target.part,
      ...(target.part === "set" ? {} : { key: target.key }),
      reason: String(f.get("reason") ?? ""),
      ground: String(f.get("ground") ?? "terms"),
      rule: String(f.get("rule") ?? ""),
    });
    await blocked(out.view, out.statement.ref);
  }

  const label = "grid gap-1";
  return (
    <>
      {ask.element}
      <FormDialog
        open={!!target}
        onClose={close}
        title={title}
        description={t("orgMascots.blockHint")}
        size="lg"
        danger
        submitLabel={t("orgMascots.block")}
        onSubmit={submit}
      >
        <label className={label}>
          <span className="font-medium">{t("orgMascots.reason")}</span>
          <textarea name="reason" className={`${field} min-h-24`} required minLength={10} maxLength={3000} />
          <span className="text-xs text-slate-500">{t("orgMascots.reasonHint")}</span>
        </label>
        <div className="flex flex-wrap gap-3">
          <label className={label}>
            <span className="font-medium">{t("orgMascots.ground")}</span>
            <select name="ground" className={field} defaultValue="terms">
              <option value="law">{t("orgMascots.grounds.law")}</option>
              <option value="terms">{t("orgMascots.grounds.terms")}</option>
            </select>
          </label>
          <label className={`${label} min-w-64 flex-1`}>
            <span className="font-medium">{t("orgMascots.rule")}</span>
            <input
              name="rule"
              className={field}
              required
              minLength={3}
              maxLength={500}
              placeholder={t("orgMascots.ruleHint")}
            />
          </label>
        </div>
      </FormDialog>
    </>
  );
}

/** Lifting a block with a short note for the organisation, in a pop-up; the block stays in the history. */
export function LiftForm({
  id,
  block,
  close,
  lifted,
}: {
  id: string;
  block: BlockView | null;
  close: () => void;
  lifted: (view: Detail) => Promise<void>;
}) {
  return (
    <FormDialog
      open={!!block}
      onClose={close}
      title={block ? t("orgMascots.liftTitle", { what: whatOf(block) }) : ""}
      description={t("orgMascots.liftHint")}
      submitLabel={t("orgMascots.liftSubmit")}
      onSubmit={async (f) => {
        if (!block) return false;
        const out = await api<{ view: Detail }>(`/organisation-mascots/${id}/blocks/${block.id}/lift`, {
          note: String(f.get("note") ?? ""),
        });
        await lifted(out.view);
      }}
    >
      <label className="grid gap-1">
        <span className="font-medium">{t("orgMascots.note")}</span>
        <textarea name="note" className={`${field} min-h-16`} required minLength={3} maxLength={2000} />
        <span className="text-xs text-slate-500">{t("orgMascots.noteHint")}</span>
      </label>
    </FormDialog>
  );
}
