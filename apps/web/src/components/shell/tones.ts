/** The colour of each area of the menu; a part of its own, as the rail, the pages and the search all use it. */

/**
 * Each area has its colour, as in the portal's platform area (its SECTION_TONES): the chip of its icon
 * in the rail, the icons of its pages and the open page. Watch and lab, areas of their own here, took
 * two of the portal's other colours.
 */
export const TONES: Record<string, { chip: string; on: string; icon: string; active: string }> = {
  overview: {
    chip: "bg-sky-50 text-sky-600",
    on: "bg-sky-100 text-sky-700",
    icon: "[&>svg]:text-sky-500",
    active: "bg-sky-50 text-brand-600 [&>svg]:text-sky-600",
  },
  watch: {
    chip: "bg-amber-50 text-amber-600",
    on: "bg-amber-100 text-amber-700",
    icon: "[&>svg]:text-amber-500",
    active: "bg-amber-50 text-brand-600 [&>svg]:text-amber-600",
  },
  operations: {
    chip: "bg-slate-100 text-slate-600",
    on: "bg-slate-200 text-slate-700",
    icon: "[&>svg]:text-slate-500",
    active: "bg-slate-100 text-brand-600 [&>svg]:text-slate-600",
  },
  lab: {
    chip: "bg-emerald-50 text-emerald-600",
    on: "bg-emerald-100 text-emerald-700",
    icon: "[&>svg]:text-emerald-500",
    active: "bg-emerald-50 text-brand-600 [&>svg]:text-emerald-600",
  },
  support: {
    chip: "bg-sky-50 text-sky-600",
    on: "bg-sky-100 text-sky-700",
    icon: "[&>svg]:text-sky-500",
    active: "bg-sky-50 text-brand-600 [&>svg]:text-sky-600",
  },
  courses: {
    chip: "bg-violet-50 text-violet-600",
    on: "bg-violet-100 text-violet-700",
    icon: "[&>svg]:text-violet-500",
    active: "bg-violet-50 text-brand-600 [&>svg]:text-violet-600",
  },
  ai: {
    chip: "bg-fuchsia-50 text-fuchsia-600",
    on: "bg-fuchsia-100 text-fuchsia-700",
    icon: "[&>svg]:text-fuchsia-500",
    active: "bg-fuchsia-50 text-brand-600 [&>svg]:text-fuchsia-600",
  },
  finance: {
    chip: "bg-lime-50 text-lime-700",
    on: "bg-lime-100 text-lime-800",
    icon: "[&>svg]:text-lime-600",
    active: "bg-lime-50 text-brand-600 [&>svg]:text-lime-700",
  },
  team: {
    chip: "bg-orange-50 text-orange-600",
    on: "bg-orange-100 text-orange-700",
    icon: "[&>svg]:text-orange-500",
    active: "bg-orange-50 text-brand-600 [&>svg]:text-orange-600",
  },
  logs: {
    chip: "bg-stone-100 text-stone-600",
    on: "bg-stone-200 text-stone-700",
    icon: "[&>svg]:text-stone-500",
    active: "bg-stone-100 text-brand-600 [&>svg]:text-stone-600",
  },
};
