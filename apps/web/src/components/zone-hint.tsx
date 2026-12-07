import type { InputHTMLAttributes } from "react";
import { field } from "@/components/shell";
import { shownZone } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { zoneName } from "@/lib/time-zone";

/** Next to a date-and-time input: the zone its times are read in, the viewer's (ADR 0021, addendum Z7). */
export function ZoneHint() {
  return <p className="text-xs text-slate-500">{t("ui.zoneOfInput", { zone: zoneName(shownZone()) })}</p>;
}

/** A date-and-time input with the zone under it; its value is the wall clock in the viewer's zone (lib/dates.ts). */
export function ZonedInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  return (
    <>
      <input className={field} {...props} type="datetime-local" />
      <ZoneHint />
    </>
  );
}
