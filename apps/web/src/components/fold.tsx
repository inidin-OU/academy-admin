"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { t } from "@/lib/i18n";

function Chevron() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="mt-0.5 size-4 shrink-0 text-slate-400 transition-transform">
      <path
        fill="currentColor"
        d="M7.2 4.7a1 1 0 0 1 1.4 0l4.6 4.6a1 1 0 0 1 0 1.4l-4.6 4.6a1 1 0 1 1-1.4-1.4L11.1 10 7.2 6.1a1 1 0 0 1 0-1.4Z"
      />
    </svg>
  );
}

const TONE = {
  default: "border-slate-200",
  warn: "border-amber-300",
  danger: "border-red-300",
} as const;
const META = { default: "text-slate-500", warn: "text-amber-700", danger: "text-red-700" } as const;

/**
 * A part of a page folded to one line: its name, a summary (meta) and a state or action on the right
 * (aside). A click opens the details. As the portal's topic kit view has it (kit-views.tsx there).
 * With an `id` the address can open it: /page#id, or /page#tab/id under a tab. Without children it is
 * a plain row with nothing to open. `card` sets a part apart on its own (with a shadow), for a Fold
 * that is a page's section rather than a row in one. Every console page uses this, so keep its props generic.
 * `open` follows the value each time it changes; `defaultOpen` only opens it when it first shows, so
 * a part whose state hangs on what is typed in it (a new row, open while empty) does not close under
 * the typing hand.
 */
export function Fold({
  title,
  meta,
  aside,
  open,
  defaultOpen,
  id,
  tone = "default",
  testId,
  card = false,
  children,
  onToggle,
}: {
  title: ReactNode;
  meta?: ReactNode;
  aside?: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  id?: string;
  tone?: keyof typeof TONE;
  testId?: string;
  card?: boolean;
  children?: ReactNode;
  onToggle?: (open: boolean) => void;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [first] = useState(defaultOpen);
  const has = children !== undefined && children !== null && children !== false;
  useEffect(() => {
    if (!id) return;
    const read = () => {
      const parts = window.location.hash.slice(1).split("/");
      if (parts.includes(id) && ref.current) {
        ref.current.open = true;
        ref.current.scrollIntoView({ block: "nearest" });
      }
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [id]);
  if (!has) {
    return (
      <div
        id={id}
        data-testid={testId}
        className={`flex flex-wrap items-start gap-x-2 gap-y-1 rounded-xl border bg-white px-3 py-2.5 ${TONE[tone]} ${card ? "shadow-sm" : ""}`}
      >
        <span aria-hidden="true" className="size-4 shrink-0" />
        <span className="min-w-[min(14rem,80%)] flex-1">
          <span className="block text-sm font-semibold text-slate-900">{title}</span>
          {meta && <span className={`mt-0.5 block text-xs ${META[tone]}`}>{meta}</span>}
        </span>
        {aside && <span className="ml-6 flex flex-wrap items-center gap-1 sm:ml-0 sm:justify-end">{aside}</span>}
      </div>
    );
  }
  return (
    // Only this part's own arrow turns: nested parts keep theirs until they open.
    <details
      ref={ref}
      id={id}
      open={open ?? first}
      data-testid={testId}
      onToggle={(e) => onToggle?.((e.currentTarget as HTMLDetailsElement).open)}
      className={`rounded-xl border bg-white ${TONE[tone]} ${card ? "shadow-sm" : ""} [&[open]>summary>svg]:rotate-90`}
    >
      <summary className="flex cursor-pointer list-none flex-wrap items-start gap-x-2 gap-y-1 rounded-xl px-3 py-2.5 hover:bg-slate-50 [&::-webkit-details-marker]:hidden">
        <Chevron />
        <span className="min-w-[min(14rem,80%)] flex-1">
          <span className="block text-sm font-semibold text-slate-900">{title}</span>
          {meta && <span className={`mt-0.5 block text-xs ${META[tone]}`}>{meta}</span>}
        </span>
        {aside && (
          <span
            className="ml-6 flex flex-wrap items-center gap-1 sm:ml-0 sm:justify-end"
            onClick={(e) => {
              if ((e.target as HTMLElement).closest("button")) e.preventDefault();
            }}
          >
            {aside}
          </span>
        )}
      </summary>
      <div className="space-y-4 border-t border-slate-200 px-3 py-3 text-sm">{children}</div>
    </details>
  );
}

const SIZE = {
  sm: "sm:max-w-md",
  md: "sm:max-w-xl",
  lg: "sm:max-w-3xl",
  xl: "sm:max-w-5xl",
  full: "sm:max-w-[min(96vw,90rem)] sm:h-[92dvh]",
} as const;
export type DialogSize = keyof typeof SIZE;

/**
 * A pop-up over the page (the native <dialog>: focus stays inside, Esc and a click beside it close it,
 * the focus goes back to the button that opened it). On a phone it fills the screen. With `dirty` it
 * asks before it closes, so a half-filled form is not lost by a stray click.
 * The content is only there while it is open, so every opening starts from the saved values.
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  size = "md",
  footer,
  dirty = false,
  testId,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  size?: DialogSize;
  footer?: ReactNode;
  dirty?: boolean;
  testId?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const down = useRef<EventTarget | null>(null);
  const [asking, setAsking] = useState(false);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      // React's autoFocus runs before the dialog is shown and is lost: the first field gets the focus.
      d.querySelector<HTMLElement>(
        "[data-body] :is(input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea):not(:disabled)",
      )?.focus();
    }
    if (!open && d.open) d.close();
    if (!open) setAsking(false);
  }, [open]);
  const tryClose = () => (dirty ? setAsking(true) : onClose());
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      data-testid={testId}
      // React passes events up its own tree: a dialog opened from inside this one must not close it too.
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        tryClose();
      }}
      onMouseDown={(e) => {
        down.current = e.target;
      }}
      onClick={(e) => {
        if (e.target === ref.current && down.current === ref.current) tryClose();
      }}
      className={`m-0 h-dvh max-h-none w-full max-w-none bg-white p-0 text-slate-800 shadow-2xl backdrop:bg-slate-900/40 backdrop:backdrop-blur-[1px] sm:mx-auto sm:mt-[4dvh] sm:mb-auto sm:max-h-[92dvh] sm:rounded-2xl ${size === "full" ? "" : "sm:h-fit"} ${SIZE[size]}`}
    >
      {open && (
        <div className="flex h-full max-h-[inherit] flex-col">
          <header className="flex items-start gap-3 border-b border-slate-200 px-5 py-3">
            <div className="min-w-0 flex-1">
              <h2 id={titleId} className="text-lg font-semibold text-brand-600">
                {title}
              </h2>
              {description && <div className="mt-0.5 text-sm text-slate-500">{description}</div>}
            </div>
            <button
              type="button"
              onClick={tryClose}
              aria-label={t("ui.close")}
              className="-mr-2 rounded-lg px-2 py-1 text-xl leading-none text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              ×
            </button>
          </header>
          <div data-body className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4 text-sm">
            {children}
          </div>
          {asking && (
            <div
              role="alertdialog"
              className="flex flex-wrap items-center gap-2 border-t border-amber-200 bg-amber-50 px-5 py-2.5 text-sm text-amber-900"
            >
              <span className="flex-1">{t("ui.leaveUnsaved")}</span>
              <button
                type="button"
                className="rounded-lg border border-amber-300 bg-white px-3 py-1 font-medium"
                onClick={() => setAsking(false)}
                autoFocus
              >
                {t("ui.keepEditing")}
              </button>
              <button
                type="button"
                className="rounded-lg bg-amber-700 px-3 py-1 font-semibold text-white"
                onClick={() => {
                  setAsking(false);
                  onClose();
                }}
              >
                {t("ui.loseChanges")}
              </button>
            </div>
          )}
          {footer && (
            <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 sm:rounded-b-2xl">
              {footer}
            </footer>
          )}
        </div>
      )}
    </dialog>
  );
}
