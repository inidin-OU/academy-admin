"use client";

/**
 * The menu's pieces the rail and the phone's menu share: the areas and their entries, an area's list of
 * pages, which page is open, and the look of a link and of a rail button.
 */
import type { Dispatch, SetStateAction } from "react";
import Link from "next/link";
import { t, type MessageKey } from "@/lib/i18n";
import { Icon, type IconName } from "@/components/icons";
import type { Page } from "@/lib/menu";
import { TONES } from "./tones";

/** A menu entry: a page, with the pages listed under it. */
export interface Entry extends Page {
  children: Page[];
}
/** An area of the menu with the entries one's roles open. */
export interface Group {
  group: string;
  icon: IconName;
  entries: Entry[];
}

/** What an area's list of pages needs: the open page, and the entries unfolded or folded by hand. */
export interface NavState {
  active: string | null;
  unfolded: Record<string, boolean>;
  setUnfolded: Dispatch<SetStateAction<Record<string, boolean>>>;
}

/** A page's name in the menu. */
export const label = (p: Page) => t(`pages.${p.key}` as MessageKey);

/** An area's name. */
export const groupLabel = (g: string) => t(`menu.${g}` as MessageKey);

/** An area with a single page needs no column of pages: the rail opens the page. */
export const single = (g: Group) => g.entries.length === 1 && !g.entries[0]!.children.length;

/** The open page's entry: the longest address that is the path or above it (a ticket's page is under Tickets). */
export function activeHref(groups: Group[], path: string) {
  const hrefs = groups.flatMap((g) => g.entries.flatMap((e) => [e.href, ...e.children.map((c) => c.href)]));
  return (
    hrefs.filter((h) => path === h || (h !== "/" && path.startsWith(`${h}/`))).sort((a, b) => b.length - a.length)[0] ??
    null
  );
}

const linkClass = (on: boolean, size: "side" | "menu", tone: string) =>
  `flex items-center gap-3 rounded-xl px-3 ${size === "side" ? "py-2 text-[15px] short:py-1.5" : "py-3 text-base"} ${
    on
      ? `font-semibold ${TONES[tone]!.active}`
      : `font-medium text-slate-500 hover:bg-slate-50 hover:text-brand-600 ${TONES[tone]!.icon}`
  }`;

function entry(e: Entry, size: "side" | "menu", tone: string, { active, unfolded, setUnfolded }: NavState) {
  if (!e.children.length)
    return (
      <li key={e.href}>
        <Link
          href={e.href}
          aria-current={e.href === active ? "page" : undefined}
          className={linkClass(e.href === active, size, tone)}
        >
          <Icon name={e.icon} />
          {label(e)}
        </Link>
      </li>
    );
  // An entry with pages under it only unfolds them: it opens nothing itself; its own page is the first one under it.
  const pages = [e, ...e.children];
  const inside = pages.some((c) => c.href === active);
  const open = unfolded[e.href] ?? inside;
  return (
    <li key={e.href}>
      <button
        type="button"
        onClick={() => setUnfolded((x) => ({ ...x, [e.href]: !open }))}
        aria-expanded={open}
        className={`w-full text-left ${linkClass(inside, size, tone)}`}
      >
        <Icon name={e.icon} />
        <span className="min-w-0 flex-1">{label(e)}</span>
        <span className="shrink-0 text-slate-400" aria-hidden>
          <svg
            viewBox="0 0 24 24"
            className={`size-4 transition-transform ${open ? "rotate-180" : ""}`}
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
          >
            <path d="M6 9l6 6 6-6" />
          </svg>
        </span>
      </button>
      {open && (
        <ul className="mt-0.5 ml-5 space-y-0.5 border-l border-slate-200 pl-3">
          {pages.map((c) => (
            <li key={c.href}>
              <Link
                href={c.href}
                aria-current={c.href === active ? "page" : undefined}
                className={`block rounded-lg px-3 py-1.5 text-sm ${c.href === active ? "font-semibold text-brand-600" : "text-slate-500 hover:bg-slate-50 hover:text-brand-600"}`}
              >
                {label(c)}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** An area's entries as a list, in the rail's size ("side") or the phone menu's ("menu"). */
export const pageList = (g: Group, size: "side" | "menu", nav: NavState) => (
  <ul className="space-y-0.5">{g.entries.map((e) => entry(e, size, g.group, nav))}</ul>
);

/** An area's name over its pages, as the rail's column of pages shows them. */
export const pagesOf = (g: Group, nav: NavState) => (
  <>
    <p className="mb-2 px-3 text-xs font-semibold tracking-wide text-slate-400 uppercase">{groupLabel(g.group)}</p>
    {pageList(g, "side", nav)}
  </>
);

/** A rail button's look. "on": its pages are shown (or, folded, the open page is in it); "here": the open page is in it. */
export const railClass = (state: "on" | "here" | "off") =>
  `flex w-full flex-col items-center gap-1 rounded-xl px-1 py-2 text-[11px] leading-tight font-medium short:gap-0.5 short:py-1 short:text-[10px] ${
    state === "on"
      ? "bg-slate-100/80 font-semibold text-brand-600"
      : state === "here"
        ? "text-brand-600 hover:bg-slate-50"
        : "text-slate-500 hover:bg-slate-50 hover:text-brand-600"
  }`;

/** An area's icon on its coloured chip in the rail. */
export const chip = (g: Group, on: boolean) => (
  <span
    className={`grid size-9 place-items-center rounded-xl transition short:size-8 ${on ? TONES[g.group]!.on : TONES[g.group]!.chip}`}
  >
    <Icon name={g.icon} />
  </span>
);
