"use client";

import { useState } from "react";
import { field } from "@/components/shell";
import { t } from "@/lib/i18n";

export type SigningMode = "test" | "production" | "off";

/**
 * The signing mode of Content Credentials (Settings → Mode and key): the option names only the mode, and
 * the line under it says what the chosen one does. With the hint in the option, it ran over the next field.
 */
export function ModeField({ initial }: { initial: SigningMode }) {
  const [mode, setMode] = useState<SigningMode>(initial);
  return (
    <label className="grid min-w-0 gap-1">
      {t("contentCredentials.mode")}
      <select
        className={`${field} w-full min-w-0`}
        name="mode"
        defaultValue={initial}
        onChange={(e) => setMode(e.target.value as SigningMode)}
      >
        {(["test", "production", "off"] as const).map((m) => (
          <option key={m} value={m}>
            {t(`contentCredentials.modes.${m}`)}
          </option>
        ))}
      </select>
      <span className="text-xs text-slate-500">{t(`contentCredentials.modeHints.${mode}`)}</span>
    </label>
  );
}
