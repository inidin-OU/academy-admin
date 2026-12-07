"use client";

/** The last-fetch line of a Termly document, its own part so the document's fold stays readable. */
import { when } from "@/components/shell";
import { t } from "@/lib/i18n";
import type { FetchStatus } from "./model";

/** The line under a Termly document: the text the pages show, or that none is there yet, and a failed last fetch. */
export function Fetched({ status }: { status: FetchStatus | undefined }) {
  if (!status) return null;
  const { text } = status;
  return (
    <p className="text-xs text-slate-500">
      {text
        ? text.version !== null && text.releasedAt
          ? t("legal.fetch.kept", {
              name: text.name,
              version: String(text.version),
              released: when(text.releasedAt),
              fetched: when(text.fetchedAt),
              checked: when(text.checkedAt),
            })
          : t("legal.fetch.keptShort", {
              name: text.name,
              fetched: when(text.fetchedAt),
              checked: when(text.checkedAt),
            })
        : t("legal.fetch.none")}
      {status.error && (
        <span className="block text-red-700">
          {t("legal.fetch.failed", { at: when(status.checkedAt), error: status.error })}
        </span>
      )}
    </p>
  );
}
