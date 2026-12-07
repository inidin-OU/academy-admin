"use client";

import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";

/**
 * A page's tab, kept in the address's hash (#payouts), so a link or a reload opens the same one.
 * An unknown hash opens the first. A second part after a slash (#settings/budget) opens a Fold by its id.
 */
export function useTab<K extends string>(keys: readonly K[]): [K, (k: K) => void] {
  const [tab, setTab] = useState<K>(keys[0]!);
  useEffect(() => {
    const read = () => {
      // #tab, or #tab/part to open a folded part under it.
      // A broken hash (e.g. #%E0) opens the first tab instead of taking the page down.
      let raw = "";
      try {
        raw = decodeURIComponent(window.location.hash.slice(1));
      } catch {
        raw = "";
      }
      const h = raw.split("/")[0] as K;
      setTab(keys.includes(h) ? h : keys[0]!);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
    // The keys are a page's constant.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const pick = (k: K) => {
    setTab(k);
    window.history.replaceState(null, "", `#${k}`);
  };
  return [tab, pick];
}

/** The row of tabs above a page's parts; the arrow keys move between them. */
export function Tabs<K extends string>({
  tabs,
  value,
  onPick,
  label,
  badge,
  prefix = "",
}: {
  tabs: readonly K[];
  value: K;
  onPick: (k: K) => void;
  label: (k: K) => string;
  badge?: (k: K) => ReactNode;
  /** Tabs inside a dialog take one, so their ids don't meet the page's. */
  prefix?: string;
}) {
  function key(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    const next = tabs[(i + by + tabs.length) % tabs.length]!;
    onPick(next);
    document.getElementById(`${prefix}tab-${next}`)?.focus();
  }
  return (
    <div role="tablist" className="flex flex-wrap gap-1 border-b border-slate-200">
      {tabs.map((k, i) => (
        <button
          key={k}
          id={`${prefix}tab-${k}`}
          type="button"
          role="tab"
          aria-selected={value === k}
          aria-controls={`${prefix}panel-${k}`}
          tabIndex={value === k ? 0 : -1}
          onClick={() => onPick(k)}
          onKeyDown={(e) => key(e, i)}
          className={`-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm ${value === k ? "border-brand-600 font-semibold text-brand-600" : "border-transparent text-slate-500 hover:text-brand-600"}`}
        >
          {label(k)}
          {badge?.(k)}
        </button>
      ))}
    </div>
  );
}

/** A tab's content. */
export function Panel({ id, children, prefix = "" }: { id: string; children: ReactNode; prefix?: string }) {
  return (
    <div role="tabpanel" id={`${prefix}panel-${id}`} aria-labelledby={`${prefix}tab-${id}`} className="space-y-4">
      {children}
    </div>
  );
}

/** A tab that is not kept in the address: for tabs inside a dialog or an opened row. */
export function useLocalTab<K extends string>(keys: readonly K[], first?: K): [K, (k: K) => void] {
  return useState<K>(first ?? keys[0]!);
}
