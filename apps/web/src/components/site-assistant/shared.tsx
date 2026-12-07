"use client";

import { useState } from "react";
import { ApiError } from "@/lib/api";
import { errorText, t, type MessageKey } from "@/lib/i18n";

/** A text by a key built at runtime (a task, a vendor, a locale). */
export const tk = (key: string, values?: Record<string, string | number>) => t(key as MessageKey, values);

/** The error's text and, where the API says more (a field the site's rules refuse, the provider's answer), what it said. */
export function apiError(err: unknown): string {
  if (!(err instanceof ApiError)) return errorText("error");
  const text = errorText(err.code);
  return err.detail && err.detail !== "check the fields" && err.detail !== "something went wrong"
    ? `${text} (${err.detail})`
    : text;
}

/** A call that may fail: busy while it runs, its error kept for the form. */
export function useRun<V>(onView: (v: V) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<V>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      onView(await fn());
      return true;
    } catch (e) {
      setError(apiError(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}
export type Run<V> = ReturnType<typeof useRun<V>>["run"];

/** A small badge beside a row's title. */
export function Badge({
  children,
  tone = "slate",
}: {
  children: React.ReactNode;
  tone?: "slate" | "green" | "amber" | "red" | "brand";
}) {
  const tones = {
    slate: "bg-slate-100 text-slate-700",
    green: "bg-emerald-50 text-emerald-800",
    amber: "bg-amber-50 text-amber-900",
    red: "bg-red-50 text-red-800",
    brand: "bg-brand-50 text-brand-700",
  } as const;
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${tones[tone]}`}>{children}</span>;
}

/** A label above a field, with its hint under it. */
export function Field({
  label,
  hint,
  wide,
  children,
}: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className={`grid min-w-0 gap-1 ${wide ? "sm:col-span-2" : ""}`}>
      <span className="text-slate-700">{label}</span>
      {children}
      {hint && <span className="text-xs text-slate-500">{hint}</span>}
    </label>
  );
}
