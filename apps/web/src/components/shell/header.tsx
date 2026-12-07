"use client";

/** The header's menu buttons (the phone's menu, folding the rail) and the phone's menu itself; parts of the frame. */
import type { ReactNode } from "react";
import { t } from "@/lib/i18n";
import { groupLabel, pageList, type Group, type NavState } from "./nav";

/** The phone's button that opens and closes the menu under the header. */
export function MenuToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className="-ml-2 grid size-10 shrink-0 place-items-center rounded-md text-slate-700 hover:bg-slate-100 lg:hidden"
      onClick={onToggle}
      aria-expanded={open}
      aria-controls="main-menu"
      aria-label={open ? t("shell.closeMenu") : t("shell.openMenu")}
    >
      <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
        {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
      </svg>
    </button>
  );
}

/** The desktop's button that folds the rail to its areas or shows the open area's pages beside it. */
export function FoldToggle({ folded, onToggle }: { folded: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className="-ml-2 hidden size-10 shrink-0 place-items-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 lg:grid"
      onClick={onToggle}
      aria-pressed={!folded}
      aria-label={t("shell.showPages")}
      title={folded ? t("shell.showPages") : t("shell.hidePages")}
    >
      <svg
        viewBox="0 0 24 24"
        className="size-5"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d={folded ? "M9 4v16M13 10l2 2-2 2" : "M9 4v16M15 10l-2 2 2 2"} />
      </svg>
    </button>
  );
}

/** The phone's menu under the header: the search first, then every area with its pages. */
export function MobileMenu({ groups, search, nav }: { groups: Group[]; search: ReactNode; nav: NavState }) {
  return (
    <nav
      id="main-menu"
      className="max-h-[calc(100dvh-4rem)] overflow-y-auto border-t border-slate-200 px-4 py-3 lg:hidden"
      aria-label={t("shell.menu")}
    >
      {search}
      {groups.map((g, i) => (
        <div key={g.group} className={i ? "mt-5" : undefined}>
          <p className="mb-1 px-3 text-xs font-semibold tracking-wide text-slate-400 uppercase">
            {groupLabel(g.group)}
          </p>
          {pageList(g, "menu", nav)}
        </div>
      ))}
    </nav>
  );
}
