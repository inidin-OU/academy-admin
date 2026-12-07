/** A server's or a check's state, and its colours on the server page. */
export type Level = "ok" | "warning" | "critical" | "stale";

export const TONE: Record<Level, { dot: string; band: string; text: string; bar: string }> = {
  ok: {
    dot: "bg-emerald-500",
    band: "border-emerald-200 bg-emerald-50",
    text: "text-emerald-900",
    bar: "bg-emerald-500",
  },
  warning: { dot: "bg-amber-500", band: "border-amber-300 bg-amber-50", text: "text-amber-900", bar: "bg-amber-500" },
  critical: { dot: "bg-red-600", band: "border-red-300 bg-red-50", text: "text-red-900", bar: "bg-red-600" },
  stale: { dot: "bg-red-600", band: "border-red-300 bg-red-50", text: "text-red-900", bar: "bg-slate-400" },
};
