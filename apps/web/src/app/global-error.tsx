"use client";

// The error page when the console's frame itself failed; the error is reported (the portal's ADR 0669).
import { useEffect } from "react";
import { reportPageError } from "@/components/error-reports";
import { t } from "@/lib/i18n";
import "./globals.css";

/**
 * When even the console's frame failed: its own page with a retry. The error goes to Logs → Errors and events,
 * masked, with the page as its pattern (the portal's ADR 0669).
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => reportPageError(error, window.location.pathname), [error]);
  return (
    <html lang="en">
      <body>
        <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-4 py-10 text-center">
          <h1 className="text-xl font-semibold text-slate-900">{t("pageError.title")}</h1>
          <p className="max-w-md text-sm text-slate-600">{t("pageError.text")}</p>
          <button
            type="button"
            onClick={() => reset()}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700"
          >
            {t("pageError.retry")}
          </button>
        </main>
      </body>
    </html>
  );
}
