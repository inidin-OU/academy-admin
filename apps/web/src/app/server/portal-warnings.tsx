"use client";

import { t } from "@/lib/i18n";

/**
 * What the portal's /readyz warns about (portal ADR 0449 addendum): the portal stays ready, so this is no alert of a
 * server, but something to put right before the next update. A known warning in words, any other as the portal sent it.
 */
export function PortalWarnings({ status }: { status: object }) {
  const { portalWarnings: warnings } = status as { portalWarnings?: string[] };
  if (!warnings?.length) return null;
  return (
    <section role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
      <h2 className="font-medium">{t("server.portalWarnings.title")}</h2>
      <ul className="mt-1 list-disc space-y-1 pl-5">
        {warnings.map((w) => {
          const [code = "", detail = ""] = w.split(/:\s*/, 2);
          return (
            <li key={w}>
              {code === "platform_tables_in_both_schemas"
                ? t("server.portalWarnings.platformTablesInBothSchemas", { tables: detail })
                : w}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
