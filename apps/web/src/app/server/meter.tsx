"use client";

/** A state as a coloured chip and a value as a bar against its limit, for the hosts, the history and the database. */
import { t, type MessageKey } from "@/lib/i18n";
import { TONE, type Level } from "./tone";

/** A state as a small coloured chip with its word. */
export function Chip({ level }: { level: Level }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium ${TONE[level].band} ${TONE[level].text}`}
    >
      <span className={`size-2 rounded-full ${TONE[level].dot}`} aria-hidden />
      {t(`server.chips.${level}` as MessageKey)}
    </span>
  );
}

/** A value against its limit: the bar fills up to the limit, the mark shows where watching starts. */
export function Meter({
  label,
  value,
  limit,
  warnShare,
  level,
  text,
}: {
  label: string;
  value: number;
  limit: number;
  warnShare: number;
  level: Level;
  text: string;
}) {
  const width = Math.min(100, (value / limit) * 100);
  return (
    <div className="space-y-1">
      <div className="flex justify-between gap-2">
        <span className="text-slate-500">{label}</span>
        <span className="tabular-nums">{text}</span>
      </div>
      <div
        className="relative h-2 rounded-full bg-slate-100"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={value}
      >
        <div className={`h-2 rounded-full ${TONE[level].bar}`} style={{ width: `${width}%` }} />
        <div
          className="absolute top-[-2px] h-3 w-px bg-slate-400"
          style={{ left: `${warnShare * 100}%` }}
          aria-hidden
        />
      </div>
    </div>
  );
}
