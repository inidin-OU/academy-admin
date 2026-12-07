"use client";

/** Who is signed in, at the header's right: their own pages and signing out; a part of the frame of its own. */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { Staff } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { Icon } from "@/components/icons";

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

/**
 * Who is signed in, as in the portal's header: their initials, name and roles; behind them their own
 * pages (Account, MCP access: not areas of the menu) and signing out.
 */
export function AccountMenu({ staff, path, onSignOut }: { staff: Staff; path: string; onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const roles = staff.roles.map((r) => t(`roles.${r}` as MessageKey)).join(", ");
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      toggle.current?.focus();
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const item = (on: boolean) =>
    `flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm [&>svg]:text-slate-400 ${on ? "bg-slate-100 font-semibold text-brand-600" : "text-slate-700 hover:bg-slate-100 hover:text-brand-600"}`;
  return (
    <div className="relative" ref={box}>
      <button
        ref={toggle}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls="account-menu"
        aria-label={`${t("shell.yourAccount")}: ${staff.name}`}
        className="flex items-center gap-3 rounded-full p-0.5 hover:bg-slate-100 sm:rounded-xl sm:pr-3"
      >
        <span
          aria-hidden
          className="grid size-10 shrink-0 place-items-center rounded-full bg-teal-100 text-sm font-bold text-teal-700"
        >
          {initials(staff.name)}
        </span>
        <span aria-hidden className="hidden min-w-0 text-left leading-tight sm:block">
          <span className="block max-w-48 truncate text-sm font-semibold text-slate-800">{staff.name}</span>
          <span className="block max-w-48 truncate text-xs text-slate-500">{roles}</span>
        </span>
      </button>
      {open && (
        <div
          id="account-menu"
          className="absolute right-0 z-30 mt-2 w-72 rounded-xl border border-slate-200 bg-white p-2 shadow-lg"
        >
          <div className="px-3 py-2">
            <p className="truncate font-medium">{t("shell.signedInAs", { name: staff.name })}</p>
            <p className="truncate text-xs text-slate-500">{staff.email}</p>
            <p className="mt-1 text-xs text-slate-500">{t("shell.roles", { roles })}</p>
          </div>
          <div className="my-1 border-t border-slate-100" />
          <ul>
            <li>
              <Link
                href="/account"
                aria-current={path === "/account" ? "page" : undefined}
                className={item(path === "/account")}
              >
                <Icon name="person" />
                {t("shell.account")}
              </Link>
            </li>
            <li>
              <Link href="/mcp" aria-current={path === "/mcp" ? "page" : undefined} className={item(path === "/mcp")}>
                <Icon name="plug" />
                {t("shell.mcp")}
              </Link>
            </li>
          </ul>
          <div className="my-1 border-t border-slate-100" />
          <button type="button" onClick={onSignOut} className={item(false)}>
            <Icon name="signOut" />
            {t("shell.signOut")}
          </button>
        </div>
      )}
    </div>
  );
}
