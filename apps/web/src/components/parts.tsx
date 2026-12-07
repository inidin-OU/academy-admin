/** Provides reusable forms, lists and disclosure controls for console pages. */
"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import Link from "next/link";
import { t } from "@/lib/i18n";
import { splitIntro } from "@/lib/intro";
import { button, card, field, quiet } from "@/components/shell/styles";
import { CopyLine } from "@/components/copy-line";

/**
 * A long hint as its first sentence and a "more" for the rest, so a page reads as a list of parts
 * and not as a wall of text.
 */
export function More({ text, className = "text-sm text-slate-500" }: { text: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const [first, rest] = splitIntro(text);
  return (
    <p className={className}>
      {open ? text : first}
      {rest && (
        <>
          {" "}
          <button
            type="button"
            className="font-medium whitespace-nowrap text-teal-700 hover:underline"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? t("ui.less") : t("ui.more")}
          </button>
        </>
      )}
    </p>
  );
}

/** A row of key figures, as the topic kit view shows them. */
export function Stats({ items }: { items: { label: string; value: ReactNode; hint?: ReactNode; warn?: boolean }[] }) {
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      {items.map((s) => (
        <div
          key={s.label}
          className={`rounded-xl border bg-white px-3 py-2 ${s.warn ? "border-amber-300 bg-amber-50" : "border-slate-200"}`}
        >
          <dt className="text-xs text-slate-500">{s.label}</dt>
          <dd className={`text-base font-semibold tabular-nums ${s.warn ? "text-amber-800" : "text-slate-900"}`}>
            {s.value}
          </dd>
          {s.hint && <dd className="text-xs text-slate-500">{s.hint}</dd>}
        </div>
      ))}
    </dl>
  );
}

/** Label and value pairs, one per line. */
/** Labels above their values, for a narrow column (a side card), set on the whole list. */
const Stacked = createContext(false);
export function Facts({ children, stacked = false }: { children: ReactNode; stacked?: boolean }) {
  return (
    <Stacked.Provider value={stacked}>
      <dl className="divide-y divide-slate-100">{children}</dl>
    </Stacked.Provider>
  );
}
export function Fact({ label, children, testId }: { label: ReactNode; children: ReactNode; testId?: string }) {
  const stacked = useContext(Stacked);
  return (
    <div
      className={`grid gap-1 py-2 first:pt-0 last:pb-0 ${stacked ? "[overflow-wrap:anywhere]" : "sm:grid-cols-[12rem_minmax(0,1fr)] sm:gap-4"}`}
    >
      <dt className="text-xs font-medium text-slate-500 sm:pt-0.5">{label}</dt>
      <dd data-testid={testId} className="min-w-0 text-sm leading-relaxed text-slate-800">
        {children}
      </dd>
    </div>
  );
}

/** A list with one row per item. */
export function Rows({ children, empty, testId }: { children: ReactNode; empty?: string | false; testId?: string }) {
  const none = Array.isArray(children) ? children.filter(Boolean).length === 0 : !children;
  if (none) return empty === false ? null : <p className="text-sm text-slate-500">{empty ?? t("ui.none")}</p>;
  return (
    <ul data-testid={testId} className={`${card} divide-y divide-slate-100`}>
      {children}
    </ul>
  );
}

/**
 * One item as one line: its name, a summary, badges, and actions on the right. A click on the name
 * opens it (onOpen: a dialog, href: its page).
 */
export function SummaryRow({
  title,
  meta,
  badges,
  aside,
  onOpen,
  href,
  selected,
  children,
  testId,
}: {
  title: ReactNode;
  meta?: ReactNode;
  badges?: ReactNode;
  aside?: ReactNode;
  onOpen?: () => void;
  href?: string;
  selected?: boolean;
  children?: ReactNode;
  testId?: string;
}) {
  const head = (
    <>
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium text-slate-900">{title}</span>
        {badges}
      </span>
      {meta && <span className="mt-0.5 block text-xs text-slate-500">{meta}</span>}
    </>
  );
  return (
    <li data-testid={testId} className={`px-4 py-2.5 text-sm ${selected ? "bg-teal-50/60" : ""}`}>
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        {href ? (
          <Link
            href={href}
            className="min-w-[min(16rem,100%)] flex-1 rounded hover:[&>span:first-child>span:first-child]:underline"
          >
            {head}
          </Link>
        ) : onOpen ? (
          <button
            type="button"
            onClick={onOpen}
            aria-expanded={selected}
            className="min-w-[min(16rem,100%)] flex-1 rounded text-left hover:[&>span:first-child>span:first-child]:underline"
          >
            {head}
          </button>
        ) : (
          <div className="min-w-[min(16rem,100%)] flex-1">{head}</div>
        )}
        {aside && <div className="flex flex-wrap items-center gap-2">{aside}</div>}
      </div>
      {children && <div className="mt-3 space-y-3">{children}</div>}
    </li>
  );
}

/** A small count after a tab's or a list's name; amber when it needs someone. */
export function Count({ n, warn = false }: { n: number | null | undefined; warn?: boolean }) {
  if (n === null || n === undefined) return null;
  return (
    <span
      className={`rounded-full px-1.5 text-xs font-semibold tabular-nums ${warn && n > 0 ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-600"}`}
    >
      {n}
    </span>
  );
}

/** Filter chips: one choice from a few. */
export function Chips<K extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: readonly { key: K; label: string; count?: number }[];
  value: K;
  onChange: (k: K) => void;
  label?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          role="radio"
          aria-checked={value === o.key}
          onClick={() => onChange(o.key)}
          className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${value === o.key ? "border-brand-600 bg-brand-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"}`}
        >
          {o.label}
          {o.count !== undefined && <span className="ml-1 tabular-nums opacity-80">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Above a list: search, filters, how many are shown, and the button to add one. */
export function ListToolbar({
  search,
  filters,
  count,
  add,
  children,
}: {
  search?: { value: string; onChange: (v: string) => void; placeholder?: string };
  filters?: ReactNode;
  count?: number;
  add?: { label: string; onClick: () => void; disabled?: boolean } | false;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {search && (
        <input
          type="search"
          className={`${field} min-w-[12rem] flex-1 sm:max-w-xs`}
          value={search.value}
          placeholder={search.placeholder ?? t("ui.search")}
          aria-label={search.placeholder ?? t("ui.search")}
          onChange={(e) => search.onChange(e.target.value)}
        />
      )}
      {filters}
      {children}
      <span className="ml-auto flex items-center gap-2">
        {count !== undefined && <span className="text-xs text-slate-500">{t("ui.shown", { count })}</span>}
        {add && (
          <button type="button" className={button} onClick={add.onClick} disabled={add.disabled}>
            + {add.label}
          </button>
        )}
      </span>
    </div>
  );
}

/** Words of a search found in an item's texts, case aside. */
export function matches(q: string, ...texts: (string | null | undefined)[]) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = texts.filter(Boolean).join(" ").toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** Setup steps, numbered, with what to copy on its own line. */
export function Steps({
  items,
}: {
  items: { title: ReactNode; body?: ReactNode; copy?: string; copyLabel?: string }[];
}) {
  return (
    <ol className="space-y-3">
      {items.map((s, i) => (
        <li key={i} className="flex gap-3">
          <span
            aria-hidden="true"
            className="flex size-6 shrink-0 items-center justify-center rounded-full bg-teal-50 text-xs font-semibold text-teal-700"
          >
            {i + 1}
          </span>
          <div className="min-w-0 flex-1 space-y-1.5 text-sm">
            <div className="font-medium text-slate-800">{s.title}</div>
            {s.body && <div className="text-slate-600">{s.body}</div>}
            {s.copy && <CopyLine value={s.copy} label={s.copyLabel} />}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** The save bar of a long draft, kept in sight at the bottom while something is changed. */
export function SaveBar({
  changed,
  busy,
  onSave,
  onDiscard,
  canWrite = true,
  note,
  error,
}: {
  changed: boolean;
  busy: boolean;
  onSave: () => void;
  onDiscard?: () => void;
  canWrite?: boolean;
  note?: ReactNode;
  error?: ReactNode;
}) {
  if (!canWrite) return null;
  return (
    <div
      className={`${card} sticky bottom-3 z-10 flex flex-wrap items-center gap-3 px-4 py-3 text-sm ${changed ? "border-amber-300 shadow-md" : ""}`}
    >
      <button type="button" className={button} disabled={busy || !changed} onClick={onSave}>
        {busy ? t("ui.saving") : t("ui.save")}
      </button>
      {changed && onDiscard && (
        <button type="button" className={quiet} disabled={busy} onClick={onDiscard}>
          {t("ui.discard")}
        </button>
      )}
      <span className={changed ? "font-medium text-amber-700" : "text-slate-500"}>
        {changed ? t("ui.unsaved") : t("ui.allSaved")}
      </span>
      {note && <span className="text-slate-500">{note}</span>}
      {error}
    </div>
  );
}

/** A side list of a page's parts (as the help page has it); on a phone a row of buttons above. */
export function SideNav<K extends string>({
  items,
  value,
  onPick,
  label,
  children,
}: {
  items: readonly { key: K; label: string; badge?: ReactNode; dot?: boolean }[];
  value: K;
  onPick: (k: K) => void;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-4 lg:grid-cols-[14rem_minmax(0,1fr)]">
      <nav aria-label={label} className="lg:sticky lg:top-24 lg:self-start">
        <ul className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
          {items.map((i) => (
            <li key={i.key}>
              <button
                type="button"
                aria-current={value === i.key ? "page" : undefined}
                onClick={() => onPick(i.key)}
                className={`flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-sm whitespace-nowrap ${value === i.key ? "bg-brand-50 font-semibold text-brand-600" : "text-slate-600 hover:bg-slate-100"}`}
              >
                <span className="flex-1">{i.label}</span>
                {i.dot && <span aria-hidden="true" className="size-2 rounded-full bg-red-500" />}
                {i.badge}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 space-y-4">{children}</div>
    </div>
  );
}
