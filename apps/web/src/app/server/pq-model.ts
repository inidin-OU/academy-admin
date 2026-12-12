/**
 * The server page's tab Post-quantum (ADR 0035): what /api/server/post-quantum answers, and how the tab orders and
 * colours it. Green: the post-quantum key exchange; amber: a warning to catch up on; grey: unknown.
 */

/** A row's status: the post-quantum exchange, a warning to catch up on, or not known. */
export type PqStatus = "pq" | "warning" | "unknown";
/** Where a connection runs: our own servers, third parties, or into our endpoints. */
export type PqSection = "internal" | "external" | "incoming";
/** The sections in the order the tab shows them. */
export const PQ_SECTIONS: readonly PqSection[] = ["internal", "external", "incoming"];

/** One connection: who connects to whom, with which group, its status, reason and when last seen. */
export interface PqRow {
  section: PqSection;
  component: string | null;
  peer: string;
  group: string | null;
  status: PqStatus;
  reason: string;
  detail: string | null;
  lastSeen: string | null;
  browsers: boolean;
}

/** The route's whole answer: the portal's state, the last check, the counts and the rows. */
export interface PqOverview {
  portal: "ok" | "portal_outdated";
  checkedAt: string | null;
  summary: Record<PqStatus, number>;
  rows: PqRow[];
}

/** The chip's colours per status: never red, a missing post-quantum exchange is no alarm. */
export const PQ_TONE: Record<PqStatus, { dot: string; band: string; text: string }> = {
  pq: { dot: "bg-emerald-500", band: "border-emerald-200 bg-emerald-50", text: "text-emerald-900" },
  warning: { dot: "bg-amber-500", band: "border-amber-300 bg-amber-50", text: "text-amber-900" },
  unknown: { dot: "bg-slate-400", band: "border-slate-200 bg-slate-50", text: "text-slate-700" },
};

const ORDER: Record<PqStatus, number> = { warning: 0, unknown: 1, pq: 2 };

/** One section's rows: warnings first, then unknown, then post-quantum; within each by component and peer. */
export function sectionRows(rows: PqRow[], section: PqSection): PqRow[] {
  return rows
    .filter((r) => r.section === section)
    .sort(
      (a, b) =>
        ORDER[a.status] - ORDER[b.status] ||
        (a.component ?? "").localeCompare(b.component ?? "") ||
        a.peer.localeCompare(b.peer),
    );
}

/** The sections that have rows, in their fixed order. */
export const sectionsOf = (rows: PqRow[]): PqSection[] => PQ_SECTIONS.filter((s) => rows.some((r) => r.section === s));
