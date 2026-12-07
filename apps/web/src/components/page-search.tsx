"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import { t } from "@/lib/i18n";
import { searchPages, type Hit, type SearchItem } from "@/lib/page-search";
import { Icon, type IconName } from "@/components/icons";

/** A page the search may open, with its icon and its area's colour (the rail's chip). */
export interface PageItem extends SearchItem {
  icon: IconName;
  chip: string;
}

const glass = (
  <svg
    viewBox="0 0 24 24"
    className="size-5 shrink-0"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.8}
    strokeLinecap="round"
    aria-hidden
  >
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.5-3.5" />
  </svg>
);

/** Whether the keys typed go into a field (then "/" is a letter, not the search's key). */
const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/**
 * The header's search over the pages one's roles open: on a wide screen a field in the header with its
 * results in an overlay below it; on a tablet a button in the header that opens it over the page; on a
 * phone, whose header has no room left, the field at the top of the menu (`inMenu`). Ctrl+K (⌘K) or "/"
 * goes to it from anywhere; the arrow keys choose, Enter opens, Escape empties the field, then leaves it.
 */
export function PageSearch({
  items,
  inMenu = false,
  onGo,
}: {
  items: PageItem[];
  inMenu?: boolean;
  onGo?: () => void;
}) {
  const router = useRouter();
  const path = usePathname();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  // On a phone: the search over the page.
  const [sheet, setSheet] = useState(false);
  const [active, setActive] = useState(0);
  const inline = useRef<HTMLInputElement>(null);
  const onSheet = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const hits = useMemo(() => searchPages(items, query), [items, query]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    setOpen(false);
    setSheet(false);
    setQuery("");
  }, [path]);
  useEffect(() => {
    if (sheet) onSheet.current?.select();
  }, [sheet]);

  // Ctrl+K / ⌘K, or "/" outside a field: to the header's search.
  useEffect(() => {
    if (inMenu) return;
    const go = (e: globalThis.KeyboardEvent) => {
      const k = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k";
      if (!k && !(e.key === "/" && !typing(e.target) && !e.ctrlKey && !e.metaKey && !e.altKey)) return;
      e.preventDefault();
      // The header's field is hidden below desktop width: there the search opens over the page.
      if (inline.current?.offsetParent) {
        inline.current.focus();
        inline.current.select();
        setOpen(true);
      } else setSheet(true);
    };
    document.addEventListener("keydown", go);
    return () => document.removeEventListener("keydown", go);
  }, [inMenu]);

  // A click outside the field and its results closes them.
  useEffect(() => {
    if (!open) return;
    const close = (e: globalThis.MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  function go(href: string) {
    const [to, hash] = href.split("#");
    setOpen(false);
    setSheet(false);
    setQuery("");
    inline.current?.blur();
    onGo?.();
    // A tab of the page that is open: the page reads the hash when it changes (components/tabs.tsx).
    if (to === path) {
      if (hash) window.location.hash = hash;
    } else router.push(href);
  }

  function keys(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!hits.length) return;
      setOpen(true);
      setActive((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length);
    } else if (e.key === "Enter") {
      const hit = hits[active];
      if (hit) {
        e.preventDefault();
        go(hit.item.href);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      // Escape empties the field first, then leaves it (on a phone it closes the search at once).
      if (sheet) {
        setSheet(false);
        setQuery("");
      } else if (query) setQuery("");
      else {
        setOpen(false);
        e.currentTarget.blur();
      }
    }
  }

  if (inMenu)
    return (
      <div className="mb-4">
        <Field
          id="menu-search"
          input={inline}
          query={query}
          setQuery={setQuery}
          open={!!query.trim()}
          setOpen={setOpen}
          active={active}
          hits={hits}
          onKeyDown={keys}
        />
        {query.trim() && (
          <div className="mt-2 overflow-hidden rounded-xl border border-slate-200 bg-white">
            <Results id="menu-search" hits={hits} query={query} active={active} setActive={setActive} go={go} />
          </div>
        )}
      </div>
    );

  return (
    <>
      <div ref={box} className="relative hidden min-w-0 flex-1 lg:block lg:max-w-lg">
        <Field
          id="page-search"
          input={inline}
          query={query}
          setQuery={setQuery}
          open={open && !!query.trim()}
          setOpen={setOpen}
          active={active}
          hits={hits}
          onKeyDown={keys}
          shortcut
        />
        {open && (
          <div className="absolute top-full right-0 left-0 z-40 mt-2 min-w-80 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
            {query.trim() ? (
              <Results id="page-search" hits={hits} query={query} active={active} setActive={setActive} go={go} />
            ) : (
              <p className="px-4 py-3 text-sm text-slate-500">{t("search.hint")}</p>
            )}
          </div>
        )}
      </div>
      <button
        type="button"
        onClick={() => setSheet(true)}
        aria-label={t("search.open")}
        aria-expanded={sheet}
        className="hidden size-10 shrink-0 place-items-center rounded-md text-slate-600 hover:bg-slate-100 hover:text-brand-600 sm:grid lg:hidden"
      >
        {glass}
      </button>
      {sheet && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/30 lg:hidden"
          onMouseDown={(e) => e.target === e.currentTarget && setSheet(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t("search.label")}
            className="flex max-h-dvh flex-col border-b border-slate-200 bg-white p-3 shadow-xl sm:mx-auto sm:mt-16 sm:max-h-[calc(100dvh-8rem)] sm:max-w-xl sm:rounded-xl sm:border"
          >
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <Field
                  id="page-search-sheet"
                  input={onSheet}
                  query={query}
                  setQuery={setQuery}
                  open={!!query.trim()}
                  setOpen={() => {}}
                  active={active}
                  hits={hits}
                  onKeyDown={keys}
                />
              </div>
              <button
                type="button"
                onClick={() => setSheet(false)}
                aria-label={t("search.close")}
                className="grid size-10 shrink-0 place-items-center rounded-md text-slate-600 hover:bg-slate-100"
              >
                <svg
                  viewBox="0 0 24 24"
                  className="size-6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  aria-hidden
                >
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
            <div className="mt-2 min-h-0 overflow-y-auto">
              {query.trim() ? (
                <Results
                  id="page-search-sheet"
                  hits={hits}
                  query={query}
                  active={active}
                  setActive={setActive}
                  go={go}
                />
              ) : (
                <p className="px-2 py-3 text-sm text-slate-500">{t("search.hint")}</p>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** The search's field, a combobox over its list of results. */
function Field({
  id,
  input,
  query,
  setQuery,
  open,
  setOpen,
  active,
  hits,
  onKeyDown,
  shortcut,
}: {
  id: string;
  input: RefObject<HTMLInputElement | null>;
  query: string;
  setQuery: (q: string) => void;
  open: boolean;
  setOpen: (o: boolean) => void;
  active: number;
  hits: Hit<PageItem>[];
  onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
  shortcut?: boolean;
}) {
  const hint = useId();
  return (
    <div className="relative flex items-center">
      <span className="pointer-events-none absolute left-3 text-slate-400">{glass}</span>
      <input
        ref={input}
        type="search"
        role="combobox"
        aria-label={t("search.label")}
        aria-expanded={open}
        aria-controls={`${id}-results`}
        aria-autocomplete="list"
        aria-activedescendant={open && hits[active] ? `${id}-${active}` : undefined}
        aria-describedby={hint}
        autoComplete="off"
        spellCheck={false}
        placeholder={t("search.placeholder")}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-3 pl-10 text-sm placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:ring-2 focus:ring-teal-100 focus:outline-none lg:pr-16 [&::-webkit-search-cancel-button]:hidden"
      />
      {shortcut && (
        <kbd
          aria-hidden
          className="pointer-events-none absolute right-2.5 hidden rounded-md border border-slate-200 bg-white px-1.5 py-0.5 font-sans text-[11px] font-medium text-slate-400 lg:block"
        >
          Ctrl K
        </kbd>
      )}
      <span id={hint} className="sr-only">
        {t("search.keys")}
      </span>
    </div>
  );
}

/** The results: the page's icon in its area's colour, its name, where it is and, when found only there, a piece of its text. */
function Results({
  id,
  hits,
  query,
  active,
  setActive,
  go,
}: {
  id: string;
  hits: Hit<PageItem>[];
  query: string;
  active: number;
  setActive: (i: number) => void;
  go: (href: string) => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.querySelector(`#${CSS.escape(`${id}-${active}`)}`)?.scrollIntoView({ block: "nearest" });
  }, [id, active]);
  const status = hits.length === 1 ? t("search.foundOne") : t("search.found", { count: hits.length });
  if (!hits.length)
    return (
      <p role="status" className="px-4 py-3 text-sm text-slate-500">
        {t("search.none", { query: query.trim() })}
      </p>
    );
  // A plain click follows the link through the router; with a modifier key the browser opens it (a new tab).
  const click = (e: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    go(href);
  };
  return (
    <>
      <p role="status" className="sr-only">
        {status}
      </p>
      <ul
        ref={list}
        id={`${id}-results`}
        role="listbox"
        aria-label={t("search.label")}
        className="max-h-[min(28rem,calc(100dvh-6rem))] overflow-y-auto p-1.5"
      >
        {hits.map((h, i) => (
          <li
            key={h.item.href}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === active}
            onMouseMove={() => i !== active && setActive(i)}
          >
            <a
              href={h.item.href}
              tabIndex={-1}
              onClick={(e) => click(e, h.item.href)}
              className={`flex items-start gap-3 rounded-lg px-2.5 py-2 ${i === active ? "bg-slate-100" : ""}`}
            >
              <span className={`mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg ${h.item.chip}`}>
                <Icon name={h.item.icon} className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-baseline gap-x-2">
                  <span className={`text-sm font-semibold ${i === active ? "text-brand-600" : "text-slate-800"}`}>
                    {h.item.title}
                  </span>
                  {!!h.item.trail.length && <span className="text-xs text-slate-400">{h.item.trail.join(" › ")}</span>}
                </span>
                {h.snippet && (
                  <span className="mt-0.5 block text-xs leading-relaxed text-slate-500">
                    {h.snippet.before}
                    <mark className="rounded-sm bg-amber-100 px-0.5 text-slate-800">{h.snippet.match}</mark>
                    {h.snippet.after}
                  </span>
                )}
              </span>
              {i === active && (
                <span aria-hidden className="mt-1.5 shrink-0 text-xs text-slate-400">
                  ↵
                </span>
              )}
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}
