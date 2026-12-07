"use client";

import { t, type MessageKey } from "@/lib/i18n";

export interface TicketSummary {
  id: string;
  number: number;
  subject: string;
  category: string;
  priority: string;
  status: string;
  queue: string;
  escalated: boolean;
  organisation: { id: string; name: string } | null;
  reporter: { name: string; email: string; accountId: string | null };
  assignee: { staffId: string; name: string; email: string } | null;
  sla: { respondBy: string | null; resolveBy: string | null; overdue: "response" | "resolution" | null };
  rating: number | null;
  mergedInto: { id: string; number: number } | null;
  createdAt: string;
  updatedAt: string;
}

export function TicketBadges({ ticket: tk }: { ticket: TicketSummary }) {
  const badge = "rounded px-1.5 py-0.5 text-xs";
  return (
    <>
      <span className={`${badge} bg-slate-100`}>{t(`tickets.status.${tk.status}` as MessageKey)}</span>
      <span
        className={`${badge} ${tk.priority === "urgent" || tk.priority === "high" ? "bg-amber-100 text-amber-900" : "bg-slate-100"}`}
      >
        {t(`tickets.priority.${tk.priority}` as MessageKey)}
      </span>
      <span className={`${badge} bg-slate-100`}>{t(`tickets.category.${tk.category}` as MessageKey)}</span>
      {tk.escalated && <span className={`${badge} bg-slate-100`}>{t("tickets.escalated")}</span>}
      {tk.sla.overdue && (
        <span className={`${badge} bg-red-100 text-red-900`}>
          {t(`tickets.overdue.${tk.sla.overdue}` as MessageKey)}
        </span>
      )}
    </>
  );
}
