"use client";

import { useState } from "react";
import { t } from "@/lib/i18n";

/**
 * A value to enter elsewhere (an address, a token, a command), on its own line with a copy button,
 * as the portal shows them (apps/web/src/components/steps.tsx there).
 */
export function CopyLine({ value, label, large = false }: { value: string; label?: string; large?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="flex min-w-0 items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 py-1 pr-1 pl-3">
      <code
        aria-label={label}
        className={`min-w-0 flex-1 py-1 font-mono break-all whitespace-pre-wrap text-slate-800 ${large ? "text-sm" : "text-xs"}`}
      >
        {value}
      </code>
      <button
        type="button"
        className="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-teal-700 hover:bg-white"
        onClick={() => {
          void navigator.clipboard?.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? t("copy.copied") : t("copy.copy")}
      </button>
    </span>
  );
}
