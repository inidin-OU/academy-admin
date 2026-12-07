"use client";

import { button, field, quiet } from "@/components/shell";
import { ConfirmDialog, FormDialog, useDialog } from "@/components/dialog";
import { Fact, Facts } from "@/components/parts";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

/** A platform account's Pro as support and administrators see it. */
export interface ProState {
  premium: boolean;
  source: "manual" | "subscription" | null;
  until: string | null;
  note: string;
}

/**
 * Pro by hand (ADR 0022): support from the ticket the account reported (`/learners/:id/plan` with the
 * ticket in `extra`), an administrator from Accounts without a purpose (`/accounts/:id/plan`). Pro the
 * person bought is theirs: it can't be changed here.
 */
export function ProByHand({
  path,
  extra = {},
  state,
  name,
  disabled = false,
  onDone,
}: {
  path: string;
  extra?: Record<string, unknown>;
  state: ProState;
  name: string;
  disabled?: boolean;
  onDone: () => Promise<void> | void;
}) {
  const give = useDialog();
  const end = useDialog();
  const manual = state.source === "manual";
  return (
    <div className="space-y-3 text-sm">
      <Facts>
        <Fact label={t("learners.blocks.plan")}>
          {state.premium
            ? manual
              ? t("learners.planManual", { until: state.until ?? t("learners.untilEnded") })
              : t("learners.planBought")
            : t("learners.planFree")}
        </Fact>
        {manual && state.note && <Fact label={t("learners.note")}>{state.note}</Fact>}
      </Facts>
      {state.source !== "subscription" && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={disabled} onClick={() => give.show()}>
            {manual ? t("learners.changePremium") : t("learners.givePremium")}
          </button>
          {manual && (
            <button type="button" className={quiet} disabled={disabled} onClick={() => end.show()}>
              {t("learners.end")}
            </button>
          )}
        </div>
      )}
      <FormDialog
        {...give.props}
        title={manual ? t("learners.changePremium") : t("learners.givePremium")}
        submitLabel={manual ? t("learners.save") : t("learners.givePremium")}
        onSubmit={async (f) => {
          await api(path, undefined, "PUT", {
            ...extra,
            premium: true,
            until: String(f.get("until") || "") || null,
            note: String(f.get("note") ?? ""),
          });
          await onDone();
        }}
      >
        <label className="grid gap-1">
          {t("learners.untilLabel")}
          <input className={field} name="until" type="date" defaultValue={manual ? (state.until ?? "") : ""} />
        </label>
        <label className="grid gap-1">
          {t("learners.note")}
          <input className={field} name="note" maxLength={500} defaultValue={manual ? state.note : ""} />
        </label>
      </FormDialog>
      <ConfirmDialog
        {...end.props}
        title={t("learners.end")}
        body={t("learners.endConfirm", { name })}
        confirmLabel={t("learners.end")}
        onConfirm={async () => {
          await api(path, undefined, "PUT", { ...extra, premium: false });
          await onDone();
        }}
      />
    </div>
  );
}
