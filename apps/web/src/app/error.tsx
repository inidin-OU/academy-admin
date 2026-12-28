"use client";

// The error page of a failed console page: a retry, a way back, and the error reported (the portal's ADR 0669).
import { useEffect } from "react";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { reportPageError } from "@/components/error-reports";
import { t } from "@/lib/i18n";

/**
 * A console page that failed: a retry and a way to the overview. The error itself is not shown; it goes to Logs →
 * Errors and events, masked, with the page as its pattern (the portal's ADR 0669).
 */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const pathname = usePathname();
  const params = useParams();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- One report per error: the page it failed on is read once.
  useEffect(() => reportPageError(error, pathname ?? "/", params ?? {}), [error]);
  return (
    <main className="app-canvas flex min-h-dvh flex-col items-center justify-center gap-4 px-4 py-10 text-center">
      <h1 className="text-xl font-semibold text-slate-900">{t("pageError.title")}</h1>
      <p className="max-w-md text-sm text-slate-600">{t("pageError.text")}</p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => reset()}
          className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700"
        >
          {t("pageError.retry")}
        </button>
        <Link href="/" className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white">
          {t("pageError.home")}
        </Link>
      </div>
    </main>
  );
}
