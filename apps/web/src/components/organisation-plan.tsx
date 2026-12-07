"use client";

/** An organisation's plan panel: the plan in force, the plan set by hand in a dialog, and the add-ons. */
import { button, field } from "@/components/shell";
import { FormDialog, useDialog } from "@/components/dialog";
import { Fact, Facts } from "@/components/parts";
import {
  GivenAddonFields,
  givenAddonsOf,
  OrganisationAddons,
  useOrganisationAddons,
  type AddonInfo,
} from "@/components/organisation-addons";
import { api } from "@/lib/api";
import { dayOrDate } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";

const PLANS = ["free", "pro", "business", "enterprise"] as const;

/** The plan in force, as the page passes it. */
type Current = { plan: string; source: "manual" | "subscription" | "free"; until: string | null; beta?: boolean };
/** The plan given by hand as far as the page knows it. */
type Manual = { plan: string; extraPacks: number; until: string | null; note: string } | null;

/**
 * An organisation's plan and add-ons, as Organisations and Organisation plans both show them:
 * the plan in force, "Set plan by hand" in a dialog (with the recurring add-ons given with it),
 * the packs of factory runs and what it bought or asked for.
 */
export function OrganisationPlanPanel({
  orgId,
  name,
  current,
  manual,
  write,
  onSaved,
}: {
  orgId: string;
  name: string;
  current: Current;
  /** The plan given by hand as far as the page knows it. */
  manual: Manual;
  write: boolean;
  onSaved: () => void | Promise<void>;
}) {
  const addons = useOrganisationAddons(orgId);
  const edit = useDialog();
  const given = Object.entries(addons.info?.manual?.addons ?? {}).filter(([, n]) => n > 0);
  return (
    <div className="space-y-3 text-sm">
      <PlanFacts current={current} manual={manual} given={given} />
      <p className="text-xs text-slate-500">{t("organisations.manualPlanHint")}</p>
      {write ? (
        <button type="button" className={button} onClick={() => edit.show()}>
          {t("organisations.setPlan")}
        </button>
      ) : (
        <p className="text-xs text-slate-500">{t("finance.readOnly")}</p>
      )}
      <FormDialog
        {...edit.props}
        title={t("organisations.planTitle", { name })}
        size="lg"
        onSubmit={async (f) => {
          const plan = String(f.get("plan") ?? "");
          const extra = givenAddonsOf(f, addons.info);
          await api(
            `/organisations/${orgId}/plan`,
            undefined,
            "PUT",
            plan
              ? {
                  plan,
                  extraPacks: Number(f.get("extraPacks") || 0),
                  until: String(f.get("until") || "") || null,
                  note: String(f.get("note") ?? ""),
                  ...(extra ? { addons: extra } : {}),
                }
              : { plan: null },
          );
          await addons.reload();
          await onSaved();
        }}
      >
        <PlanFields current={current} manual={manual} info={addons.info} />
      </FormDialog>
      <OrganisationAddons orgId={orgId} info={addons.info} canWrite={write} onChange={addons.setInfo} />
    </div>
  );
}

/** The plan in force with its source and end, the plan given by hand, and the add-ons given now. */
function PlanFacts({ current, manual, given }: { current: Current; manual: Manual; given: [string, number][] }) {
  return (
    <Facts>
      <Fact label={t("organisations.planLabel")}>
        {t(`organisations.plans.${current.plan}` as MessageKey)} ·{" "}
        {t(
          `organisations.planSources.${current.source === "manual" && current.beta ? "beta" : current.source}` as MessageKey,
        )}
        {current.until && ` · ${t("organisations.until", { date: dayOrDate(current.until) })}`}
      </Fact>
      {manual && (manual.extraPacks > 0 || manual.note) && (
        <Fact label={t("organisations.manualPlan")}>
          {[manual.extraPacks > 0 && `${t("orgPlans.packs")}: ${manual.extraPacks}`, manual.note]
            .filter(Boolean)
            .join(" · ")}
        </Fact>
      )}
      {given.length > 0 && (
        <Fact label={t("organisations.givenNow")}>
          {given.map(([k, n]) => `${t(`pricing.addons.names.${k}` as MessageKey)} × ${n}`).join(", ")}
        </Fact>
      )}
    </Facts>
  );
}

/** The fields of "Set plan by hand": the plan, packs, end and note, each starting at what is given now. */
function PlanFields({ current, manual, info }: { current: Current; manual: Manual; info: AddonInfo | null }) {
  return (
    <>
      <p className="text-slate-500">{t("organisations.manualPlanHint")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1">
          {t("organisations.manualPlan")}
          <select
            className={field}
            name="plan"
            defaultValue={manual?.plan ?? (current.source === "manual" ? current.plan : "")}
          >
            <option value="">{t("orgPlans.none")}</option>
            {PLANS.map((p) => (
              <option key={p} value={p}>
                {t(`organisations.plans.${p}` as MessageKey)}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          {t("orgPlans.packs")}
          <input
            className={field}
            name="extraPacks"
            type="number"
            min={0}
            max={1000}
            defaultValue={manual?.extraPacks ?? 0}
          />
        </label>
        <label className="grid gap-1">
          {t("orgPlans.until")}
          <input
            className={field}
            name="until"
            type="date"
            defaultValue={
              manual?.until?.slice(0, 10) ?? (current.source === "manual" ? (current.until?.slice(0, 10) ?? "") : "")
            }
          />
        </label>
        <label className="grid gap-1">
          {t("orgPlans.note")}
          <input className={field} name="note" maxLength={500} defaultValue={manual?.note ?? ""} />
        </label>
      </div>
      <GivenAddonFields info={info} disabled={false} />
    </>
  );
}
