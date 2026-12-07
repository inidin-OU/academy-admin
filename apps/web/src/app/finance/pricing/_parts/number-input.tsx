"use client";

/** A number field for the price list. */
import { useEffect, useState } from "react";
import { field } from "@/components/shell";

/** A number field that keeps what is typed and reports the value; `scale` 100 edits cents as euros. */
export function NumberInput({
  value,
  onChange,
  disabled,
  scale = 1,
  optional = false,
  label,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  disabled: boolean;
  scale?: number;
  optional?: boolean;
  label: string;
}) {
  const shown = (v: number | null) => (v === null ? "" : String(v / scale));
  const [text, setText] = useState(shown(value));
  const parse = (s: string) => (s.trim() === "" ? (optional ? null : 0) : Number(s.replace(",", ".")));
  useEffect(() => {
    const v = parse(text);
    if (v === null ? value !== null : Math.round(v * scale * 10000) / 10000 !== value) setText(shown(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <label className="grid gap-1 text-sm">
      {label}
      <input
        className={field}
        inputMode="decimal"
        disabled={disabled}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const v = parse(e.target.value);
          if (v === null) onChange(null);
          else if (Number.isFinite(v) && v >= 0) onChange(Math.round(v * scale * 10000) / 10000);
        }}
      />
    </label>
  );
}
