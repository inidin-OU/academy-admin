"use client";

/** One provider as one line of the register: its name, its chips and what it receives, kept apart from the page. */
import { quiet } from "@/components/shell";
import { SummaryRow } from "@/components/parts";
import { t } from "@/lib/i18n";
import { transferLabel, type Provider } from "./model";

/** A provider's line; with the right to change it, it opens the dialog. */
export function Row({ p, write, onEdit }: { p: Provider; write: boolean; onEdit: () => void }) {
  const chip = "rounded-full px-2 py-0.5 text-xs font-medium";
  return (
    <SummaryRow
      title={
        <span className={p.active ? "" : "opacity-60"}>
          {p.name}{" "}
          <span className="font-normal text-slate-500">
            · {p.legalName}
            {p.country ? ` · ${p.country}` : ""}
          </span>
        </span>
      }
      onOpen={write ? onEdit : undefined}
      badges={
        <>
          {!p.active && <span className={`${chip} bg-slate-100 text-slate-700`}>{t("providerRegister.inactive")}</span>}
          {p.active && !p.inPrivacy && (
            <span className={`${chip} bg-slate-100 text-slate-700`}>{t("providerRegister.notInPrivacy")}</span>
          )}
          {p.dpaSubProcessor && (
            <span className={`${chip} bg-sky-50 text-sky-800`}>{t("providerRegister.annex3Chip")}</span>
          )}
        </>
      }
      meta={
        <>
          {p.purpose.en ? <span className="block text-sm text-slate-600">{p.purpose.en}</span> : null}
          {transferLabel(p.transfer)} · {keptLabel(p.retentionDays)}
          {p.noTraining ? ` · ${t("providerRegister.noTrainingShort")}` : ""}
        </>
      }
      aside={
        write && (
          <button type="button" className={quiet} onClick={onEdit}>
            {t("providerRegister.edit")}
          </button>
        )
      }
    />
  );
}

const keptLabel = (days: number | null) =>
  days === null
    ? t("providerRegister.kept.terms")
    : days === 0
      ? t("providerRegister.kept.none")
      : t("providerRegister.kept.days", { days });
