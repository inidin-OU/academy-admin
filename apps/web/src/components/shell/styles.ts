/** The class strings the pages share (the portal's button, field and card) and the console's number format. */

/** The portal's main button (its components/ui.tsx), at the console's size. */
export const button =
  "rounded-lg bg-linear-to-br from-brand-600 to-brand-500 px-3 py-1.5 text-sm font-semibold text-white shadow-sm shadow-brand-600/25 transition hover:from-brand-700 hover:to-brand-600 disabled:cursor-not-allowed disabled:opacity-50";
/** The secondary button: white with a border. */
export const quiet =
  "rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-brand-600 transition hover:border-slate-300 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50";
/** For what can't be undone: red. */
export const danger =
  "rounded-lg bg-red-700 px-3 py-1.5 text-sm font-semibold text-white shadow-sm transition hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-50";
/** A text field, a select or a text area. */
export const field =
  "rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm shadow-sm placeholder:text-slate-400 focus:border-teal-500 focus:ring-2 focus:ring-teal-100 focus:outline-none";

/** The portal's card (white, rounded, a soft navy shadow), without its padding: the pages set their own. */
export const card = "rounded-2xl border border-slate-200 bg-white shadow-sm";
/** A section's heading above its card, as the portal's platform panels had them. */
export const heading = "mb-2 font-semibold text-slate-900";
/** Counts as the console shows them: British grouping. */
export const number = new Intl.NumberFormat("en-GB");
