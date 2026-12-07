"use client";

import { ConsoleLog } from "@/components/console-log";
import { Shell, Title } from "@/components/shell";
import { t, type MessageKey } from "@/lib/i18n";
import type { LogKind } from "@/lib/logs";

/** A page of the Logs area over the console's own log: one kind, or all, with filters by person and words. */
export function ConsoleLogPage({ kind }: { kind: LogKind }) {
  return (
    <Shell>
      <Title title={t(`logs.pages.${kind}.title` as MessageKey)} intro={t(`logs.pages.${kind}.intro` as MessageKey)} />
      <ConsoleLog kind={kind} />
      <p className="text-sm text-slate-500">{t("logs.readOnly")}</p>
    </Shell>
  );
}
