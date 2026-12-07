"use client";

/** The desktop's rail of areas with the open area's pages beside it; a part of its own for its size. */
import type { Dispatch, SetStateAction } from "react";
import Link from "next/link";
import { t } from "@/lib/i18n";
import { chip, groupLabel, pagesOf, railClass, single, type Group, type NavState } from "./nav";

/**
 * The frame's state the rail reads and sets. The frame keeps it (picked and flyout too, though only the rail uses
 * them) because its effect on the path resets them on every navigation.
 */
export interface RailProps extends NavState {
  groups: Group[];
  folded: boolean;
  /** The area picked in the rail; when none is, the one of the open page. */
  picked: string | null;
  setPicked: Dispatch<SetStateAction<string | null>>;
  /** Folded: the area whose pages float beside the rail. */
  flyout: string | null;
  setFlyout: Dispatch<SetStateAction<string | null>>;
}

/**
 * The rail: a column of the areas one's roles open. Unfolded, the shown area's pages stand in a second
 * column; folded, they float beside the rail on hover, focus or a click.
 */
export function Rail({ groups, folded, picked, setPicked, flyout, setFlyout, ...nav }: RailProps) {
  const { active } = nav;
  const current = groups.find((g) =>
    g.entries.some((e) => e.href === active || e.children.some((c) => c.href === active)),
  );
  const shown = groups.find((g) => g.group === picked) ?? current ?? groups[0];
  const floating = folded ? (groups.find((g) => g.group === flyout) ?? null) : null;
  // Folded, a click (or Enter) opens the area's pages beside the rail; Escape, the pointer or the focus leaving closes them.
  const pick = (g: string) => (folded ? setFlyout(g) : setPicked(g));
  return (
    <div className="hidden shrink-0 border-r border-slate-200 bg-white lg:flex">
      <nav
        aria-label={t("shell.menu")}
        className="sticky top-0 z-30 flex h-dvh"
        onMouseLeave={() => setFlyout(null)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && flyout) {
            setFlyout(null);
            document.querySelector<HTMLElement>(`[aria-controls="nav-pages"][aria-expanded="true"]`)?.focus();
          }
        }}
      >
        <ul className="nav-scroll flex w-[5.5rem] flex-col items-center gap-1 px-2 py-5 short:gap-0.5 short:py-3">
          {groups.map((g) => {
            if (single(g)) {
              const only = g.entries[0]!;
              return (
                <li key={g.group} className="w-full">
                  <Link
                    href={only.href}
                    onMouseEnter={() => setFlyout(null)}
                    onClick={() => {
                      setPicked(null);
                      setFlyout(null);
                    }}
                    aria-current={only.href === active ? "page" : undefined}
                    className={railClass(g.group === current?.group ? "on" : "off")}
                  >
                    {chip(g, g.group === current?.group)}
                    {groupLabel(g.group)}
                  </Link>
                </li>
              );
            }
            const open = folded ? flyout === g.group : g.group === shown?.group;
            // The floating pages follow their button, so the keyboard reaches them next.
            return (
              <li
                key={g.group}
                className="w-full"
                onBlur={(e) =>
                  folded && !e.currentTarget.contains(e.relatedTarget) && setFlyout((f) => (f === g.group ? null : f))
                }
              >
                <button
                  type="button"
                  onClick={() => pick(g.group)}
                  onMouseEnter={() => folded && setFlyout(g.group)}
                  aria-expanded={open}
                  aria-controls="nav-pages"
                  className={railClass(open ? "on" : g.group === current?.group ? (folded ? "on" : "here") : "off")}
                >
                  {chip(g, open || (folded && g.group === current?.group))}
                  {groupLabel(g.group)}
                </button>
                {floating?.group === g.group && (
                  <div
                    id="nav-pages"
                    className="nav-scroll absolute top-0 left-full flex h-dvh w-64 flex-col border-x border-slate-200 px-3 py-6 shadow-xl short:py-3"
                  >
                    {pagesOf(floating, nav)}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {!folded && shown && !single(shown) && (
          <div id="nav-pages" className="nav-scroll flex w-60 flex-col border-l border-slate-100 px-3 py-6 short:py-3">
            {pagesOf(shown, nav)}
          </div>
        )}
      </nav>
    </div>
  );
}
