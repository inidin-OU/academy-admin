"use client";

import { useMemo, useState } from "react";
import { Alert, button, field, heading } from "@/components/shell";
import { api, ApiError } from "@/lib/api";
import { deviceZone, setViewerZone } from "@/lib/dates";
import { apiErrorText, t } from "@/lib/i18n";
import { zoneName, zoneOptions } from "@/lib/time-zone";

/**
 * The member's own time zone on the Account page (ADR 0021, addendum Z7): every date and time of the console is
 * shown in it. Automatic is the device's zone; a chosen one holds on every device. Saving reloads the page, so
 * everything already shown follows.
 */
export function TimeZoneChoice({ chosen }: { chosen: string | null }) {
  const device = deviceZone();
  // A zone chosen on another device that this browser lists under another name stays selectable.
  const options = useMemo(() => {
    const all = zoneOptions(device);
    return chosen && !all.includes(chosen) ? [chosen, ...all] : all;
  }, [device, chosen]);
  const [value, setValue] = useState(chosen ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setProblem(null);
    try {
      const timeZone = value || null;
      await api("/account/time-zone", undefined, "PUT", { timeZone });
      setViewerZone(timeZone);
      window.location.reload();
    } catch (err) {
      setProblem(apiErrorText(err instanceof ApiError ? err : null));
      setBusy(false);
    }
  }

  return (
    <section className="space-y-2">
      <h2 className={heading}>{t("account.timeZone.title")}</h2>
      <p className="max-w-3xl text-sm text-slate-500">{t("account.timeZone.intro")}</p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-sm">
          {t("account.timeZone.label")}
          <select className={field} value={value} onChange={(e) => setValue(e.target.value)} disabled={busy}>
            <option value="">{t("account.timeZone.automatic", { zone: zoneName(device) })}</option>
            {options.map((z) => (
              <option key={z} value={z}>
                {zoneName(z)}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className={button}
          disabled={busy || value === (chosen ?? "")}
          onClick={() => void save()}
        >
          {t("ui.save")}
        </button>
      </div>
      <Alert text={problem} />
    </section>
  );
}
