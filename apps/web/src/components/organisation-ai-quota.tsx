"use client";

import { field, number, quiet } from "@/components/shell";
import { FormDialog, useDialog } from "@/components/dialog";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

/** What the AI quota needs of an organisation (GET /api/organisations, for those who may read the quota). */
export interface QuotaOrg {
  id: string;
  name: string;
  aiDailyTokenBudget?: number | null;
  aiDailyBudgetEur?: number | null;
}

/** The organisation's daily AI quota in words: tokens (or the platform's default) and euros. */
export function aiQuotaLine(o: QuotaOrg, fallback: number | null) {
  return t("organisations.budgetLine", {
    tokens:
      o.aiDailyTokenBudget == null
        ? `${number.format(fallback ?? 0)} (${t("organisations.budgetDefault")})`
        : number.format(o.aiDailyTokenBudget),
    eur: o.aiDailyBudgetEur == null ? t("organisations.noEur") : `${o.aiDailyBudgetEur} €`,
  });
}

/**
 * Changing an organisation's AI quota (organisations.aiQuota: AI and accounting): its button and pop-up,
 * on the organisation's AI tab and on AI → Organisation quotas.
 */
export function AiQuotaEdit({
  org: o,
  fallback,
  onSaved,
}: {
  org: QuotaOrg;
  fallback: number | null;
  onSaved: () => Promise<void>;
}) {
  const dialog = useDialog();
  const num = (f: FormData, k: string) => {
    const v = String(f.get(k) ?? "").trim();
    return v ? Number(v) : null;
  };
  return (
    <>
      <button type="button" className={quiet} onClick={() => dialog.show()}>
        {t("organisations.editBudget")}
      </button>
      <FormDialog
        {...dialog.props}
        title={t("organisations.aiBudget")}
        description={`${o.name} · ${t("organisations.aiBudgetHint", { tokens: number.format(fallback ?? 0) })}`}
        onSubmit={async (f) => {
          await api(`/organisations/${o.id}/ai-budget`, undefined, "PUT", {
            dailyTokens: num(f, "dailyTokens"),
            dailyEur: num(f, "dailyEur"),
          });
          await onSaved();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1">
            {t("organisations.dailyTokens")}
            <input
              className={field}
              name="dailyTokens"
              type="number"
              min={1}
              defaultValue={o.aiDailyTokenBudget ?? ""}
              autoFocus
            />
          </label>
          <label className="grid gap-1">
            {t("organisations.dailyEur")}
            <input
              className={field}
              name="dailyEur"
              type="number"
              min={0.01}
              step={0.01}
              defaultValue={o.aiDailyBudgetEur ?? ""}
            />
          </label>
        </div>
      </FormDialog>
    </>
  );
}
