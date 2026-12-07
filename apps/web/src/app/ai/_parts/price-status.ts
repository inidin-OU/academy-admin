/** Maps each provider price-review status to its displayed colour. */
"use client";

import type { ModelPrice } from "@/lib/ai";

/** Visual tone for the review status of a provider model price. */
export const STATUS_TONE: Record<ModelPrice["status"], string> = {
  matches: "bg-emerald-100 text-emerald-900",
  applied: "bg-emerald-100 text-emerald-900",
  manual: "bg-slate-100 text-slate-700",
  not_found: "bg-slate-100 text-slate-500",
  pending: "bg-amber-100 text-amber-900",
  below_list: "bg-amber-100 text-amber-900",
  single: "bg-amber-100 text-amber-900",
  differs: "bg-amber-100 text-amber-900",
};
